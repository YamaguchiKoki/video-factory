import { PackId } from "@vf/domain/Episode/aggregate/Episode.id";
import type { GenrePack } from "@vf/domain/Pack/GenrePack";

export const testPack: GenrePack = {
  id: PackId.make("test-pack"),
  locale: "ja-JP",
  schedule: {
    timeZone: "America/New_York",
    time: "17:00",
    weekdays: [1, 2, 3, 4, 5],
    startAfterMinutes: 30,
    maxDelayMinutes: 180,
  },
  window: { lookbackHours: 24 },
  topicCount: 2,
  settings: {
    review: { gate: true, timeoutMinutes: 120, onTimeout: "reject", maxRevisions: 3 },
    publishGate: false,
    render: { deadlineMinutes: 60, maxAttempts: 2 },
  },
  subjects: ["USD", "JPY"],
  sources: [
    { kind: "fake-news", name: "News A", role: "news", options: {} },
    { kind: "fake-news", name: "News B", role: "news", options: {} },
    { kind: "fake-context", name: "Wave", role: "context", options: {} },
  ],
  signals: [],
  visuals: { scenes: ["headline-card", "price-chart"], cues: ["event-marker"] },
  fallbackVisual: "headline-card",
  scoring: { newsWeight: 0.7, signalWeight: 0, recencyWeight: 0.3, maxPerSubject: 1 },
  persona: {
    name: "テストのナレーター",
    tone: "丁寧",
    phasePrompts: { premise: "背景", detail: "詳細", deepDive: "深掘り" },
    glossary: [{ term: "CPI", reading: "シーピーアイ" }],
  },
  script: { maxUtteranceChars: 80, maxLintRetries: 1, minVerbatimChars: 20 },
};
