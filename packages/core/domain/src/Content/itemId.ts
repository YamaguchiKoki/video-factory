import * as Effect from "effect/Effect";

/** 追跡用のクエリパラメータ。記事の同一性に関わらないので除く。 */
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|mc_cid|mc_eid|ref|cmp)$/i;

/**
 * 記事 URL の正規化。スキームとホストを小文字にし、フラグメント、追跡用のクエリ、
 * パスの末尾のスラッシュ（ルート以外）を除き、残りのクエリを名前順に並べる。
 * 前提: `raw` は絶対 URL であること（不正な値は defect。呼び出し側が URL.canParse で弾く）。
 */
export const normalizeUrl = (raw: string): string => {
  const url = new URL(raw.trim());
  const params = [...url.searchParams.entries()]
    .filter(([name]) => !TRACKING.test(name))
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
  const query = params.length === 0 ? "" : `?${new URLSearchParams(params).toString()}`;
  return `${url.protocol.toLowerCase()}//${url.host.toLowerCase()}${path}${query}`;
};

/**
 * 記事 id: 正規化した URL の SHA-256 の先頭16桁（hex）。Web Crypto（Workers・Node 共通）を使う。
 * 前提: `url` は絶対 URL であること（不正な値は defect。呼び出し側が URL.canParse で弾く）。
 */
export const itemIdOf = (url: string): Effect.Effect<string> =>
  Effect.promise(() =>
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalizeUrl(url))),
  ).pipe(
    Effect.map((digest) =>
      [...new Uint8Array(digest)]
        .slice(0, 8)
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join(""),
    ),
  );
