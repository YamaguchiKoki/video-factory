import type { Window } from "../Episode/values/Values.ts";
import type { Scoring } from "../Pack/GenrePack.ts";
import type { NewsItem } from "./NewsItem.ts";
import type { CandidateDraft, Topic } from "./Topic.ts";

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
/** 小数の誤差でテストや表示が揺れないよう、スコアは小数第4位で丸める。 */
const round = (value: number) => Math.round(value * 10_000) / 10_000;

/**
 * LLM の候補を検査する。入力に無い記事 id と、パックの subjects に無い対象を落とし、
 * 記事か対象が残らない候補は捨てる。重要度は 0〜1 に収める。
 */
export const validateDrafts = (
  drafts: ReadonlyArray<CandidateDraft>,
  items: ReadonlyArray<NewsItem>,
  subjects: ReadonlyArray<string>,
): Array<CandidateDraft> => {
  const known = new Set(items.map((item) => item.id));
  const allowed = new Set(subjects);
  return drafts.flatMap((draft) => {
    const itemIds = [...new Set(draft.itemIds.filter((id) => known.has(id)))];
    const kept = [...new Set(draft.subjects.filter((subject) => allowed.has(subject)))];
    return itemIds.length === 0 || kept.length === 0
      ? []
      : [{ ...draft, itemIds, subjects: kept, newsImportance: clamp01(draft.newsImportance) }];
  });
};

/**
 * 点数を付ける（spec §4.2 の 2）。recency は候補の最新記事の時刻を対象期間の中で 0〜1 に写した値、
 * signal は当面0（spec §1.1）。total の降順（同点は新しい順、次に見出し順）に並べ、topic-1 から id を振る。
 */
export const scoreCandidates = (
  drafts: ReadonlyArray<CandidateDraft>,
  items: ReadonlyArray<NewsItem>,
  window: Window,
  scoring: Scoring,
): Array<Topic> => {
  const at = new Map(items.map((item) => [item.id, Date.parse(item.publishedAt)]));
  const from = Date.parse(window.from);
  const span = Math.max(1, Date.parse(window.to) - from);
  const scored = drafts.map((draft) => {
    const times = draft.itemIds.map((id) => at.get(id) ?? from).toSorted((a, b) => a - b);
    const first = times[0] ?? from;
    const last = times[times.length - 1] ?? from;
    const recency = round(clamp01((last - from) / span));
    const news = round(draft.newsImportance);
    const signal = 0;
    const total = round(
      scoring.newsWeight * news + scoring.signalWeight * signal + scoring.recencyWeight * recency,
    );
    return {
      draft,
      last,
      timeRange: { from: new Date(first).toISOString(), to: new Date(last).toISOString() },
      score: { news, signal, recency, total },
    };
  });
  const ordered = scored.toSorted(
    (a, b) =>
      b.score.total - a.score.total ||
      b.last - a.last ||
      (a.draft.title < b.draft.title ? -1 : a.draft.title > b.draft.title ? 1 : 0),
  );
  return ordered.map(({ draft, timeRange, score }, index) => ({
    id: `topic-${index + 1}`,
    title: draft.title,
    subjects: draft.subjects,
    itemIds: draft.itemIds,
    timeRange,
    angle: draft.angle,
    score,
  }));
};

/**
 * 選定（spec §4.2 の 3）。並び順のまま見て、どの subject もすでに maxPerSubject 件選ばれていなければ選ぶ。
 * それで count 件に満たなければ、外した候補から点数順に補う（多様性は好みであって、選べない理由にしない）。
 * 選んだトピックは点数順に並べる。候補自体が足りなければ選べた分を返す（足りるかは呼び出し側が判断する）。
 */
export const selectTopics = (
  scored: ReadonlyArray<Topic>,
  count: number,
  maxPerSubject: number,
): { topics: Array<Topic>; rejected: Array<Topic> } => {
  const used = new Map<string, number>();
  const picked = new Set<Topic>();
  for (const topic of scored) {
    if (picked.size >= count) break;
    if (!topic.subjects.every((subject) => (used.get(subject) ?? 0) < maxPerSubject)) continue;
    picked.add(topic);
    for (const subject of topic.subjects) used.set(subject, (used.get(subject) ?? 0) + 1);
  }
  for (const topic of scored) {
    if (picked.size >= count) break;
    picked.add(topic);
  }
  return {
    topics: scored.filter((topic) => picked.has(topic)),
    rejected: scored.filter((topic) => !picked.has(topic)),
  };
};
