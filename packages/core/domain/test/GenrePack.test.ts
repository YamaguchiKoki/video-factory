import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { GenrePack } from "../src/Pack/GenrePack.ts";

const valid = {
  id: "fx-daily",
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
  subjects: ["USD", "JPY"],
  sources: [
    { kind: "rss", name: "Example", role: "news", options: { urls: ["https://example.com/feed"] } },
  ],
  signals: [],
  visuals: { scenes: ["headline-card"], cues: ["event-marker"] },
  fallbackVisual: "headline-card",
  scoring: { newsWeight: 0.7, signalWeight: 0, recencyWeight: 0.3, maxPerSubject: 2 },
  persona: {
    name: "ナレーター",
    tone: "落ち着いた",
    phasePrompts: { premise: "前提", detail: "詳細", deepDive: "深掘り" },
    glossary: [{ term: "FOMC", reading: "エフオーエムシー" }],
  },
  script: { maxUtteranceChars: 80, maxLintRetries: 2, minVerbatimChars: 20 },
};

describe("GenrePack", () => {
  it("正しいマニフェストを受け入れる", () => {
    expect(Schema.decodeUnknownSync(GenrePack)(valid).id).toBe("fx-daily");
  });

  it("時刻が HH:mm でなければ拒否する", () => {
    expect(() =>
      Schema.decodeUnknownSync(GenrePack)({
        ...valid,
        schedule: { ...valid.schedule, time: "5pm" },
      }),
    ).toThrow();
  });

  it("曜日が 1〜7 の外なら拒否する", () => {
    expect(() =>
      Schema.decodeUnknownSync(GenrePack)({
        ...valid,
        schedule: { ...valid.schedule, weekdays: [0] },
      }),
    ).toThrow();
  });

  it("タイムゾーンが Intl.DateTimeFormat で使えなければ拒否する", () => {
    expect(() =>
      Schema.decodeUnknownSync(GenrePack)({
        ...valid,
        schedule: { ...valid.schedule, timeZone: "America/Nowhere" },
      }),
    ).toThrow();
  });

  it("ソースの role は news か context だけ", () => {
    const pack = { ...valid, sources: [{ ...valid.sources[0], role: "other" }] };
    expect(() => Schema.decodeUnknownSync(GenrePack)(pack)).toThrow();
  });

  it("fallbackVisual は scenes に含まれていなければならない", () => {
    const pack = { ...valid, fallbackVisual: "price-chart" };
    expect(() => Schema.decodeUnknownSync(GenrePack)(pack)).toThrow();
  });
});
