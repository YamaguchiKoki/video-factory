/** Worker が受けたリクエストの行き先。 */
export type Route =
  | { readonly _tag: "Api" }
  | { readonly _tag: "JobCallback" }
  | { readonly _tag: "MethodNotAllowed"; readonly allow: "POST" }
  | { readonly _tag: "NotFound" };

/**
 * パス部分。絶対 URL はその pathname、`/` で始まる相対の値はクエリとフラグメントの前まで
 * （`//api/x` を `new URL` に渡すと、ホスト名 `api` と解釈されてしまうため）。
 */
const pathOf = (url: string): string =>
  url.startsWith("/") ? (url.split(/[?#]/, 1)[0] ?? url) : new URL(url).pathname;

/**
 * 行き先を決める。パスは正規化しない（大文字や二重スラッシュは運用 API に入れない）。
 * `/api` 以下は、Access が通した、許可した人のリクエストだけを配信する。
 */
export const route = (url: string, method: string): Route => {
  const path = pathOf(url);
  if (path === "/jobs/callback") {
    return method === "POST"
      ? { _tag: "JobCallback" }
      : { _tag: "MethodNotAllowed", allow: "POST" };
  }
  if (path === "/api" || path.startsWith("/api/")) return { _tag: "Api" };
  return { _tag: "NotFound" };
};
