import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import {
  type AccessIdentity,
  AllowedOperator,
  operatorOf,
} from "../../../src/inbound/operator/AccessAuth.ts";

const ALLOWED = "op@example.com";

const admitted = (identity: AccessIdentity | undefined) => ({
  getIdentity: () => Effect.succeed(identity),
});

const rejected = (effect: Effect.Effect<string, { readonly _tag: string }>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error._tag),
  );

describe("operatorOf", () => {
  it.effect("許可したメールアドレスなら、それを返す（大文字と小文字は区別しない）", () =>
    Effect.gen(function* () {
      expect(yield* operatorOf(admitted({ email: "op@example.com" }), ALLOWED)).toBe(ALLOWED);
      expect(yield* operatorOf(admitted({ email: "Op@Example.com" }), ALLOWED)).toBe(ALLOWED);
    }),
  );

  it.effect("Access を通っても、許可していない人なら Unauthorized", () =>
    Effect.gen(function* () {
      expect(yield* rejected(operatorOf(admitted({ email: "other@example.com" }), ALLOWED))).toBe(
        "Unauthorized",
      );
    }),
  );

  it.effect("Access を通っていなければ Unauthorized", () =>
    Effect.gen(function* () {
      expect(yield* rejected(operatorOf(undefined, ALLOWED))).toBe("Unauthorized");
    }),
  );

  it.effect("相手を特定できなければ Unauthorized（メールアドレスの無いサービストークンも）", () =>
    Effect.gen(function* () {
      expect(yield* rejected(operatorOf(admitted(undefined), ALLOWED))).toBe("Unauthorized");
      expect(yield* rejected(operatorOf(admitted({}), ALLOWED))).toBe("Unauthorized");
      expect(yield* rejected(operatorOf(admitted({ email: "" }), ALLOWED))).toBe("Unauthorized");
    }),
  );

  it.effect("認証の情報を読めなければ Unauthorized", () =>
    Effect.gen(function* () {
      const broken = { getIdentity: () => Effect.fail(new Error("identity endpoint down")) };
      expect(yield* rejected(operatorOf(broken, ALLOWED))).toBe("Unauthorized");
    }),
  );
});

const readAllowed = (env: Record<string, string>) =>
  AllowedOperator.parse(ConfigProvider.fromUnknown(env));

describe("AllowedOperator", () => {
  it.effect("前後の空白を除き、小文字にそろえて読む", () =>
    Effect.gen(function* () {
      expect(yield* readAllowed({ ACCESS_ALLOWED_EMAIL: " Op@Example.com " })).toBe(ALLOWED);
    }),
  );

  it.effect("無い、または空なら設定エラー", () =>
    Effect.gen(function* () {
      const envs: Array<Record<string, string>> = [{}, { ACCESS_ALLOWED_EMAIL: "  " }];
      for (const env of envs) {
        const error = yield* Effect.flip(readAllowed(env));
        expect(error._tag).toBe("ConfigError");
      }
    }),
  );
});
