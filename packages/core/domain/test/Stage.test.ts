import { describe, expect, it } from "@effect/vitest";
import { nextStage, STAGES, stagesBefore } from "../src/Episode/values/Stage.ts";
import { runIdOf, sagaKeyOf, PackId } from "../src/Episode/aggregate/Episode.id.ts";

describe("Stage", () => {
  it("全ステージをパイプラインの順に並べる", () => {
    expect(STAGES).toEqual([
      "collect",
      "select",
      "script",
      "voice",
      "resolveVisuals",
      "render",
      "package",
      "publish",
    ]);
  });

  it("stagesBefore は指定ステージより前だけを返す", () => {
    expect(stagesBefore("script")).toEqual(["collect", "select"]);
    expect(stagesBefore("collect")).toEqual([]);
  });

  it("nextStage は次のステージを返し、最後は null", () => {
    expect(nextStage("collect")).toBe("select");
    expect(nextStage("publish")).toBeNull();
  });
});

describe("Episode ids", () => {
  it("runId はパックと取引日、Saga のキーは runId と試行番号から作る", () => {
    const runId = runIdOf(PackId.make("fx-daily"), "2026-12-24");
    expect(runId).toBe("fx-daily:2026-12-24");
    expect(sagaKeyOf(runId, 2)).toBe("fx-daily:2026-12-24#2");
  });
});
