import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {}) {}

export interface AccessVerifierOptions {
  /** `https://<team>.cloudflareaccess.com` */
  readonly issuer: string;
  /** Access アプリケーションの AUD タグ。 */
  readonly audience: string;
  /** 省略時は issuer の公開鍵セットを取得する。 */
  readonly keys?: JWTVerifyGetKey;
}

/** Cloudflare Access の JWT（`Cf-Access-Jwt-Assertion`）を検証し、操作者のメールアドレスを返す。 */
export const makeAccessVerifier = (options: AccessVerifierOptions) => {
  const keys =
    options.keys ?? createRemoteJWKSet(new URL(`${options.issuer}/cdn-cgi/access/certs`));
  return (token: string): Effect.Effect<string, Unauthorized> =>
    Effect.tryPromise({
      try: () => jwtVerify(token, keys, { issuer: options.issuer, audience: options.audience }),
      catch: () => new Unauthorized(),
    }).pipe(
      Effect.flatMap(({ payload }) =>
        typeof payload.email === "string"
          ? Effect.succeed(payload.email)
          : Effect.fail(new Unauthorized()),
      ),
    );
};
