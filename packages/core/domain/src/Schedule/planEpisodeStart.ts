import { type PackId, type RunId, runIdOf } from "../Episode/aggregate/Episode.id.ts";
import type { Window } from "../Episode/values/Values.ts";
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
const HOUR = 60 * MINUTE;

/** セッション終了 `closeAt` から `lookbackHours` 遡った対象期間。 */
export const windowBefore = (closeAt: Date, lookbackHours: number): Window => ({
  from: new Date(closeAt.getTime() - lookbackHours * HOUR).toISOString(),
  to: closeAt.toISOString(),
});

/**
 * 取引日 `YYYY-MM-DD`（現地の暦日）のセッション終了。形式が誤っている、暦にない、
 * または対象の曜日でなければ null。
 */
export const sessionCloseOn = (tradingDate: string, schedule: SessionSchedule): Date | null => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tradingDate);
  if (match === null) return null;
  const [, year, month, day] = match.map(Number) as [number, number, number, number];
  const date = addDays({ year, month, day }, 0);
  if (formatLocalDate(date) !== tradingDate) return null;
  if (!schedule.weekdays.includes(date.weekday)) return null;
  return zonedTimeToUtc(date, schedule.time, schedule.timeZone);
};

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
  return {
    runId: runIdOf(rule.id, close.tradingDate),
    tradingDate: close.tradingDate,
    window: windowBefore(close.closeAt, rule.window.lookbackHours),
  };
};
