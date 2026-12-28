import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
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

const configError = (message: string) =>
  new Config.ConfigError(new ConfigProvider.SourceError({ message }));

/** `https://<team>.cloudflareaccess.com` の形（パスも末尾のスラッシュも無い）でなければ誤り。 */
const checkIssuer = (issuer: string) => {
  const ok =
    URL.canParse(issuer) &&
    (() => {
      const url = new URL(issuer);
      return url.protocol === "https:" && url.pathname === "/" && !url.search && !url.hash;
    })();
  return ok && !issuer.endsWith("/")
    ? Effect.succeed(issuer)
    : Effect.fail(
        configError(
          "ACCESS_ISSUER must be https://<team>.cloudflareaccess.com (no path or trailing slash)",
        ),
      );
};

/** Access の設定。Worker の初期化で読むので、誤りは配備の時点で失敗する。 */
export const AccessConfig = Config.all({
  issuer: Config.String("ACCESS_ISSUER").pipe(Config.mapEffect(checkIssuer)),
  audience: Config.String("ACCESS_AUD").pipe(
    Config.mapEffect((audience) =>
      audience.trim() === ""
        ? Effect.fail(configError("ACCESS_AUD must not be empty"))
        : Effect.succeed(audience),
    ),
  ),
});

/**
 * Cloudflare Access の JWT（`Cf-Access-Jwt-Assertion`）を検証し、操作者を返す。
 * 人はメールアドレス、サービストークン（email が無い）は `common_name`（クライアント ID）。
 * 署名は RS256 だけを受け付ける。
 */
export const makeAccessVerifier = (options: AccessVerifierOptions) => {
  const keys =
    options.keys ?? createRemoteJWKSet(new URL(`${options.issuer}/cdn-cgi/access/certs`));
  return (token: string): Effect.Effect<string, Unauthorized> =>
    Effect.tryPromise({
      try: () =>
        jwtVerify(token, keys, {
          issuer: options.issuer,
          audience: options.audience,
          algorithms: ["RS256"],
        }),
      catch: () => new Unauthorized(),
    }).pipe(
      Effect.flatMap(({ payload }) =>
        typeof payload.email === "string" && payload.email !== ""
          ? Effect.succeed(payload.email)
          : typeof payload.common_name === "string" && payload.common_name !== ""
            ? Effect.succeed(payload.common_name)
            : Effect.fail(new Unauthorized()),
      ),
    );
};
