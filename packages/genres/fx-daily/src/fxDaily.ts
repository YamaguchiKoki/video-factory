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
  subjects: ["USD", "EUR", "JPY", "GBP", "AUD", "CAD", "CHF", "NZD"],
  sources: [
    {
      kind: "rss",
      name: "investingLive",
      role: "news",
      options: {
        urls: [
          "https://investinglive.com/feed/news/",
          "https://investinglive.com/feed/centralbank/",
        ],
        language: "en",
      },
    },
    {
      kind: "rss",
      name: "ZeroHedge",
      role: "news",
      options: { urls: ["https://www.zerohedge.com/fullrss2.xml"], language: "en" },
    },
    {
      kind: "html-pdf-index",
      name: "FX Wave",
      role: "context",
      options: {
        url: "https://www.matsui.co.jp/fx/market/fx_wave/",
        linkPattern: "/assets/fx/v2/pdf/([a-z]{3})_\\d+\\.pdf$",
      },
    },
  ],
  signals: [],
  visuals: { scenes: ["price-chart", "headline-card", "key-number"], cues: ["event-marker"] },
  fallbackVisual: "headline-card",
  scoring: { newsWeight: 0.7, signalWeight: 0, recencyWeight: 0.3, maxPerSubject: 2 },
  persona: {
    name: "FX デイリーのナレーター",
    tone: "落ち着いた丁寧語。煽らず、断定を避け、根拠と出典を添える。投資の助言はしない。",
    phasePrompts: {
      premise:
        "この出来事を理解するために視聴者が知っておくべき背景と、それまでの相場の流れを説明する。",
      detail: "何が起きたかを、時刻・発言・数値を交えて正確に説明する。",
      deepDive: "為替への影響の経路、市場の見方の分かれ方、次に注目すべき材料を掘り下げる。",
    },
    glossary: [
      { term: "FOMC", reading: "エフオーエムシー", note: "米連邦公開市場委員会" },
      { term: "ECB", reading: "イーシービー", note: "欧州中央銀行" },
      { term: "BOJ", reading: "ニチギン", note: "日本銀行。台本では「日銀」と書く" },
      { term: "CPI", reading: "シーピーアイ", note: "消費者物価指数" },
      { term: "pips", reading: "ピップス" },
    ],
  },
  script: { maxUtteranceChars: 80, maxLintRetries: 2, minVerbatimChars: 20 },
};
