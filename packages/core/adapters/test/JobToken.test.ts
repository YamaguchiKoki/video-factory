import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { signJobToken, verifyJobToken, type JobClaims } from "../src/JobToken.ts";

const SECRET = "test-secret-0123456789";
const NOW = 1_900_000_000;
const claims: JobClaims = {
  runId: "fx-daily:2026-12-24",
  attempt: 1,
  job: "render",
  jobAttempt: 2,
  exp: 2_000_000_000,
};

/** 検証が InvalidJobToken で失敗し、その理由を返す（defect なら失敗する）。 */
const rejectionOf = (secret: string, token: string, now = NOW) =>
  verifyJobToken(secret, token, now).pipe(
    Effect.flip,
    Effect.map((error) => {
      expect(error._tag).toBe("InvalidJobToken");
      return error.reason;
    }),
  );

describe("JobToken", () => {
  it.effect("署名したトークンは検証を通り、同じ claims を返す", () =>
    Effect.gen(function* () {
      const token = yield* signJobToken(SECRET, claims);
      expect(yield* verifyJobToken(SECRET, token, NOW)).toEqual(claims);
    }),
  );

  it.effect("別の秘密鍵では検証に失敗する", () =>
    Effect.gen(function* () {
      const token = yield* signJobToken(SECRET, claims);
      expect(yield* rejectionOf("other-secret", token)).toBe("bad signature");
    }),
  );

  it.effect("改ざんした claims は検証に失敗する", () =>
    Effect.gen(function* () {
      const token = yield* signJobToken(SECRET, claims);
      const [, signature] = token.split(".");
      const forged = `${btoa(JSON.stringify({ ...claims, jobAttempt: 3 }))}.${signature}`;
      expect(yield* rejectionOf(SECRET, forged)).toBe("bad signature");
    }),
  );

  it.effect("期限切れは検証に失敗する", () =>
    Effect.gen(function* () {
      const token = yield* signJobToken(SECRET, claims);
      expect(yield* rejectionOf(SECRET, token, 2_000_000_001)).toBe("expired");
    }),
  );

  it.effect("形式の壊れたトークンは defect ではなく InvalidJobToken で失敗する", () =>
    Effect.gen(function* () {
      expect(yield* rejectionOf(SECRET, "garbage")).toBe("malformed");
      expect(yield* rejectionOf(SECRET, "a.b.c")).toBe("malformed");
      expect(yield* rejectionOf(SECRET, "abc.!!!")).toBe("malformed");
    }),
  );
});
