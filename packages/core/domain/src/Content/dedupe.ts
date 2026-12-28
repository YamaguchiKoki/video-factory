import type { Window } from "../Episode/values/Values.ts";
import type { NewsItem } from "./NewsItem.ts";

/** 見出しの類似度がこれ以上なら同じ記事とみなす。 */
export const DUPLICATE_TITLE_THRESHOLD = 0.8;

/** 対象期間（from 以上 to 未満）に公開された記事だけ残す。 */
export const inWindow = (items: ReadonlyArray<NewsItem>, window: Window): Array<NewsItem> => {
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  return items.filter((item) => {
    const at = Date.parse(item.publishedAt);
    return at >= from && at < to;
  });
};

/** 見出しを小文字の語（文字と数字の並び）の集合にする。1文字の語は捨てる。 */
export const titleTokens = (title: string): Set<string> =>
  new Set(
    (title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((token) => token.length >= 2),
  );

/** Jaccard 係数。どちらも空なら 0。 */
export const jaccard = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  if (a.size === 0 && b.size === 0) return 0;
  let common = 0;
  for (const token of a) if (b.has(token)) common += 1;
  return common / (a.size + b.size - common);
};

/**
 * 重複を除く。公開の早い順に見て、同じ id か、見出しの類似度が閾値以上の記事が
 * すでに残っていれば捨てる。残した記事は公開の早い順に並ぶ。
 */
export const dedupeItems = (
  items: ReadonlyArray<NewsItem>,
  threshold: number = DUPLICATE_TITLE_THRESHOLD,
): Array<NewsItem> => {
  const sorted = [...items].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
  const kept: Array<{ item: NewsItem; tokens: Set<string> }> = [];
  const ids = new Set<string>();
  for (const item of sorted) {
    if (ids.has(item.id)) continue;
    const tokens = titleTokens(item.title);
    if (kept.some((other) => jaccard(other.tokens, tokens) >= threshold)) continue;
    ids.add(item.id);
    kept.push({ item, tokens });
  }
  return kept.map(({ item }) => item);
};
