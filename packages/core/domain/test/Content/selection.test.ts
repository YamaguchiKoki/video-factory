import { describe, expect, it } from "@effect/vitest";
import type { NewsItem } from "../../src/Content/NewsItem.ts";
import { scoreCandidates, selectTopics, validateDrafts } from "../../src/Content/selection.ts";
import type { CandidateDraft } from "../../src/Content/Topic.ts";

const window = { from: "2026-12-28T00:00:00.000Z", to: "2026-12-29T00:00:00.000Z" };
const item = (id: string, publishedAt: string): NewsItem => ({
  id,
  source: "s",
  url: `https://example.com/${id}`,
  publishedAt,
  title: id,
  summary: "",
  language: "en",
});
const items = [
  item("early", "2026-12-28T00:00:00.000Z"),
  item("mid", "2026-12-28T12:00:00.000Z"),
  item("late", "2026-12-29T00:00:00.000Z"),
];
const draft = (over: Partial<CandidateDraft>): CandidateDraft => ({
  title: "t",
  subjects: ["USD"],
  itemIds: ["mid"],
  newsImportance: 0.5,
  angle: "a",
  ...over,
});
const scoring = { newsWeight: 0.7, signalWeight: 0, recencyWeight: 0.3, maxPerSubject: 1 };

describe("validateDrafts", () => {
  it("入力に無い記事 id と、対象外の subject を落とす", () => {
    const [result] = validateDrafts(
      [draft({ itemIds: ["mid", "ghost"], subjects: ["USD", "BTC"] })],
      items,
      ["USD", "JPY"],
    );
    expect(result?.itemIds).toEqual(["mid"]);
    expect(result?.subjects).toEqual(["USD"]);
  });

  it("記事も subject も残らない候補は捨てる", () => {
    expect(validateDrafts([draft({ itemIds: ["ghost"] })], items, ["USD"])).toEqual([]);
    expect(validateDrafts([draft({ subjects: ["BTC"] })], items, ["USD"])).toEqual([]);
  });

  it("重要度を 0〜1 に収める", () => {
    const [result] = validateDrafts([draft({ newsImportance: 3 })], items, ["USD"]);
    expect(result?.newsImportance).toBe(1);
  });
});

describe("scoreCandidates", () => {
  it("重要度と鮮度の重み付きの和を total にし、降順に id を振る", () => {
    const topics = scoreCandidates(
      [
        draft({ title: "old", itemIds: ["early"], newsImportance: 0.5 }),
        draft({ title: "new", itemIds: ["late"], newsImportance: 0.5 }),
      ],
      items,
      window,
      scoring,
    );
    expect(topics.map((t) => [t.id, t.title])).toEqual([
      ["topic-1", "new"],
      ["topic-2", "old"],
    ]);
    expect(topics[0]?.score).toEqual({ news: 0.5, signal: 0, recency: 1, total: 0.65 });
    expect(topics[1]?.score.recency).toBe(0);
  });

  it("timeRange は参照記事の最初と最後の時刻", () => {
    const [topic] = scoreCandidates([draft({ itemIds: ["early", "mid"] })], items, window, scoring);
    expect(topic?.timeRange).toEqual({ from: items[0]?.publishedAt, to: items[1]?.publishedAt });
  });
});

describe("selectTopics", () => {
  it("同じ subject は maxPerSubject 件までにして、上位から選ぶ", () => {
    const scored = scoreCandidates(
      [
        draft({ title: "usd-1", subjects: ["USD"], newsImportance: 0.9 }),
        draft({ title: "usd-2", subjects: ["USD"], newsImportance: 0.8 }),
        draft({ title: "jpy", subjects: ["JPY"], newsImportance: 0.1 }),
      ],
      items,
      window,
      scoring,
    );
    const { topics, rejected } = selectTopics(scored, 2, scoring.maxPerSubject);
    expect(topics.map((t) => t.title)).toEqual(["usd-1", "jpy"]);
    expect(rejected.map((t) => t.title)).toEqual(["usd-2"]);
  });

  it("多様性で足りなければ、外した候補から点数順に補う（fx-daily: 3件、同じ subject は2件まで）", () => {
    const scored = scoreCandidates(
      [
        draft({ title: "usd-1", subjects: ["USD"], newsImportance: 0.9 }),
        draft({ title: "usd-2", subjects: ["USD"], newsImportance: 0.8 }),
        draft({ title: "usd-3", subjects: ["USD"], newsImportance: 0.7 }),
        draft({ title: "usd-4", subjects: ["USD"], newsImportance: 0.6 }),
      ],
      items,
      window,
      scoring,
    );
    const { topics, rejected } = selectTopics(scored, 3, 2);
    expect(topics.map((t) => t.title)).toEqual(["usd-1", "usd-2", "usd-3"]);
    expect(rejected.map((t) => t.title)).toEqual(["usd-4"]);
  });

  it("補った候補も点数順に並べる", () => {
    const scored = scoreCandidates(
      [
        draft({ title: "usd-1", subjects: ["USD"], newsImportance: 0.9 }),
        draft({ title: "usd-2", subjects: ["USD"], newsImportance: 0.8 }),
        draft({ title: "jpy", subjects: ["JPY"], newsImportance: 0.1 }),
      ],
      items,
      window,
      scoring,
    );
    const { topics, rejected } = selectTopics(scored, 3, 1);
    expect(topics.map((t) => t.title)).toEqual(["usd-1", "usd-2", "jpy"]);
    expect(rejected).toEqual([]);
  });

  it("候補が足りなければ選べた分だけ返す", () => {
    const scored = scoreCandidates([draft({})], items, window, scoring);
    expect(selectTopics(scored, 3, 2).topics).toHaveLength(1);
  });
});
