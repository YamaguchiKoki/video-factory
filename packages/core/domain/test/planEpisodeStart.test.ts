import { describe, expect, it } from "@effect/vitest";
import { PackId } from "../src/Episode/Episode.id.ts";
import { planEpisodeStart, type StartRule } from "../src/Schedule/planEpisodeStart.ts";

const rule: StartRule = {
  id: PackId.make("fx-daily"),
  schedule: {
    timeZone: "America/New_York",
    time: "17:00",
    weekdays: [1, 2, 3, 4, 5],
    startAfterMinutes: 30,
    maxDelayMinutes: 180,
  },
  window: { lookbackHours: 24 },
};

const at = (iso: string) => planEpisodeStart(new Date(iso), rule);

describe("planEpisodeStart", () => {
  it("冬時間: クローズ 22:00Z の30分後以降に、その取引日の Episode を開始する", () => {
    expect(at("2026-12-24T22:40:00Z")).toEqual({
      runId: "fx-daily:2026-12-24",
      tradingDate: "2026-12-24",
      window: { from: "2026-12-23T22:00:00.000Z", to: "2026-12-24T22:00:00.000Z" },
    });
  });

  it("startAfter より前は開始しない", () => {
    expect(at("2026-12-24T22:10:00Z")).toBeNull();
  });

  it("夏時間: クローズ 21:00Z を基準にする", () => {
    expect(at("2026-07-15T21:30:00Z")?.window.to).toBe("2026-07-15T21:00:00.000Z");
  });

  it("夏時間開始の翌月曜もクローズ 21:00Z", () => {
    expect(at("2026-03-09T21:30:00Z")?.tradingDate).toBe("2026-03-09");
  });

  it("土曜は直近の金曜クローズから maxDelay を過ぎているので開始しない", () => {
    expect(at("2026-12-26T22:30:00Z")).toBeNull();
  });

  it("月曜のクローズ前は、金曜分を遅れて作らない", () => {
    expect(at("2026-12-28T21:30:00Z")).toBeNull();
  });
});
