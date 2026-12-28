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

/** ジャンルパック（コアが使う項目）。プラグイン部分はサブプロジェクト2以降で追加する。 */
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
});
export type GenrePack = typeof GenrePack.Type;
