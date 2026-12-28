import { describe, expect, it } from "@effect/vitest";
import { localDateOf, zonedTimeToUtc } from "../src/Schedule/zonedTime.ts";

const NY = "America/New_York";

describe("zonedTimeToUtc", () => {
  it("冬時間の NY 17:00 は UTC 22:00", () => {
    expect(zonedTimeToUtc({ year: 2026, month: 12, day: 24 }, "17:00", NY).toISOString()).toBe(
      "2026-12-24T22:00:00.000Z",
    );
  });

  it("夏時間の NY 17:00 は UTC 21:00", () => {
    expect(zonedTimeToUtc({ year: 2026, month: 7, day: 15 }, "17:00", NY).toISOString()).toBe(
      "2026-07-15T21:00:00.000Z",
    );
  });

  it("夏時間開始の翌日（2026-03-09）は UTC 21:00", () => {
    expect(zonedTimeToUtc({ year: 2026, month: 3, day: 9 }, "17:00", NY).toISOString()).toBe(
      "2026-03-09T21:00:00.000Z",
    );
  });
});

describe("localDateOf", () => {
  it("UTC の時刻をそのタイムゾーンの暦日と ISO 曜日（1=月〜7=日）にする", () => {
    // UTC 02:00 は NY では前日 21:00（冬時間）
    expect(localDateOf(new Date("2026-12-25T02:00:00Z"), NY)).toEqual({
      year: 2026,
      month: 12,
      day: 24,
      weekday: 4,
    });
  });
});
