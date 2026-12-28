import { verifyJobToken } from "@vf/adapters/JobToken";
import { RunId } from "@vf/domain/Episode/Episode.id";
import { JobResult } from "@vf/domain/Episode/Values";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

export const CallbackBody = Schema.Struct({ token: Schema.String, result: JobResult });

/** RecordJobResult の入力。 */
export interface RecordJobResultInput {
  readonly runId: RunId;
  readonly attempt: number;
  readonly job: string;
  readonly jobAttempt: number;
  readonly result: JobResult;
}

export interface JobCallbackOptions<R> {
  readonly secret: Redacted.Redacted<string>;
  /** リクエストの JSON 本文。読めなければ 400。 */
  readonly body: Effect.Effect<unknown, unknown>;
  readonly nowSeconds: number;
  /** 検証を通った結果を記録する（Worker では JobsApi の in-process クライアント）。 */
  readonly record: (input: RecordJobResultInput) => Effect.Effect<unknown, unknown, R>;
}

/**
 * `POST /jobs/callback`。署名トークンで認証する（Access の外）。
 * 本文の誤りは 400、トークンの不正は 401、秘密鍵の誤り（設定の誤り）と記録の失敗は
 * ログに出して 500 にする。
 */
export const handleJobCallback = <R>(options: JobCallbackOptions<R>) =>
  Effect.gen(function* () {
    const body = yield* options.body.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(CallbackBody)),
      Effect.option,
    );
    if (body._tag === "None") return HttpServerResponse.text("bad request", { status: 400 });
    const verified = yield* verifyJobToken(
      Redacted.value(options.secret),
      body.value.token,
      options.nowSeconds,
    ).pipe(
      Effect.map((claims) => ({ _tag: "Valid" as const, claims })),
      Effect.catchTags({
        InvalidJobToken: (error) =>
          Effect.logWarning(`job callback rejected: ${error.reason}`).pipe(
            Effect.as({ _tag: "Unauthorized" as const }),
          ),
        InvalidJobSecret: (error) =>
          Effect.logError(`job callback cannot verify tokens: ${error.reason}`).pipe(
            Effect.as({ _tag: "Misconfigured" as const }),
          ),
      }),
    );
    if (verified._tag === "Unauthorized") {
      return HttpServerResponse.text("unauthorized", { status: 401 });
    }
    if (verified._tag === "Misconfigured") {
      return HttpServerResponse.text("internal error", { status: 500 });
    }
    const { claims } = verified;
    const recorded = yield* options
      .record({
        runId: RunId.make(claims.runId),
        attempt: claims.attempt,
        job: claims.job,
        jobAttempt: claims.jobAttempt,
        result: body.value.result,
      })
      .pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logError("job callback failed to record the result", cause).pipe(Effect.as(false)),
        ),
      );
    return recorded
      ? HttpServerResponse.text("ok")
      : HttpServerResponse.text("internal error", { status: 500 });
  });
