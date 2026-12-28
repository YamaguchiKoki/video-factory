import * as Schema from "effect/Schema";

/** 正規化した記事。id は正規化した URL のハッシュ（itemIdOf）。時刻は ISO-8601（UTC）。 */
export const NewsItem = Schema.Struct({
  id: Schema.String,
  source: Schema.String,
  url: Schema.String,
  /** 解析できる ISO-8601（UTC）であること（ソースのプラグインが読めない日時の記事を捨てる）。 */
  publishedAt: Schema.String,
  title: Schema.String,
  summary: Schema.String,
  language: Schema.Literals(["en", "ja"]),
});
export type NewsItem = typeof NewsItem.Type;

/** ソースごとの取得状況。失敗したソースも記録して続ける。 */
export const SourceStatus = Schema.Struct({
  source: Schema.String,
  ok: Schema.Boolean,
  count: Schema.Int,
  error: Schema.optionalKey(Schema.String),
});
export type SourceStatus = typeof SourceStatus.Type;

/** Collect の成果物 `collect.items`。 */
export const CollectedItems = Schema.Struct({
  items: Schema.Array(NewsItem),
  statuses: Schema.Array(SourceStatus),
});
export type CollectedItems = typeof CollectedItems.Type;

/** context ソースの資料の参照（FX Wave なら通貨ごとの PDF）。本文は Script で取得する。 */
export const ContextRef = Schema.Struct({
  source: Schema.String,
  subject: Schema.String,
  label: Schema.String,
  url: Schema.String,
});
export type ContextRef = typeof ContextRef.Type;

/** Collect の成果物 `collect.context`。 */
export const CollectedContext = Schema.Struct({
  refs: Schema.Array(ContextRef),
  statuses: Schema.Array(SourceStatus),
});
export type CollectedContext = typeof CollectedContext.Type;
