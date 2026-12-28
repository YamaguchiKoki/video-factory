import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {}) {}

/**
 * 運用 API を使ってよい人のメールアドレス。スタックの Access のポリシーと同じ値を Worker も読み、
 * Worker の側でも照合する。Worker の初期化で読むので、無ければ配備の時点で失敗する。
 */
export const AllowedOperator = Config.String("ACCESS_ALLOWED_EMAIL").pipe(
  Config.mapEffect((email) =>
    email.trim() === ""
      ? Effect.fail(
          new Config.ConfigError(
            new ConfigProvider.SourceError({ message: "ACCESS_ALLOWED_EMAIL must not be empty" }),
          ),
        )
      : Effect.succeed(email.trim().toLowerCase()),
  ),
);

/** Access が認証した相手のうち、操作者の特定に使う欄。 */
export interface AccessIdentity {
  readonly email?: string;
}

/**
 * Cloudflare Access が通したリクエストに付く認証の情報（`ctx.access`）。
 * ヘッダではなく実行環境から渡るので、クライアントは偽造できない。
 * Access を通っていないリクエストでは無い（`undefined`）。
 */
export interface AccessAdmission<E, R> {
  readonly getIdentity: () => Effect.Effect<AccessIdentity | undefined, E, R>;
}

/**
 * Access が通したリクエストの操作者（メールアドレス）を返す。Access を通っていない、
 * 相手を特定できない（サービストークンを含む）、または許可したメールアドレスでなければ Unauthorized。
 *
 * Worker 全体は Access の背後にあるが、Worker でも照合する。同じアカウントの別の Access
 * アプリケーション（全 Worker を対象に組織の全員を通すものなど）がこの Worker を通しても、
 * 許可した人以外は運用 API を使えない。
 */
export const operatorOf = <E, R>(
  access: AccessAdmission<E, R> | undefined,
  allowed: string,
): Effect.Effect<string, Unauthorized, R> =>
  access === undefined
    ? Effect.fail(new Unauthorized())
    : access.getIdentity().pipe(
        // 認証の情報を読めないのは障害なので、拒否する前に記録する（ログインの失敗と見分けるため）。
        Effect.tapError((cause) =>
          Effect.logWarning("failed to resolve the Access identity", cause),
        ),
        Effect.mapError(() => new Unauthorized()),
        Effect.flatMap((identity) => {
          const email = identity?.email?.trim().toLowerCase();
          return email !== undefined && email !== "" && email === allowed
            ? Effect.succeed(email)
            : Effect.fail(new Unauthorized());
        }),
      );
