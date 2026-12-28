import { WriterFailure } from "@vf/domain/Content/Writer";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ClaudeClient, type ClaudeRequest } from "./ClaudeClient.ts";
import { toClaudeJsonSchema } from "./jsonSchema.ts";

/** 検証の失敗の詳細は長くなりうるので、理由に入れるのは先頭だけにする。 */
const DETAIL_LIMIT = 2000;
const truncate = (text: string): string =>
  text.length <= DETAIL_LIMIT ? text : `${text.slice(0, DETAIL_LIMIT)}…(truncated)`;

export type StructuredRequest = Omit<ClaudeRequest, "schema">;

/**
 * 構造化出力で1つの値を得る（spec §5）。停止理由を必ず確かめ、値をスキーマで検証する。
 * - `refusal`・`max_tokens`・想定外の停止理由は恒久的な失敗（送り直さない）
 * - `schema_enforcement_failed`、JSON として読めない、文字列に包まれている、検証に通らない、は送り直す
 * - 送り直しても得られなければ恒久的な失敗
 */
export const generateStructured = <S extends Schema.Codec<unknown, unknown>>(
  schema: S,
  request: StructuredRequest,
  options: { readonly attempts?: number } = {},
): Effect.Effect<S["Type"], WriterFailure, ClaudeClient> =>
  Effect.gen(function* () {
    const client = yield* ClaudeClient;
    const json = toClaudeJsonSchema(schema);
    const attempts = options.attempts ?? 2;
    let last = "no attempt was made";
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const response = yield* client
        .generate({ ...request, schema: json })
        .pipe(
          Effect.mapError(
            (error) => new WriterFailure({ reason: error.message, transient: error.transient }),
          ),
        );
      if (response.stopReason === "schema_enforcement_failed") {
        last = "schema_enforcement_failed";
        continue;
      }
      // end_turn 以外の本文は途中で切れているか拒否なので、JSON として読まない。
      if (response.stopReason !== "end_turn") {
        return yield* new WriterFailure({
          reason: `stopped with ${response.stopReason}`,
          transient: false,
        });
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(response.text);
      } catch {
        last = "output was not valid JSON";
        continue;
      }
      // 正しい JSON が文字列化されて包まれて返る失敗形態（$schema ラップ事故）。
      if (typeof parsed === "string") {
        last = "output was a JSON string, not an object";
        continue;
      }
      const decoded = yield* Schema.decodeUnknownEffect(schema)(parsed).pipe(Effect.result);
      if (decoded._tag === "Success") return decoded.success;
      last = `output did not match the schema: ${truncate(String(decoded.failure))}`;
    }
    return yield* new WriterFailure({
      reason: `no valid output after ${attempts} attempts: ${last}`,
      transient: false,
    });
  });
