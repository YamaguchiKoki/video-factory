import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";
import { Stage } from "../values/Stage.ts";
import { ArtifactMap } from "../values/Values.ts";

export class StageCompleted extends Domain.Event("StageCompleted", {
  attempt: Schema.Int,
  stage: Stage,
  artifacts: ArtifactMap,
}) {}

export class RecordStageCompleted extends Domain.Command(
  "RecordStageCompleted",
  {
    input: { runId: RunId, attempt: Schema.Int, stage: Stage, artifacts: ArtifactMap },
    events: [StageCompleted],
  },
  { description: "Saga がステージの完了と成果物を記録する。状態が合わなければ何もしない。" },
) {}
