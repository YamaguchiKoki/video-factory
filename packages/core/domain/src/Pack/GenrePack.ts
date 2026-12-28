import * as Schema from "effect/Schema";
import { PackId } from "../Episode/Episode.id.ts";
import { EpisodeSettings } from "../Episode/EpisodeSettings.ts";

const HourMinute = Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/));
const IsoWeekday = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 7 }));

/** ジャンルパック（コアが使う項目）。プラグイン部分はサブプロジェクト2以降で追加する。 */
export const GenrePack = Schema.Struct({
  id: PackId,
  locale: Schema.String,
  schedule: Schema.Struct({
    timeZone: Schema.String,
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
