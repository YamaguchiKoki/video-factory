import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { signJobToken, verifyJobToken, type JobClaims } from "../src/JobToken.ts";

const SECRET = "test-secret-0123456789abcdefghijklmnop";
const OTHER_SECRET = "other-secret-0123456789abcdefghijklmn";
const NOW = 1_900_000_000;
const claims: JobClaims = {
  runId: "fx-daily:2026-12-24",
  attempt: 1,
  job: "render",
  jobAttempt: 2,
  exp: 2_000_000_000,
};

const BASE64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** base64url の署名を atob で復号する（atob は末尾の使われないビットを無視する）。 */
const decode = (text: string) => atob(text.replaceAll("-", "+").replaceAll("_", "/") + "=");

/** 検証が InvalidJobToken で失敗し、その理由を返す（defect なら失敗する）。 */
const rejectionOf = (secret: string, token: string, now = NOW) =>
  verifyJobToken(secret, token, now).pipe(
    Effect.flip,
    Effect.map((error) => {
      expect(error._tag).toBe("InvalidJobToken");
      return error._tag === "InvalidJobToken" ? error.reason : null;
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
      expect(yield* rejectionOf(OTHER_SECRET, token)).toBe("bad signature");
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

  it.effect("期限の秒ちょうどからは期限切れで、その1秒前までは通る", () =>
    Effect.gen(function* () {
      const token = yield* signJobToken(SECRET, claims);
      expect(yield* verifyJobToken(SECRET, token, claims.exp - 1)).toEqual(claims);
      expect(yield* rejectionOf(SECRET, token, claims.exp)).toBe("expired");
      expect(yield* rejectionOf(SECRET, token, claims.exp + 1)).toBe("expired");
    }),
  );

  it.effect("形式の壊れたトークンは defect ではなく InvalidJobToken で失敗する", () =>
    Effect.gen(function* () {
      expect(yield* rejectionOf(SECRET, "garbage")).toBe("malformed");
      expect(yield* rejectionOf(SECRET, "a.b.c")).toBe("malformed");
      expect(yield* rejectionOf(SECRET, "abc.!!!")).toBe("malformed");
    }),
  );

  it.effect("署名の使われないビットだけを変えた別表記は受け付けない", () =>
    Effect.gen(function* () {
      const token = yield* signJobToken(SECRET, claims);
      const [body, signature = ""] = token.split(".");
      const last = BASE64URL.indexOf(signature.slice(-1));
      // 32 バイトの署名は 43 文字で、最後の文字の下位2ビットは使われない。
      const variant = `${signature.slice(0, -1)}${BASE64URL[last ^ 1]}`;
      // atob は使われないビットを無視するので、復号すると同じバイト列になる。
      expect(decode(variant)).toBe(decode(signature));
      expect(yield* rejectionOf(SECRET, `${body}.${variant}`)).toBe("malformed");
      expect(yield* rejectionOf(SECRET, `${body}.${signature}A`)).toBe("malformed");
    }),
  );

  it.effect("短すぎる秘密鍵では、署名も検証も defect ではなく InvalidJobSecret で失敗する", () =>
    Effect.gen(function* () {
      const token = yield* signJobToken(SECRET, claims);
      for (const secret of ["", "short-secret"]) {
        expect((yield* Effect.flip(signJobToken(secret, claims)))._tag).toBe("InvalidJobSecret");
        expect((yield* Effect.flip(verifyJobToken(secret, token, NOW)))._tag).toBe(
          "InvalidJobSecret",
        );
      }
    }),
  );
});
