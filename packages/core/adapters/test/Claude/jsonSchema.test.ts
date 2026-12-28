import { makeScriptSchemas } from "@vf/domain/Content/Script";
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { toClaudeJsonSchema } from "../../src/Claude/jsonSchema.ts";

/** すべての object ノードを集める。 */
const objects = (node: unknown): Array<Record<string, unknown>> => {
  if (Array.isArray(node)) return node.flatMap(objects);
  if (node === null || typeof node !== "object") return [];
  const record = node as Record<string, unknown>;
  const children = Object.values(record).flatMap(objects);
  return record["type"] === "object" ? [record, ...children] : children;
};

/** v に入れたスキーマを変換する関数（toThrow に渡す）。 */
const convert = (v: Schema.Top) => () => toClaudeJsonSchema(Schema.Struct({ v }));

/** スキーマの中の anyOf の数と、required に無いプロパティ（省略できるキー）の数を数える。 */
const complexity = (node: unknown): { anyOf: number; optional: number } => {
  if (Array.isArray(node)) {
    return node
      .map(complexity)
      .reduce((a, b) => ({ anyOf: a.anyOf + b.anyOf, optional: a.optional + b.optional }), {
        anyOf: 0,
        optional: 0,
      });
  }
  if (node === null || typeof node !== "object") return { anyOf: 0, optional: 0 };
  const record = node as Record<string, unknown>;
  const own = { anyOf: Array.isArray(record["anyOf"]) ? 1 : 0, optional: 0 };
  const properties = record["properties"];
  if (record["type"] === "object" && properties !== null && typeof properties === "object") {
    const required = new Set(Array.isArray(record["required"]) ? record["required"] : []);
    own.optional = Object.keys(properties).filter((key) => !required.has(key)).length;
  }
  const children = complexity(Object.values(record));
  return { anyOf: own.anyOf + children.anyOf, optional: own.optional + children.optional };
};

describe("台本のスキーマの大きさ", () => {
  // 構造化出力のスキーマには、省略できるプロパティは24個まで、anyOf は16個までという上限がある
  // （5.5 世代までのモデルの上限。台本を書く Opus 5.6 はこれに縛られないが、スキーマが膨らみ続けないよう見張る）。
  it("fx-daily と同じビジュアルの Draft で、省略できるプロパティが24未満、anyOf が16未満", () => {
    const { Draft } = makeScriptSchemas({
      scenes: ["price-chart", "headline-card", "key-number"],
      cues: ["event-marker"],
    });
    const counts = complexity(toClaudeJsonSchema(Draft));
    expect(counts.optional).toBeLessThan(24);
    expect(counts.anyOf).toBeLessThan(16);
  });
});

describe("toClaudeJsonSchema", () => {
  const schema = Schema.Struct({
    n: Schema.Int,
    tags: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
    kind: Schema.Union([
      Schema.Struct({ kind: Schema.Literal("a"), x: Schema.String }),
      Schema.Struct({ kind: Schema.Literal("b") }),
    ]),
    note: Schema.optionalKey(Schema.String),
  });
  const json = JSON.stringify(toClaudeJsonSchema(schema));

  it("数値・文字列・配列の制約のキーワードを除く", () => {
    for (const keyword of ["minimum", "maximum", "minItems", "minLength", "pattern", "$schema"]) {
      expect(json).not.toContain(`"${keyword}"`);
    }
  });

  it("oneOf を anyOf にし、すべての object で追加のキーを禁じる", () => {
    expect(json).not.toContain('"oneOf"');
    const objectCount = json.match(/"type":"object"/g)?.length ?? 0;
    const closed = json.match(/"additionalProperties":false/g)?.length ?? 0;
    expect(closed).toBe(objectCount);
  });

  it("oneOf の共用体も anyOf にする", () => {
    const exclusive = Schema.Union([Schema.String, Schema.Int], { mode: "oneOf" });
    const out = JSON.stringify(toClaudeJsonSchema(Schema.Struct({ v: exclusive })));
    expect(out).not.toContain('"oneOf"');
    expect(out).toContain('"anyOf"');
  });

  it("省略できるキーは required に入れない", () => {
    const root = toClaudeJsonSchema(schema) as { required: Array<string> };
    expect(root.required).toEqual(["n", "tags", "kind"]);
  });

  it("定義があれば $defs に入れ、$ref は #/$defs を指す", () => {
    const X = Schema.Struct({ a: Schema.String }).annotate({ identifier: "X" });
    const root = toClaudeJsonSchema(Schema.Struct({ x: X, y: X }));
    expect(root["$defs"]).toMatchObject({ X: { type: "object", additionalProperties: false } });
    expect(JSON.stringify(root)).toContain('"$ref":"#/$defs/X"');
  });

  it("キーワードと同じ名前のフィールドは残す", () => {
    const root = toClaudeJsonSchema(
      Schema.Struct({ format: Schema.String, pattern: Schema.String, not: Schema.String }),
    ) as { properties: Record<string, unknown>; required: Array<string> };
    expect(Object.keys(root.properties)).toEqual(["format", "pattern", "not"]);
    expect(root.required).toEqual(["format", "pattern", "not"]);
  });

  it("空の共用体（not）があれば例外にする（パックの設定の誤り）", () => {
    expect(() => toClaudeJsonSchema(Schema.Struct({ never: Schema.Never }))).toThrow(/not/);
  });

  it("Record・Tuple・非有限の Number は扱えない形として例外にする", () => {
    expect(convert(Schema.Record(Schema.String, Schema.Int))).toThrow(/not supported.*Record/);
    expect(convert(Schema.Tuple([Schema.String, Schema.Int]))).toThrow(/not supported.*Tuple/);
    expect(convert(Schema.Number)).toThrow(/Schema\.Finite/);
    expect(convert(Schema.Finite)).not.toThrow();
  });

  it("FX パックの台本スキーマを変換できる", () => {
    const { Draft } = makeScriptSchemas({
      scenes: ["price-chart", "headline-card", "key-number"],
      cues: ["event-marker"],
    });
    const root = toClaudeJsonSchema(Draft);
    const text = JSON.stringify(root);
    for (const keyword of ["oneOf", "not", "minimum"]) {
      expect(text).not.toContain(`"${keyword}"`);
    }
    const all = objects(root);
    expect(all.length).toBeGreaterThan(0);
    for (const node of all) expect(node["additionalProperties"]).toBe(false);
  });
});
