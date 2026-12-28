import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Episode } from "../aggregate/Episode.aggregate.ts";
import { Stage } from "../values/Stage.ts";
import { ArtifactMap } from "../values/Values.ts";

export const EpisodeStatusValue = Schema.Literals([
  "not-started",
  "in-progress",
  "awaiting-review",
  "awaiting-publish",
  "published",
  "rejected",
  "failed",
]);
export type EpisodeStatusValue = typeof EpisodeStatusValue.Type;

/**
 * 運用者が見る Episode の状況。ジョブの起動・終了（JobStarted / JobFinished）と
 * 公開の開始（PublishStarted）は進捗の表示を変えないので扱わない。
 */
export class EpisodeStatus extends Domain.View(
  "EpisodeStatus",
  {
    from: [Episode],
    key: Episode,
    state: Schema.Struct({
      status: EpisodeStatusValue,
      attempt: Schema.Int,
      revision: Schema.Int,
      candidate: Schema.NullOr(ArtifactMap),
      completedStages: Schema.Array(Stage),
      failedStage: Schema.NullOr(Stage),
      reason: Schema.NullOr(Schema.String),
      videoIds: Schema.Array(Schema.String),
    }),
    initial: {
      status: "not-started",
      attempt: 0,
      revision: 0,
      candidate: null,
      completedStages: [],
      failedStage: null,
      reason: null,
      videoIds: [],
    },
    evolve: {
      EpisodeRequested: (v) => ({ ...v, status: "in-progress" as const, attempt: 1, revision: 1 }),
      StageCompleted: (v, e) => ({ ...v, completedStages: [...v.completedStages, e.stage] }),
      ScriptSubmittedForReview: (v, e) => ({
        ...v,
        status: "awaiting-review" as const,
        revision: e.revision,
        candidate: e.candidate,
      }),
      ScriptApproved: (v) => ({ ...v, status: "in-progress" as const, candidate: null }),
      RevisionRequested: (v, e) => ({
        ...v,
        status: "in-progress" as const,
        revision: e.revision + 1,
        candidate: null,
      }),
      PublishApprovalRequested: (v) => ({ ...v, status: "awaiting-publish" as const }),
      PublishApproved: (v) => ({ ...v, status: "in-progress" as const }),
      EpisodePublished: (v, e) => ({
        ...v,
        status: "published" as const,
        completedStages: [...v.completedStages, "publish" as const],
        videoIds: e.videoIds,
      }),
      EpisodeRejected: (v, e) => ({
        ...v,
        status: "rejected" as const,
        candidate: null,
        failedStage: null,
        reason: e.reason,
      }),
      EpisodeFailed: (v, e) => ({
        ...v,
        status: "failed" as const,
        candidate: null,
        failedStage: e.stage,
        reason: e.reason,
      }),
      EpisodeRetried: (v, e) => ({
        ...v,
        status: "in-progress" as const,
        attempt: e.attempt,
        revision: e.revision,
        candidate: null,
        completedStages: e.completed.map((record) => record.stage),
        failedStage: null,
        reason: null,
      }),
    },
  },
  { description: "Episode の進捗、レビュー待ちの候補、失敗理由、公開した videoId。" },
) {}
