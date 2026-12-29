import { describe, expect, it } from "@effect/vitest";
import { signJobToken } from "@vf/adapters/JobToken";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import {
  handleJobCallback,
  type RecordJobResultInput,
} from "../../../src/inbound/jobs/JobCallback.ts";

const SECRET = Redacted.make("test-secret-0123456789abcdefghijklmnop");
const NOW = 1_900_000_000;
const RESULT = { _tag: "Succeeded", artifacts: { "render.long": "runs/x/render/long.mp4" } };

const tokenFor = (secret = SECRET) =>
  signJobToken(Redacted.value(secret), {
    runId: "fx-daily:2026-12-24",
    attempt: 1,
    job: "render",
    jobAttempt: 2,
    exp: NOW + 60,
  });

const call = (
  body: unknown,
  options: {
    secret?: Redacted.Redacted<string>;
    record?: (input: RecordJobResultInput) => Effect.Effect<unknown, unknown>;
  } = {},
) => {
  const recorded: Array<RecordJobResultInput> = [];
  return handleJobCallback({
    secret: options.secret ?? SECRET,
    body: Effect.succeed(body),
    nowSeconds: NOW,
    record:
      options.record ??
      ((input) =>
        Effect.sync(() => {
          recorded.push(input);
        })),
  }).pipe(Effect.map((response) => ({ status: response.status, recorded })));
};

describe("handleJobCallback", () => {
  it.effect("正しいトークンなら結果を記録して 200", () =>
    Effect.gen(function* () {
      const token = yield* tokenFor();
      const { status, recorded } = yield* call({ token, result: RESULT });
      expect(status).toBe(200);
      expect(recorded).toEqual([
        { runId: "fx-daily:2026-12-24", attempt: 1, job: "render", jobAttempt: 2, result: RESULT },
      ]);
    }),
  );

  it.effect("不正なトークンは 401 で、記録しない", () =>
    Effect.gen(function* () {
      const { status, recorded } = yield* call({ token: "garbage", result: RESULT });
      expect(status).toBe(401);
      expect(recorded).toEqual([]);
    }),
  );

  it.effect("別の秘密鍵で署名したトークンは 401", () =>
    Effect.gen(function* () {
      const token = yield* tokenFor(Redacted.make("other-secret-0123456789abcdefghijklmn"));
      expect((yield* call({ token, result: RESULT })).status).toBe(401);
    }),
  );

  it.effect("秘密鍵が使えない（設定の誤り）なら 500", () =>
    Effect.gen(function* () {
      const token = yield* tokenFor();
      const { status, recorded } = yield* call(
        { token, result: RESULT },
        { secret: Redacted.make("short") },
      );
      expect(status).toBe(500);
      expect(recorded).toEqual([]);
    }),
  );

  it.effect("トークンが無い本文は 400", () =>
    Effect.gen(function* () {
      expect((yield* call({ result: RESULT })).status).toBe(400);
      expect((yield* call("not json object")).status).toBe(400);
    }),
  );

  it.effect("記録に失敗したら 500", () =>
    Effect.gen(function* () {
      const token = yield* tokenFor();
      const { status } = yield* call(
        { token, result: RESULT },
        { record: () => Effect.fail("boom") },
      );
      expect(status).toBe(500);
    }),
  );

  it.effect("トークンを先に検証する: 不正なトークンなら、結果の形が違っても 401", () =>
    Effect.gen(function* () {
      expect((yield* call({ token: "garbage", result: { _tag: "Nope" } })).status).toBe(401);
      expect((yield* call({ token: "garbage" })).status).toBe(401);
    }),
  );

  it.effect("正しいトークンでも結果の形が違えば 400 で、記録しない", () =>
    Effect.gen(function* () {
      const token = yield* tokenFor();
      const { status, recorded } = yield* call({ token, result: { _tag: "Nope" } });
      expect(status).toBe(400);
      expect(recorded).toEqual([]);
    }),
  );
});
