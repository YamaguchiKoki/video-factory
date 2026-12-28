import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";
import { Stage } from "../values/Stage.ts";

export class EpisodeFailed extends Domain.Event("EpisodeFailed", {
  attempt: Schema.Int,
  stage: Stage,
  reason: Schema.String,
}) {}

export class MarkFailed extends Domain.Command(
  "MarkFailed",
  {
    input: { runId: RunId, attempt: Schema.Int, stage: Stage, reason: Schema.String },
    events: [EpisodeFailed],
  },
  { description: "Saga が失敗を記録する。終端状態や別の試行なら何もしない。" },
) {}
