import * as Context from "effect/Context";
import * as Data from "effect/Data";
import type * as Effect from "effect/Effect";

export type ClaudePart =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "pdf";
      readonly base64: string;
      readonly title: string;
      /** true なら、この PDF までを prompt caching の区切り（cache_control）にする。 */
      readonly cache?: boolean;
    };

export interface ClaudeRequest {
  readonly model: string;
  /** 固定の指示（persona・形式）。prompt caching が効くよう、可変の内容は parts に置く。 */
  readonly system: string;
  readonly parts: ReadonlyArray<ClaudePart>;
  /** 構造化出力の JSON Schema（toClaudeJsonSchema の出力）。 */
  readonly schema: Record<string, unknown>;
  readonly effort: "low" | "medium" | "high";
  readonly maxTokens: number;
  /**
   * 拒否されたときにサーバー側で別モデルへ回すか（`fallbacks: "default"`）。Opus / Sonnet / Fable 用。
   * Haiku 5.5 にはサーバー側の代替が無いので、Haiku の呼び出しでは false にする。
   */
  readonly fallback: boolean;
}

export interface ClaudeResponse {
  readonly stopReason: string;
  /** text ブロックをつないだもの。 */
  readonly text: string;
}

/** SDK の呼び出しの失敗。transient は SDK の例外クラスで決める（ClaudeClientLive の classifyError）。 */
export class ClaudeCallError extends Data.TaggedError("ClaudeCallError")<{
  readonly message: string;
  readonly transient: boolean;
}> {}

/** Claude API を1回呼ぶ。SDK を使うのは実装（ClaudeClientLive）だけ。 */
export class ClaudeClient extends Context.Service<
  ClaudeClient,
  { readonly generate: (request: ClaudeRequest) => Effect.Effect<ClaudeResponse, ClaudeCallError> }
>()("VideoFactory/ClaudeClient") {}
