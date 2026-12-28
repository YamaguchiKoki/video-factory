import * as Schema from "effect/Schema";
import { PackId } from "./Episode.id.ts";
import { EpisodeSettings } from "./EpisodeSettings.ts";
import { Stage } from "./Stage.ts";
import { ArtifactMap, StageRecord, Window } from "./Values.ts";

export const RunningJob = Schema.Struct({ job: Schema.String, jobAttempt: Schema.Int });

const Progress = {
  packId: PackId,
  window: Window,
  settings: EpisodeSettings,
  attempt: Schema.Int,
  revision: Schema.Int,
  completed: Schema.Array(StageRecord),
  job: Schema.NullOr(RunningJob),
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
});
