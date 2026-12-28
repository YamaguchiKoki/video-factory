import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PackId, RunId } from "../Episode/aggregate/Episode.id.ts";
import { ArtifactMap, Window } from "../Episode/values/Values.ts";
import { StageFailure } from "./StageFailure.rejection.ts";

export const StageArgs = { runId: RunId, packId: PackId, window: Window, inputs: ArtifactMap };
export const StageResult = { artifacts: ArtifactMap };

export class Newsroom extends Domain.ExternalSystem(
  "Newsroom",
  {
    collect: { args: StageArgs, success: StageResult, error: StageFailure },
    select: { args: StageArgs, success: StageResult, error: StageFailure },
    write: {
      args: { ...StageArgs, revision: Schema.Int, feedback: Schema.NullOr(Schema.String) },
      success: StageResult,
      error: StageFailure,
    },
  },
  { description: "ニュースの収集、トピックの選定、台本の執筆。" },
) {}
