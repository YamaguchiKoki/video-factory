import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Window } from "../Episode/values/Values.ts";
import type { GenrePack } from "../Pack/GenrePack.ts";
import type { ContextRef, NewsItem } from "./NewsItem.ts";
import type { Draft, Outline } from "./Script.ts";
import type { Violation } from "./ScriptLint.ts";
import type { CandidateDraft, Topic } from "./Topic.ts";

/** LLM 呼び出しの失敗。transient ならステージのリトライに任せる。 */
export class WriterFailure extends Schema.TaggedError<WriterFailure>()("WriterFailure", {
  reason: Schema.String,
  transient: Schema.Boolean,
}) {}

/** 台本の入力（構成と本文で共通）。 */
export interface ScriptBrief {
  readonly pack: GenrePack;
  readonly window: Window;
  readonly topics: ReadonlyArray<Topic>;
  readonly items: ReadonlyArray<NewsItem>;
  /** 関連する context 資料（Writer が取得して LLM に渡す）。 */
  readonly contexts: ReadonlyArray<ContextRef>;
  /** レビューの差し戻しコメント。初回は null。 */
  readonly feedback: string | null;
}

/** LLM に頼る処理（全体 spec §3.3 の Writer）。 */
export class Writer extends Context.Service<
  Writer,
  {
    /** 記事を「出来事」単位の候補にまとめる（spec §4.2 の 1）。 */
    readonly proposeCandidates: (input: {
      readonly pack: GenrePack;
      readonly items: ReadonlyArray<NewsItem>;
    }) => Effect.Effect<ReadonlyArray<CandidateDraft>, WriterFailure>;
    /** 構成を決める（spec §4.3 の 1）。 */
    readonly writeOutline: (brief: ScriptBrief) => Effect.Effect<Outline, WriterFailure>;
    /**
     * 本文を書く（spec §4.3 の 2）。violations は前回の ScriptLint の違反（初回は空）。
     * previous は書き直しの元になる前回の台本（lint の書き直しでは違反した台本、
     * レビューの差し戻しでは前の revision の台本）。初稿では省く。
     */
    readonly writeDraft: (
      brief: ScriptBrief,
      outline: Outline,
      violations: ReadonlyArray<Violation>,
      previous?: Draft,
    ) => Effect.Effect<Draft, WriterFailure>;
  }
>()("VideoFactory/Writer") {}
