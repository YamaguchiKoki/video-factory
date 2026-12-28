import * as Schema from "effect/Schema";
import { PackId } from "./Episode.id.ts";
import { EpisodeSettings } from "../values/EpisodeSettings.ts";
import { Stage } from "../values/Stage.ts";
import { ArtifactMap, StageRecord, Window } from "../values/Values.ts";

export const RunningJob = Schema.Struct({ job: Schema.String, jobAttempt: Schema.Int });

const Progress = {
  packId: PackId,
  window: Window,
  settings: EpisodeSettings,
  attempt: Schema.Int,
  revision: Schema.Int,
  completed: Schema.Array(StageRecord),
  job: Schema.NullOr(RunningJob),
  /** 承認済みの revision。承認後に SubmitForReview が再実行されてもレビューに戻らない。 */
  approvedRevision: Schema.NullOr(Schema.Int),
  /** 公開が承認済みか。承認後に SubmitForPublish が再実行されても承認待ちに戻らない。 */
  publishApproved: Schema.Boolean,
  /** 最後に起動したジョブの jobAttempt（0 は未起動）。StartJob の再実行を無視するため。 */
  lastJobAttempt: Schema.Int,
};

export const EpisodeState = Schema.Union([
  Schema.TaggedStruct("New", {}),
  Schema.TaggedStruct("InProgress", { ...Progress, stage: Stage }),
  Schema.TaggedStruct("AwaitingReview", { ...Progress, candidate: ArtifactMap }),
  Schema.TaggedStruct("AwaitingPublish", Progress),
  Schema.TaggedStruct("Published", { attempt: Schema.Int, videoIds: Schema.Array(Schema.String) }),
  Schema.TaggedStruct("Rejected", {
    attempt: Schema.Int,
    reason: Schema.String,
    by: Schema.String,
  }),
  Schema.TaggedStruct("Failed", { ...Progress, stage: Stage, reason: Schema.String }),
]);
export type EpisodeState = typeof EpisodeState.Type;

export type Active = Extract<
  EpisodeState,
  { _tag: "InProgress" | "AwaitingReview" | "AwaitingPublish" }
>;
export type Failed = Extract<EpisodeState, { _tag: "Failed" }>;

export const isActive = (state: EpisodeState): state is Active =>
  state._tag === "InProgress" ||
  state._tag === "AwaitingReview" ||
  state._tag === "AwaitingPublish";

/** 状態の種類をまたいで引き継ぐ進捗。 */
export const progressOf = (state: Active | Failed) => ({
  packId: state.packId,
  window: state.window,
  settings: state.settings,
  attempt: state.attempt,
  revision: state.revision,
  completed: state.completed,
  job: state.job,
  approvedRevision: state.approvedRevision,
  publishApproved: state.publishApproved,
  lastJobAttempt: state.lastJobAttempt,
});
