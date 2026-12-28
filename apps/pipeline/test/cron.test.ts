import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { plannedRequests, requestEach } from "../src/cron.ts";

describe("plannedRequests", () => {
  it("開始すべきパックについて RequestEpisode の入力を作る", () => {
    expect(plannedRequests(new Date("2026-12-24T22:30:00Z"))).toEqual([
      {
        runId: "fx-daily:2026-12-24",
        packId: "fx-daily",
        window: { from: "2026-12-23T22:00:00.000Z", to: "2026-12-24T22:00:00.000Z" },
        settings: {
          review: { gate: true, timeoutMinutes: 120, onTimeout: "reject", maxRevisions: 3 },
          publishGate: false,
          render: { deadlineMinutes: 60, maxAttempts: 2 },
        },
        trigger: "cron",
      },
    ]);
  });

  it("開始時刻でなければ空", () => {
    expect(plannedRequests(new Date("2026-12-24T20:00:00Z"))).toEqual([]);
  });
});

describe("requestEach", () => {
  it.effect("1つのパックが失敗しても、残りのパックを起動する", () =>
    Effect.gen(function* () {
      const sent: Array<string> = [];
      const inputs = ["a", "b", "c"].map((id) => ({ runId: id }));
      yield* requestEach(inputs, (input) =>
        input.runId === "a"
          ? Effect.fail("boom")
          : input.runId === "b"
            ? Effect.die("defect")
            : Effect.sync(() => void sent.push(input.runId)),
      );
      expect(sent).toEqual(["c"]);
    }),
  );
});
