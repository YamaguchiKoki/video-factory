import * as Schema from "effect/Schema";
import { Window } from "../Episode/values/Values.ts";

/** LLM が返す「出来事」単位の候補（spec §4.2 の 1）。 */
export const CandidateDraft = Schema.Struct({
  title: Schema.String,
  subjects: Schema.Array(Schema.String),
  itemIds: Schema.Array(Schema.String),
  /** ニュースとしての重要度（0〜1）。 */
  newsImportance: Schema.Finite,
  /** この出来事をどう語るかの切り口。 */
  angle: Schema.String,
});
export type CandidateDraft = typeof CandidateDraft.Type;

/** 候補生成の構造化出力の形。 */
export const CandidateDrafts = Schema.Struct({ candidates: Schema.Array(CandidateDraft) });

/** スコアの内訳。レビューで選定理由を確かめられるように保存する。 */
export const Score = Schema.Struct({
  news: Schema.Finite,
  signal: Schema.Finite,
  recency: Schema.Finite,
  total: Schema.Finite,
});
export type Score = typeof Score.Type;

export const Topic = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  subjects: Schema.Array(Schema.String),
  itemIds: Schema.Array(Schema.String),
  timeRange: Window,
  angle: Schema.String,
  score: Score,
});
export type Topic = typeof Topic.Type;

/** Select の成果物 `select.topics`。選ばなかった候補も残す。 */
export const SelectedTopics = Schema.Struct({
  topics: Schema.Array(Topic),
  rejected: Schema.Array(Topic),
});
export type SelectedTopics = typeof SelectedTopics.Type;
