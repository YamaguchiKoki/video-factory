import * as Schema from "effect/Schema";
import { PackId } from "../Episode/aggregate/Episode.id.ts";
import { EpisodeSettings } from "../Episode/values/EpisodeSettings.ts";

const HourMinute = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/));

/**
 * Intl.DateTimeFormat が受け付けるタイムゾーン（例: `America/New_York`）。誤ったゾーンは
 * 計画の途中で RangeError になるので、パックの検証（apps/pipeline の packs のテスト）で止める。
 */
const TimeZone = Schema.String.check(
  Schema.makeFilter((timeZone) => {
    try {
      return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone !== "";
    } catch {
      return `unknown time zone: ${timeZone}`;
    }
  }),
);

const IsoWeekday = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 7 }));

/**
 * ソースの設定。kind でプラグインを選び、options はそのプラグインが自分のスキーマで検証する
 * （domain はプラグインを知らない）。news は Collect の対象、context は Script の背景資料。
 */
export const SourceConfig = Schema.Struct({
  kind: Schema.String,
  name: Schema.String,
  role: Schema.Literals(["news", "context"]),
  options: Schema.Record(Schema.String, Schema.Unknown),
});
export type SourceConfig = typeof SourceConfig.Type;

/** 語り口。phasePrompts はトピックの各フェーズで何を語るかの指示。 */
export const Persona = Schema.Struct({
  name: Schema.String,
  tone: Schema.String,
  phasePrompts: Schema.Struct({
    premise: Schema.String,
    detail: Schema.String,
    deepDive: Schema.String,
  }),
  glossary: Schema.Array(
    Schema.Struct({
      term: Schema.String,
      reading: Schema.optionalKey(Schema.String),
      note: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type Persona = typeof Persona.Type;

/** トピックのスコアリングの重みと、同じ対象に偏らないための上限。 */
export const Scoring = Schema.Struct({
  newsWeight: Schema.Finite,
  signalWeight: Schema.Finite,
  recencyWeight: Schema.Finite,
  maxPerSubject: Schema.Int,
});
export type Scoring = typeof Scoring.Type;

/** 台本の検査（ScriptLint）と再生成の設定。 */
export const ScriptRules = Schema.Struct({
  maxUtteranceChars: Schema.Int,
  maxLintRetries: Schema.Int,
  minVerbatimChars: Schema.Int,
});
export type ScriptRules = typeof ScriptRules.Type;

/** ジャンルパック。プラグイン部分（sources・signals）はデータで持ち、実装は pipeline が kind で選ぶ。 */
export const GenrePack = Schema.Struct({
  id: PackId,
  locale: Schema.String,
  schedule: Schema.Struct({
    timeZone: TimeZone,
    time: HourMinute,
    weekdays: Schema.Array(IsoWeekday),
    startAfterMinutes: Schema.Int,
    maxDelayMinutes: Schema.Int,
  }),
  window: Schema.Struct({ lookbackHours: Schema.Int }),
  topicCount: Schema.Int,
  settings: EpisodeSettings,
  /** トピックの対象として扱う語（FX なら通貨コード）。Select の候補はこの中から対象を選ぶ。 */
  subjects: Schema.Array(Schema.String),
  sources: Schema.Array(SourceConfig),
  /** 値動きなどのシグナル。当面は空（spec §1.1）。 */
  signals: Schema.Array(SourceConfig),
  /** 台本で使ってよいビジュアル種別（Content/visuals.ts の名前）。 */
  visuals: Schema.Struct({
    scenes: Schema.Array(Schema.String),
    cues: Schema.Array(Schema.String),
  }),
  fallbackVisual: Schema.String,
  scoring: Scoring,
  persona: Persona,
  script: ScriptRules,
}).check(
  Schema.makeFilter((pack) =>
    pack.visuals.scenes.includes(pack.fallbackVisual)
      ? true
      : `fallbackVisual ${pack.fallbackVisual} is not in visuals.scenes`,
  ),
);
export type GenrePack = typeof GenrePack.Type;
