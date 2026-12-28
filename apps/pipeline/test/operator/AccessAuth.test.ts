import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { AccessConfig, makeAccessVerifier } from "../../src/operator/AccessAuth.ts";

const ISSUER = "https://example.cloudflareaccess.com";
const AUD = "test-aud";

const setup = async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const hmac = new TextEncoder().encode("hmac-secret-0123456789abcdefghijklmnop");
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
  // 鍵セットに HS256 の鍵が紛れても、RS256 以外の署名は受け付けない。
  const signHs256 = (claims: Record<string, unknown>) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer(ISSUER)
      .setAudience(AUD)
      .setExpirationTime("5m")
      .sign(hmac);
  const verifyAnyKey = makeAccessVerifier({
    issuer: ISSUER,
    audience: AUD,
    keys: async () => hmac,
  });
  return { verify, sign, signHs256, verifyAnyKey };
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

  it.effect("サービストークン（email が無い）は common_name を操作者にする", () =>
    Effect.gen(function* () {
      const { verify, sign } = yield* Effect.promise(setup);
      const token = yield* Effect.promise(() => sign({ common_name: "abc.access" }));
      expect(yield* verify(token)).toBe("abc.access");
    }),
  );

  it.effect("RS256 以外の署名は拒否する", () =>
    Effect.gen(function* () {
      const { verifyAnyKey, signHs256 } = yield* Effect.promise(setup);
      const token = yield* Effect.promise(() => signHs256({ email: "op@example.com" }));
      expect(yield* rejected(verifyAnyKey(token))).toBe("Unauthorized");
    }),
  );
});

const readAccessConfig = (env: Record<string, string>) =>
  AccessConfig.parse(ConfigProvider.fromUnknown(env));

describe("AccessConfig", () => {
  it.effect("https の issuer と空でない AUD を読む", () =>
    Effect.gen(function* () {
      expect(
        yield* readAccessConfig({
          ACCESS_ISSUER: "https://team.cloudflareaccess.com",
          ACCESS_AUD: "aud",
        }),
      ).toEqual({ issuer: "https://team.cloudflareaccess.com", audience: "aud" });
    }),
  );

  it.effect("issuer の誤りと空の AUD は設定エラー", () =>
    Effect.gen(function* () {
      const envs: Array<Record<string, string>> = [
        { ACCESS_ISSUER: "http://team.cloudflareaccess.com", ACCESS_AUD: "aud" },
        { ACCESS_ISSUER: "https://team.cloudflareaccess.com/", ACCESS_AUD: "aud" },
        { ACCESS_ISSUER: "https://team.cloudflareaccess.com/x", ACCESS_AUD: "aud" },
        { ACCESS_ISSUER: "team.cloudflareaccess.com", ACCESS_AUD: "aud" },
        { ACCESS_ISSUER: "", ACCESS_AUD: "aud" },
        { ACCESS_ISSUER: "https://team.cloudflareaccess.com", ACCESS_AUD: "" },
        { ACCESS_ISSUER: "https://team.cloudflareaccess.com" },
      ];
      for (const env of envs) {
        expect(Exit.isFailure(yield* Effect.exit(readAccessConfig(env)))).toBe(true);
      }
    }),
  );
});
