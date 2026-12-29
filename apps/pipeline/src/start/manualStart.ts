import { runIdOf } from "@vf/domain/Episode/aggregate/Episode.id";
import {
  latestSessionClose,
  sessionCloseOn,
  windowBefore,
} from "@vf/domain/Schedule/planEpisodeStart";
import { type StartOptions, settingsFor } from "./autoPublish.ts";
import type { RequestInput } from "./cron.ts";
import { findPack } from "../pipeline/packs.ts";

/** 手動起動の依頼。設定（レビューのゲートなど）は受け取らず、パックの値（と Worker の環境）から導く。 */
export interface ManualStart {
  readonly packId: string;
  /** 対象の取引日 `YYYY-MM-DD`（パックのタイムゾーンの暦日）。省略時は直近のクローズ。 */
  readonly tradingDate?: string | undefined;
}

export type ManualStartResult =
  | { readonly _tag: "Request"; readonly input: RequestInput }
  | { readonly _tag: "UnknownPack"; readonly packId: string }
  | {
      readonly _tag: "InvalidTradingDate";
      readonly reason:
        | "not a session day"
        | "session has not closed yet"
        | "session is too old"
        | "no recent session";
    };

/** 手動で起動できる、いちばん古いセッション終了（いまからの日数）。 */
export const MAX_AGE_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

/**
 * 手動起動の RequestEpisode 入力を作る。window はパックのスケジュールから導き、
 * settings はパックの値を使う（クライアントがゲートを外せないようにするため）。ゲートを外せるのは
 * Worker の環境（`options`、init で読んだ AUTO_PUBLISH）だけ。
 */
export const manualRequest = (
  now: Date,
  start: ManualStart,
  options: StartOptions,
): ManualStartResult => {
  const pack = findPack(start.packId);
  if (pack === undefined) return { _tag: "UnknownPack", packId: start.packId };

  let tradingDate: string;
  let closeAt: Date;
  if (start.tradingDate === undefined) {
    const latest = latestSessionClose(now, pack.schedule);
    if (latest === null) return { _tag: "InvalidTradingDate", reason: "no recent session" };
    ({ tradingDate, closeAt } = latest);
  } else {
    const close = sessionCloseOn(start.tradingDate, pack.schedule);
    if (close === null) return { _tag: "InvalidTradingDate", reason: "not a session day" };
    if (close.getTime() > now.getTime()) {
      return { _tag: "InvalidTradingDate", reason: "session has not closed yet" };
    }
    if (now.getTime() - close.getTime() > MAX_AGE_DAYS * DAY) {
      return { _tag: "InvalidTradingDate", reason: "session is too old" };
    }
    tradingDate = start.tradingDate;
    closeAt = close;
  }

  return {
    _tag: "Request",
    input: {
      runId: runIdOf(pack.id, tradingDate),
      packId: pack.id,
      window: windowBefore(closeAt, pack.window.lookbackHours),
      settings: settingsFor(pack, options),
      trigger: "manual",
    },
  };
};
