import { describe, expect, it } from "@effect/vitest";
import { fxDaily } from "@vf/genre-fx-daily/fxDaily";
import { planRequest } from "../../src/start/cron.ts";
import { manualRequest } from "../../src/start/manualStart.ts";

const AFTER_CLOSE = new Date("2026-12-24T22:30:00Z");
const REVIEWED = { autoPublish: false };

describe("manualRequest", () => {
  it("取引日を省略すると直近のクローズを使い、cron と同じ入力を trigger=manual で作る", () => {
    const cron = planRequest(AFTER_CLOSE, fxDaily, REVIEWED);
    expect(manualRequest(AFTER_CLOSE, { packId: "fx-daily" }, REVIEWED)).toEqual({
      _tag: "Request",
      input: { ...cron, trigger: "manual" },
    });
  });

  it("cron の開始時刻の外でも、直近のクローズで起動できる", () => {
    // 土曜: cron は金曜分を作らない（maxDelay 超過）が、手動なら作れる。
    expect(
      manualRequest(new Date("2026-12-26T12:00:00Z"), { packId: "fx-daily" }, REVIEWED),
    ).toMatchObject({
      _tag: "Request",
      input: {
        runId: "fx-daily:2026-12-25",
        window: { from: "2026-12-24T22:00:00.000Z", to: "2026-12-25T22:00:00.000Z" },
      },
    });
  });

  it("取引日を指定すると、その日のクローズを基準にする", () => {
    expect(
      manualRequest(AFTER_CLOSE, { packId: "fx-daily", tradingDate: "2026-12-22" }, REVIEWED),
    ).toMatchObject({
      _tag: "Request",
      input: {
        runId: "fx-daily:2026-12-22",
        window: { from: "2026-12-21T22:00:00.000Z", to: "2026-12-22T22:00:00.000Z" },
      },
    });
  });

  it("設定はクライアントの値ではなく、パックの値を使う", () => {
    const body = {
      packId: "fx-daily",
      settings: { review: { gate: false } },
    } as unknown as { packId: string };
    const result = manualRequest(AFTER_CLOSE, body, REVIEWED);
    expect(result._tag === "Request" && result.input.settings).toEqual(fxDaily.settings);
  });

  it("未知のパックは UnknownPack", () => {
    expect(manualRequest(AFTER_CLOSE, { packId: "nope" }, REVIEWED)).toEqual({
      _tag: "UnknownPack",
      packId: "nope",
    });
  });

  it("形式の誤った取引日や、対象外の曜日は InvalidTradingDate", () => {
    for (const tradingDate of ["2026/12/22", "2026-02-30", "2026-12-26"]) {
      expect(manualRequest(AFTER_CLOSE, { packId: "fx-daily", tradingDate }, REVIEWED)).toEqual({
        _tag: "InvalidTradingDate",
        reason: "not a session day",
      });
    }
  });

  it("まだクローズしていない取引日は InvalidTradingDate", () => {
    expect(
      manualRequest(
        new Date("2026-12-24T21:59:00Z"),
        {
          packId: "fx-daily",
          tradingDate: "2026-12-24",
        },
        REVIEWED,
      ),
    ).toEqual({ _tag: "InvalidTradingDate", reason: "session has not closed yet" });
  });

  it("7日より前の取引日は InvalidTradingDate", () => {
    expect(
      manualRequest(AFTER_CLOSE, { packId: "fx-daily", tradingDate: "2026-12-16" }, REVIEWED),
    ).toEqual({
      _tag: "InvalidTradingDate",
      reason: "session is too old",
    });
    expect(
      manualRequest(AFTER_CLOSE, { packId: "fx-daily", tradingDate: "2026-12-18" }, REVIEWED),
    ).toMatchObject({ _tag: "Request", input: { runId: "fx-daily:2026-12-18" } });
  });

  it("自動投稿が on なら、ゲートを外した設定を使う（外すかどうかは Worker の環境変数だけで決まる）", () => {
    const result = manualRequest(AFTER_CLOSE, { packId: "fx-daily" }, { autoPublish: true });
    expect(result._tag === "Request" && result.input.settings).toEqual({
      ...fxDaily.settings,
      review: { ...fxDaily.settings.review, gate: false },
      publishGate: false,
    });
  });
});
