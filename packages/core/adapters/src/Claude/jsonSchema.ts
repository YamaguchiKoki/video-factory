import * as Schema from "effect/Schema";

/**
 * 構造化出力で扱えない（または扱いが不確かな）制約のキーワード。値の最終的な検証は Effect Schema が
 * 行う（generateStructured）ので、JSON Schema からは落としてよい。
 */
const DROPPED = new Set([
  "$schema",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minLength",
  "maxLength",
  "pattern",
  "minItems",
  "maxItems",
  "format",
]);

/** 値が「名前 → スキーマ」の表になっているキーワード。キーはフィールド名なので、値だけを清める。 */
const NAMED = new Set(["properties", "$defs"]);

const cleanNamed = (table: unknown): unknown => {
  if (table === null || typeof table !== "object" || Array.isArray(table)) return clean(table);
  return Object.fromEntries(Object.entries(table).map(([name, value]) => [name, clean(value)]));
};

const clean = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(clean);
  if (node === null || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    // 空の共用体（Schema.Never）は {"not":{}} になり、構造化出力が 400 で拒否する。パックの設定の誤り。
    if (key === "not") throw new Error("JSON Schema contains `not` (an empty union?)");
    if (DROPPED.has(key)) continue;
    out[key === "oneOf" ? "anyOf" : key] = NAMED.has(key) ? cleanNamed(value) : clean(value);
  }
  if (out["type"] === "object") out["additionalProperties"] = false;
  return out;
};

/** Effect Schema を Claude の構造化出力に渡す JSON Schema にする。 */
export const toClaudeJsonSchema = (schema: Schema.Top): Record<string, unknown> => {
  // 文書は { dialect, schema, definitions } で、$ref は "#/$defs/<name>" を指す。
  const document = Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" });
  const root =
    Object.keys(document.definitions).length === 0
      ? document.schema
      : { ...document.schema, $defs: document.definitions };
  return clean(root) as Record<string, unknown>;
};
