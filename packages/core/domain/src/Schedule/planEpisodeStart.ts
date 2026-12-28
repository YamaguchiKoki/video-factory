import { type PackId, type RunId, runIdOf } from "../Episode/Episode.id.ts";
import type { Window } from "../Episode/Values.ts";
import { addDays, formatLocalDate, localDateOf, zonedTimeToUtc } from "./zonedTime.ts";

/** 「いつのセッション終了を基準に、いつ始めるか」。ジャンルに依存しない。 */
export interface SessionSchedule {
  readonly timeZone: string;
  /** セッション終了の現地時刻 `HH:mm`。 */
  readonly time: string;
  /** 対象の ISO 曜日（1=月〜7=日）。 */
  readonly weekdays: ReadonlyArray<number>;
  /** 終了からこの分数が過ぎたら開始する。 */
  readonly startAfterMinutes: number;
  /** 終了からこの分数を過ぎたら、その回は作らない（遅れた古い回を作らないため）。 */
  readonly maxDelayMinutes: number;
}

/** GenrePack はこの形を満たすので、そのまま渡せる。 */
export interface StartRule {
  readonly id: PackId;
  readonly schedule: SessionSchedule;
  readonly window: { readonly lookbackHours: number };
}

export interface PlannedStart {
  readonly runId: RunId;
  readonly tradingDate: string;
  readonly window: Window;
}

const MINUTE = 60_000;

/** `now` 以前で最も新しいセッション終了。7日以内に無ければ null。 */
export const latestSessionClose = (
  now: Date,
  schedule: SessionSchedule,
): { readonly tradingDate: string; readonly closeAt: Date } | null => {
  const today = localDateOf(now, schedule.timeZone);
  for (let back = 0; back <= 7; back++) {
    const date = addDays(today, -back);
    if (!schedule.weekdays.includes(date.weekday)) continue;
    const closeAt = zonedTimeToUtc(date, schedule.time, schedule.timeZone);
    if (closeAt.getTime() <= now.getTime()) {
      return { tradingDate: formatLocalDate(date), closeAt };
    }
  }
  return null;
};

/** 今この瞬間に開始すべき Episode。無ければ null。重複の排除は RequestEpisode の AlreadyRequested に任せる。 */
export const planEpisodeStart = (now: Date, rule: StartRule): PlannedStart | null => {
  const close = latestSessionClose(now, rule.schedule);
  if (close === null) return null;
  const elapsed = now.getTime() - close.closeAt.getTime();
  if (elapsed < rule.schedule.startAfterMinutes * MINUTE) return null;
  if (elapsed > rule.schedule.maxDelayMinutes * MINUTE) return null;
  const from = new Date(close.closeAt.getTime() - rule.window.lookbackHours * 60 * MINUTE);
  return {
    runId: runIdOf(rule.id, close.tradingDate),
    tradingDate: close.tradingDate,
    window: { from: from.toISOString(), to: close.closeAt.toISOString() },
  };
};
