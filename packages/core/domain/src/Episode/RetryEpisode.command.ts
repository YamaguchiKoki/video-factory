import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PackId, RunId } from "./Episode.id.ts";
import { EpisodeSettings } from "./EpisodeSettings.ts";
import { Stage } from "./Stage.ts";
import { StageRecord, Window } from "./Values.ts";

export class NotFailed extends Domain.Rejection("NotFailed") {}

export class EpisodeRetried extends Domain.Event("EpisodeRetried", {
  attempt: Schema.Int,
  packId: PackId,
  window: Window,
  settings: EpisodeSettings,
  revision: Schema.Int,
  resumeFrom: Stage,
  /** 再利用するステージ（resumeFrom より前に完了していたもの）。 */
  completed: Schema.Array(StageRecord),
}) {}

export class RetryEpisode extends Domain.Command(
  "RetryEpisode",
  {
    input: { runId: RunId, fromStage: Schema.NullOr(Stage) },
    events: [EpisodeRetried],
    rejects: [NotFailed],
  },
  { description: "失敗した Episode を再開する。fromStage が null なら失敗したステージから。" },
) {}
