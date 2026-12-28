import * as Schema from "effect/Schema";

/**
 * パックから導いた、1本の Episode の進め方。RequestEpisode で受け取り、
 * 以後のイベントにも必要な値を載せる（Policy は集約の状態を読めないため）。
 */
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

export const EpisodeSettings = Schema.Struct({
  review: Schema.Struct({
    gate: Schema.Boolean,
    timeoutMinutes: PositiveInt,
    onTimeout: Schema.Literals(["reject", "approve"]),
    /** 差し戻しの最大回数。revision は 1 から始まり、最大で maxRevisions + 1 まで進む。 */
    maxRevisions: NonNegativeInt,
  }),
  publishGate: Schema.Boolean,
  render: Schema.Struct({ deadlineMinutes: PositiveInt, maxAttempts: PositiveInt }),
});
export type EpisodeSettings = typeof EpisodeSettings.Type;
