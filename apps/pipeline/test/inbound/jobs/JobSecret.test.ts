import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { JobTokenSecret } from "../../../src/inbound/jobs/JobSecret.ts";

const read = (env: Record<string, string>) => JobTokenSecret.parse(ConfigProvider.fromUnknown(env));

describe("JobTokenSecret", () => {
  it.effect("32 バイト以上なら Redacted で返す", () =>
    Effect.gen(function* () {
      const secret = yield* read({ JOB_TOKEN_SECRET: "x".repeat(32) });
      expect(Redacted.value(secret)).toBe("x".repeat(32));
    }),
  );

  it.effect("短すぎる秘密鍵は設定エラーにし、値をメッセージに含めない", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(read({ JOB_TOKEN_SECRET: "short-secret" }));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(String(Exit.isFailure(exit) ? exit.cause : "")).not.toContain("short-secret");
    }),
  );

  it.effect("未設定は設定エラー", () =>
    Effect.gen(function* () {
      expect(Exit.isFailure(yield* Effect.exit(read({})))).toBe(true);
    }),
  );
});
