import { describe, expect, it } from "@effect/vitest";
import { dedupeItems, inWindow, jaccard, titleTokens } from "../../src/Content/dedupe.ts";
import type { NewsItem } from "../../src/Content/NewsItem.ts";

const item = (id: string, title: string, publishedAt: string): NewsItem => ({
  id,
  source: "s",
  url: `https://example.com/${id}`,
  publishedAt,
  title,
  summary: "",
  language: "en",
});

describe("titleTokens / jaccard", () => {
  it("小文字の語に分け、1文字の語は捨てる", () => {
    expect([...titleTokens("Fed's Powell: rates A to stay")]).toEqual([
      "fed",
      "powell",
      "rates",
      "to",
      "stay",
    ]);
  });

  it("同じ語の集合なら 1、共通が無ければ 0", () => {
    expect(jaccard(titleTokens("usd jumps"), titleTokens("USD jumps"))).toBe(1);
    expect(jaccard(titleTokens("usd jumps"), titleTokens("gold falls"))).toBe(0);
  });

  it("どちらも空の集合なら 0", () => {
    expect(jaccard(new Set(), new Set())).toBe(0);
  });
});

describe("inWindow", () => {
  it("from 以上 to 未満の記事だけ残す", () => {
    const window = { from: "2026-12-28T00:00:00.000Z", to: "2026-12-29T00:00:00.000Z" };
    const items = [
      item("a", "a", "2026-12-27T23:59:59.000Z"),
      item("b", "b", "2026-12-28T00:00:00.000Z"),
      item("c", "c", "2026-12-29T00:00:00.000Z"),
    ];
    expect(inWindow(items, window).map((i) => i.id)).toEqual(["b"]);
  });
});

describe("dedupeItems", () => {
  it("同じ id は先に公開された1件だけ残す", () => {
    const items = [
      item("x", "Later copy", "2026-12-28T02:00:00.000Z"),
      item("x", "First copy", "2026-12-28T01:00:00.000Z"),
    ];
    expect(dedupeItems(items).map((i) => i.title)).toEqual(["First copy"]);
  });

  it("見出しがほぼ同じなら別のソースでも1件にまとめる", () => {
    const items = [
      item("a", "US CPI rises 0.3% in November", "2026-12-28T01:00:00.000Z"),
      item("b", "US CPI rises 0.3% in November", "2026-12-28T01:05:00.000Z"),
      item("c", "Gold slides as dollar firms", "2026-12-28T01:10:00.000Z"),
    ];
    expect(dedupeItems(items).map((i) => i.id)).toEqual(["a", "c"]);
  });

  it("類似度がちょうど 0.8（4語が共通、全体で5語）なら重複として捨てる（閾値は以上で判定）", () => {
    const items = [
      item("a", "alpha beta gamma delta", "2026-12-28T01:00:00.000Z"),
      item("b", "alpha beta gamma delta epsilon", "2026-12-28T01:05:00.000Z"),
    ];
    expect(dedupeItems(items).map((i) => i.id)).toEqual(["a"]);
  });

  it("類似度が 0.75（3語が共通、全体で4語）なら別の記事として残す", () => {
    const items = [
      item("a", "alpha beta gamma", "2026-12-28T01:00:00.000Z"),
      item("b", "alpha beta gamma delta", "2026-12-28T01:05:00.000Z"),
    ];
    expect(dedupeItems(items).map((i) => i.id)).toEqual(["a", "b"]);
  });
});
