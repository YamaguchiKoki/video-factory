import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", {}) {}

/** Access が認証した相手のうち、操作者の特定に使う欄。 */
export interface AccessIdentity {
  readonly email?: string;
  /** サービストークンで認証したときのクライアント ID。 */
  readonly service_token_id?: string;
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
 * Access が通したリクエストの操作者を返す。人はメールアドレス、サービストークンは
 * クライアント ID。Access を通っていない、または相手を特定できなければ Unauthorized。
 *
 * Worker 全体は Access の背後にあるが、Access の設定漏れに備えて Worker でも確かめる。
 */
export const operatorOf = <E, R>(
  access: AccessAdmission<E, R> | undefined,
): Effect.Effect<string, Unauthorized, R> =>
  access === undefined
    ? Effect.fail(new Unauthorized())
    : access.getIdentity().pipe(
        Effect.mapError(() => new Unauthorized()),
        Effect.flatMap((identity) =>
          identity?.email !== undefined && identity.email !== ""
            ? Effect.succeed(identity.email)
            : identity?.service_token_id !== undefined && identity.service_token_id !== ""
              ? Effect.succeed(identity.service_token_id)
              : Effect.fail(new Unauthorized()),
        ),
      );
