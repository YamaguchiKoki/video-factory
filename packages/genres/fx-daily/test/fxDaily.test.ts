import { describe, expect, it } from "@effect/vitest";
import { GenrePack } from "@vf/domain/Pack/GenrePack";
import { planEpisodeStart } from "@vf/domain/Schedule/planEpisodeStart";
import * as Schema from "effect/Schema";
import { fxDaily } from "../src/fxDaily.ts";

describe("fx-daily", () => {
  it("マニフェストがスキーマを満たす", () => {
    expect(Schema.decodeUnknownSync(GenrePack)(fxDaily)).toEqual(fxDaily);
  });

  it("冬時間の平日は JST 07:30 に、直近24時間を対象に開始する", () => {
    expect(planEpisodeStart(new Date("2026-12-24T22:30:00Z"), fxDaily)?.window).toEqual({
      from: "2026-12-23T22:00:00.000Z",
      to: "2026-12-24T22:00:00.000Z",
    });
  });
});
