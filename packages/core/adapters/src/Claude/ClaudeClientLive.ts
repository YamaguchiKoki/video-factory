import Anthropic from "@anthropic-ai/sdk";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  ClaudeCallError,
  ClaudeClient,
  type ClaudePart,
  type ClaudeRequest,
} from "./ClaudeClient.ts";

/** API キー。Worker の初期化で読むので、配備時の環境変数から secret として束縛される。 */
export const AnthropicApiKey = Config.Redacted("ANTHROPIC_API_KEY");

/** サーバー側の代替（`fallbacks`）を有効にする beta。 */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** 一時的な失敗を表す API のエラー種別（stream の途中で返るもの）。 */
const TRANSIENT_TYPES: ReadonlySet<string> = new Set([
  "overloaded_error",
  "api_error",
  "rate_limit_error",
  "timeout_error",
]);

/** SDK の例外を一時的・恒久的に分ける（全体 spec §8）。メッセージの文字列では分けない。 */
export const classifyError = (error: unknown): ClaudeCallError => {
  const message = error instanceof Error ? error.message : String(error);
  if (
    error instanceof Anthropic.RateLimitError ||
    error instanceof Anthropic.InternalServerError ||
    error instanceof Anthropic.APIConnectionError ||
    error instanceof Anthropic.RequestTimeoutError
  ) {
    return new ClaudeCallError({ message, transient: true });
  }
  if (error instanceof Anthropic.APIError) {
    // stream の途中の error イベントは status の無い APIError になるので、本文の error.type で分ける。
    const transient =
      typeof error.status === "number"
        ? error.status >= 500
        : error.type !== null && TRANSIENT_TYPES.has(error.type);
    return new ClaudeCallError({ message, transient });
  }
  return new ClaudeCallError({ message, transient: false });
};

export const toContentBlock = (part: ClaudePart) =>
  part.type === "text"
    ? { type: "text" as const, text: part.text }
    : {
        type: "document" as const,
        source: {
          type: "base64" as const,
          media_type: "application/pdf" as const,
          data: part.base64,
        },
        title: part.title,
        ...(part.cache ? { cache_control: { type: "ephemeral" as const } } : {}),
      };

/** リクエストを SDK の引数にする。`betas` / `fallbacks` は fallback が true のときだけ付ける。 */
export const toParams = (request: ClaudeRequest): MessageCreateParamsNonStreaming => ({
  model: request.model,
  max_tokens: request.maxTokens,
  ...(request.fallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
  thinking: { type: "adaptive" },
  output_config: {
    effort: request.effort,
    format: { type: "json_schema", schema: request.schema },
  },
  system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
  messages: [{ role: "user", content: request.parts.map(toContentBlock) }],
});

export const ClaudeClientLive = Layer.effect(
  ClaudeClient,
  Effect.gen(function* () {
    const apiKey = yield* AnthropicApiKey;
    // 一時的な失敗の送り直しは SDK の既定（maxRetries: 2）に任せ、自前のループは書かない。
    const client = new Anthropic({ apiKey: Redacted.value(apiKey), maxRetries: 2 });
    return ClaudeClient.of({
      generate: (request) =>
        Effect.tryPromise({
          // 長い出力でも HTTP のタイムアウトに当たらないよう stream で受ける。
          try: async (signal) => {
            const message = await client.beta.messages
              .stream(toParams(request), { signal })
              .finalMessage();
            const text = message.content
              .flatMap((block) => (block.type === "text" ? [block.text] : []))
              .join("");
            return { stopReason: message.stop_reason ?? "unknown", text };
          },
          catch: classifyError,
        }),
    });
  }),
);
