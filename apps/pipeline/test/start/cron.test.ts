import { describe, expect, it } from "@effect/vitest";
import { PackId } from "@vf/domain/Episode/aggregate/Episode.id";
import type { GenrePack } from "@vf/domain/Pack/GenrePack";
import { fxDaily } from "@vf/genre-fx-daily/fxDaily";
import * as Effect from "effect/Effect";
import { planRequest, type RequestInput, requestPlanned } from "../../src/start/cron.ts";

const AFTER_CLOSE = new Date("2026-12-24T22:30:00Z");
const REVIEWED = { autoPublish: false };

/** id だけ変えた fxDaily。 */
const packWith = (id: string, schedule: Partial<GenrePack["schedule"]> = {}): GenrePack => ({
  ...fxDaily,
  id: PackId.make(id),
  schedule: { ...fxDaily.schedule, ...schedule },
});

describe("planRequest", () => {
  it("開始すべきパックについて RequestEpisode の入力を作る", () => {
    expect(planRequest(AFTER_CLOSE, fxDaily, REVIEWED)).toEqual({
      runId: "fx-daily:2026-12-24",
      packId: "fx-daily",
      window: { from: "2026-12-23T22:00:00.000Z", to: "2026-12-24T22:00:00.000Z" },
      settings: {
        review: { gate: true, timeoutMinutes: 120, onTimeout: "reject", maxRevisions: 3 },
        publishGate: false,
        render: { deadlineMinutes: 60, maxAttempts: 2 },
      },
      trigger: "cron",
    });
  });

  it("開始時刻でなければ null", () => {
    expect(planRequest(new Date("2026-12-24T20:00:00Z"), fxDaily, REVIEWED)).toBeNull();
  });
});

describe("requestPlanned", () => {
  it.effect("1つのパックの送信が失敗しても、残りのパックを起動する", () =>
    Effect.gen(function* () {
      const sent: Array<string> = [];
      const packs = ["a", "b", "c"].map((id) => packWith(id));
      yield* requestPlanned(AFTER_CLOSE, packs, REVIEWED, (input) =>
        input.packId === "a"
          ? Effect.fail("boom")
          : input.packId === "b"
            ? Effect.die("defect")
            : Effect.sync(() => void sent.push(input.runId)),
      );
      expect(sent).toEqual(["c:2026-12-24"]);
    }),
  );

  it.effect("1つのパックの計画が例外を投げても、残りのパックを起動する", () =>
    Effect.gen(function* () {
      const sent: Array<string> = [];
      // スキーマを通らないパック: 計画の途中で Intl が RangeError を投げる。
      const broken = packWith("broken", { timeZone: "America/Nowhere" });
      yield* requestPlanned(AFTER_CLOSE, [broken, packWith("ok")], REVIEWED, (input) =>
        Effect.sync(() => void sent.push(input.runId)),
      );
      expect(sent).toEqual(["ok:2026-12-24"]);
    }),
  );

  it.effect("開始時刻でないパックは送らない", () =>
    Effect.gen(function* () {
      const sent: Array<string> = [];
      yield* requestPlanned(new Date("2026-12-24T20:00:00Z"), [fxDaily], REVIEWED, (input) =>
        Effect.sync(() => void sent.push(input.runId)),
      );
      expect(sent).toEqual([]);
    }),
  );

  it.effect("自動投稿が on なら、レビューと公開承認のゲートを外した設定で起動する", () =>
    Effect.gen(function* () {
      const sent: Array<RequestInput> = [];
      // 公開承認も求めるパック（fxDaily は publishGate: false なので、両方を外すことを確かめる）。
      const gated: GenrePack = { ...fxDaily, settings: { ...fxDaily.settings, publishGate: true } };
      yield* requestPlanned(AFTER_CLOSE, [gated], { autoPublish: true }, (input) =>
        Effect.sync(() => void sent.push(input)),
      );
      expect(sent.map((input) => input.settings)).toEqual([
        {
          ...gated.settings,
          review: { ...gated.settings.review, gate: false },
          publishGate: false,
        },
      ]);
    }),
  );
});
