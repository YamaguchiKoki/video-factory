import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";
import { ArtifactMap } from "../values/Values.ts";

export class ScriptSubmittedForReview extends Domain.Event("ScriptSubmittedForReview", {
  attempt: Schema.Int,
  revision: Schema.Int,
  candidate: ArtifactMap,
  timeoutMinutes: Schema.Int,
}) {}

export class SubmitForReview extends Domain.Command(
  "SubmitForReview",
  {
    input: { runId: RunId, attempt: Schema.Int, revision: Schema.Int, candidate: ArtifactMap },
    events: [ScriptSubmittedForReview],
  },
  { description: "Saga が台本の候補をレビューに出す。状態が合わなければ何もしない。" },
) {}
