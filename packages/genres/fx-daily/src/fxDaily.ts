import { PackId } from "@vf/domain/Episode/aggregate/Episode.id";
import type { GenrePack } from "@vf/domain/Pack/GenrePack";

/** FX の朝の日次。NY クローズの30分後に、直近24時間を対象に開始する。 */
export const fxDaily: GenrePack = {
  id: PackId.make("fx-daily"),
  locale: "ja-JP",
  schedule: {
    timeZone: "America/New_York",
    time: "17:00",
    weekdays: [1, 2, 3, 4, 5],
    startAfterMinutes: 30,
    maxDelayMinutes: 180,
  },
  window: { lookbackHours: 24 },
  topicCount: 3,
  settings: {
    review: { gate: true, timeoutMinutes: 120, onTimeout: "reject", maxRevisions: 3 },
    publishGate: false,
    render: { deadlineMinutes: 60, maxAttempts: 2 },
  },
};
