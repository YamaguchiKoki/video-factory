import { describe, expect, it } from "@effect/vitest";
import { PackId } from "../src/Episode/aggregate/Episode.id.ts";
import {
  planEpisodeStart,
  sessionCloseOn,
  type StartRule,
  windowBefore,
} from "../src/Schedule/planEpisodeStart.ts";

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

describe("sessionCloseOn", () => {
  it("取引日のクローズ時刻を返す（冬時間）", () => {
    expect(sessionCloseOn("2026-12-24", rule.schedule)?.toISOString()).toBe(
      "2026-12-24T22:00:00.000Z",
    );
  });

  it("夏時間も現地時刻で計算する", () => {
    expect(sessionCloseOn("2026-07-15", rule.schedule)?.toISOString()).toBe(
      "2026-07-15T21:00:00.000Z",
    );
  });

  it("対象の曜日でなければ null", () => {
    expect(sessionCloseOn("2026-12-26", rule.schedule)).toBeNull();
  });

  it("暦にない日付や形式の誤りは null", () => {
    expect(sessionCloseOn("2026-02-30", rule.schedule)).toBeNull();
    expect(sessionCloseOn("2026-2-3", rule.schedule)).toBeNull();
    expect(sessionCloseOn("2026-12-24T00:00", rule.schedule)).toBeNull();
  });
});

describe("windowBefore", () => {
  it("クローズから lookbackHours 遡った期間", () => {
    expect(windowBefore(new Date("2026-12-24T22:00:00Z"), 24)).toEqual({
      from: "2026-12-23T22:00:00.000Z",
      to: "2026-12-24T22:00:00.000Z",
    });
  });
});
