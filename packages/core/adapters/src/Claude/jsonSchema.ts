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

const unsupported = (shape: string, hint = ""): Error =>
  new Error(`schema shape is not supported for structured outputs: ${shape}${hint}`);

const NON_FINITE = new Set(["Infinity", "-Infinity", "NaN"]);

/** Schema.Number は非有限値を文字列の共用体として出す（{"anyOf":[{"type":"number"},{"enum":["Infinity",...]}]}）。 */
const isNonFiniteMember = (member: unknown): boolean => {
  if (member === null || typeof member !== "object") return false;
  const record = member as Record<string, unknown>;
  const values = Array.isArray(record["enum"]) ? record["enum"] : [record["const"]];
  return values.some((value) => typeof value === "string" && NON_FINITE.has(value));
};

/** 構造化出力で表せない形を、送る前に止める（どれも Schema の選び方の誤り）。 */
const rejectUnsupported = (record: Record<string, unknown>): void => {
  // 空の共用体（Schema.Never）は {"not":{}} になり、構造化出力が 400 で拒否する。パックの設定の誤り。
  if ("not" in record) throw unsupported("`not` (an empty union?)");
  const additional = record["additionalProperties"];
  if (additional !== undefined && additional !== false) {
    throw unsupported("open `additionalProperties` (Schema.Record?)");
  }
  if ("patternProperties" in record || "propertyNames" in record) {
    throw unsupported("`patternProperties` / `propertyNames` (Schema.Record?)");
  }
  if ("prefixItems" in record) throw unsupported("`prefixItems` (Schema.Tuple?)");
  const anyOf = record["anyOf"] ?? record["oneOf"];
  if (Array.isArray(anyOf) && anyOf.some(isNonFiniteMember)) {
    throw unsupported("non-finite numbers (Schema.Number)", "; use Schema.Finite instead");
  }
};

const clean = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.map(clean);
  if (node === null || typeof node !== "object") return node;
  rejectUnsupported(node as Record<string, unknown>);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (DROPPED.has(key)) continue;
    out[key === "oneOf" ? "anyOf" : key] = NAMED.has(key) ? cleanNamed(value) : clean(value);
  }
  if (out["type"] === "object") out["additionalProperties"] = false;
  return out;
};

/**
 * Effect Schema を Claude の構造化出力に渡す JSON Schema にする。
 * モデルに依らない変換だが、Draft ほどの大きさのスキーマは Haiku 5.5 に送らないこと
 * （5.5 以前のモデルには、省略できるキー 24 個まで・共用体 16 個までの上限がある）。
 */
export const toClaudeJsonSchema = (schema: Schema.Top): Record<string, unknown> => {
  // 文書は { dialect, schema, definitions } で、$ref は "#/$defs/<name>" を指す。
  const document = Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" });
  const root =
    Object.keys(document.definitions).length === 0
      ? document.schema
      : { ...document.schema, $defs: document.definitions };
  return clean(root) as Record<string, unknown>;
};
