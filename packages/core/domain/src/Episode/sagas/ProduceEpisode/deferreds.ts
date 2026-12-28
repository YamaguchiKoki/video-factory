import * as Schema from "effect/Schema";
import { DurableDeferred } from "effect/workflow";
import { JobResult } from "../../values/Values.ts";

// Saga が眠って待つ地点。EpisodeOrchestration Policy が合図を送って起こす。
// 1つの地点は1度しか使えない（同じ名前で待つと、完了済みの値が返るだけになる）ので、
// 繰り返し待つものは番号付きの名前にする。

/** レビューの結果。却下は Saga の中断（interrupt）で伝えるので、ここには含めない。 */
export const ReviewDecision = Schema.Union([
  Schema.TaggedStruct("Approved", {}),
  Schema.TaggedStruct("Revise", { comment: Schema.String }),
]);

/** revision ごとのレビュー結果: `review#1`、`review#2`… */
export const reviewDeferred = (revision: number) =>
  DurableDeferred.make(`review#${revision}`, { success: ReviewDecision });

/** ジョブの試行ごとの結果: `render#1`、`render#2`… */
export const jobDeferred = (job: string, jobAttempt: number) =>
  DurableDeferred.make(`${job}#${jobAttempt}`, { success: JobResult });

/** 公開の承認（公開ゲートが ON のときだけ待つ）。 */
export const PublishApproval = DurableDeferred.make("publish", {
  success: Schema.Literal("approved"),
});
