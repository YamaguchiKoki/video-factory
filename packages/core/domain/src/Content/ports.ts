import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { SourceConfig } from "../Pack/GenrePack.ts";
import type { ContextRef, NewsItem } from "./NewsItem.ts";

/** HTTP の失敗。transient は 5xx・429・タイムアウト・接続エラー。 */
export class HttpFailure extends Schema.TaggedError<HttpFailure>()("HttpFailure", {
  url: Schema.String,
  status: Schema.NullOr(Schema.Int),
  transient: Schema.Boolean,
  message: Schema.String,
}) {}

/** 外部への HTTP GET。User-Agent・タイムアウト・リトライは実装（adapters/FetchHttp）が持つ。 */
export class HttpFetch extends Context.Service<
  HttpFetch,
  {
    readonly getText: (url: string) => Effect.Effect<string, HttpFailure>;
    readonly getBytes: (url: string) => Effect.Effect<Uint8Array, HttpFailure>;
  }
>()("VideoFactory/HttpFetch") {}

/** ソース単位の失敗。Collect は記録して続ける（spec §4.1）。 */
export class SourceFailure extends Schema.TaggedError<SourceFailure>()("SourceFailure", {
  source: Schema.String,
  transient: Schema.Boolean,
  message: Schema.String,
}) {}

/**
 * ソースのプラグイン。kind が SourceConfig.kind と一致したものが使われる。options の検証は
 * プラグインが自分のスキーマで行い、誤りは SourceFailure（transient: false）にする。
 * news は対象期間で絞る前の記事を返す（期間の絞り込みと重複除去は Newsroom が行う）。
 */
export interface SourcePlugin {
  readonly kind: string;
  readonly news?: (
    source: SourceConfig,
  ) => Effect.Effect<ReadonlyArray<NewsItem>, SourceFailure, HttpFetch>;
  readonly context?: (
    source: SourceConfig,
  ) => Effect.Effect<ReadonlyArray<ContextRef>, SourceFailure, HttpFetch>;
}

/** 使えるソースのプラグインの一覧。apps/pipeline が組み立てる。 */
export class SourcePlugins extends Context.Service<SourcePlugins, ReadonlyArray<SourcePlugin>>()(
  "VideoFactory/SourcePlugins",
) {}

export const findPlugin = <P extends { readonly kind: string }>(
  plugins: ReadonlyArray<P>,
  kind: string,
): P | undefined => plugins.find((plugin) => plugin.kind === kind);
