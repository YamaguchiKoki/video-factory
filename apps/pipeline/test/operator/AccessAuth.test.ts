import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type AccessIdentity, operatorOf } from "../../src/operator/AccessAuth.ts";

const admitted = (identity: AccessIdentity | undefined) => ({
  getIdentity: () => Effect.succeed(identity),
});

const rejected = (effect: Effect.Effect<string, { readonly _tag: string }>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error._tag),
  );

describe("operatorOf", () => {
  it.effect("人の認証ならメールアドレスを返す", () =>
    Effect.gen(function* () {
      expect(yield* operatorOf(admitted({ email: "op@example.com" }))).toBe("op@example.com");
    }),
  );

  it.effect("サービストークンの認証ならクライアント ID を返す", () =>
    Effect.gen(function* () {
      expect(yield* operatorOf(admitted({ service_token_id: "client-1" }))).toBe("client-1");
    }),
  );

  it.effect("Access を通っていなければ Unauthorized", () =>
    Effect.gen(function* () {
      expect(yield* rejected(operatorOf(undefined))).toBe("Unauthorized");
    }),
  );

  it.effect("相手を特定できなければ Unauthorized", () =>
    Effect.gen(function* () {
      expect(yield* rejected(operatorOf(admitted(undefined)))).toBe("Unauthorized");
      expect(yield* rejected(operatorOf(admitted({})))).toBe("Unauthorized");
      expect(yield* rejected(operatorOf(admitted({ email: "", service_token_id: "" })))).toBe(
        "Unauthorized",
      );
    }),
  );

  it.effect("認証の情報を読めなければ Unauthorized", () =>
    Effect.gen(function* () {
      const broken = { getIdentity: () => Effect.fail(new Error("identity endpoint down")) };
      expect(yield* rejected(operatorOf(broken))).toBe("Unauthorized");
    }),
  );
});
