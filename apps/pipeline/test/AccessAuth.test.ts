import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { makeAccessVerifier } from "../src/AccessAuth.ts";

const ISSUER = "https://example.cloudflareaccess.com";
const AUD = "test-aud";

const setup = async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const verify = makeAccessVerifier({
    issuer: ISSUER,
    audience: AUD,
    keys: createLocalJWKSet({ keys: [jwk] }),
  });
  const sign = (
    claims: Record<string, unknown>,
    { audience = AUD, issuer = ISSUER }: { audience?: string; issuer?: string } = {},
  ) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime("5m")
      .sign(privateKey);
  return { verify, sign };
};

const rejected = (effect: Effect.Effect<string, { readonly _tag: string }>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error._tag),
  );

describe("makeAccessVerifier", () => {
  it.effect("正しい JWT ならメールアドレスを返す", () =>
    Effect.gen(function* () {
      const { verify, sign } = yield* Effect.promise(setup);
      const token = yield* Effect.promise(() => sign({ email: "op@example.com" }));
      expect(yield* verify(token)).toBe("op@example.com");
    }),
  );

  it.effect("audience が違えば拒否する", () =>
    Effect.gen(function* () {
      const { verify, sign } = yield* Effect.promise(setup);
      const token = yield* Effect.promise(() =>
        sign({ email: "op@example.com" }, { audience: "other" }),
      );
      expect(yield* rejected(verify(token))).toBe("Unauthorized");
    }),
  );

  it.effect("issuer が違えば拒否する", () =>
    Effect.gen(function* () {
      const { verify, sign } = yield* Effect.promise(setup);
      const token = yield* Effect.promise(() =>
        sign({ email: "op@example.com" }, { issuer: "https://evil.cloudflareaccess.com" }),
      );
      expect(yield* rejected(verify(token))).toBe("Unauthorized");
    }),
  );

  it.effect("メールアドレスが無ければ拒否する", () =>
    Effect.gen(function* () {
      const { verify, sign } = yield* Effect.promise(setup);
      const token = yield* Effect.promise(() => sign({ sub: "service-token" }));
      expect(yield* rejected(verify(token))).toBe("Unauthorized");
    }),
  );

  it.effect("JWT でない文字列は拒否する", () =>
    Effect.gen(function* () {
      const { verify } = yield* Effect.promise(setup);
      expect(yield* rejected(verify("garbage"))).toBe("Unauthorized");
    }),
  );
});
