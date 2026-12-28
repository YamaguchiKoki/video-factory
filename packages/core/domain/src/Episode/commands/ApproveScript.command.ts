import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";
import { NotAwaitingReview } from "../rejections/NotAwaitingReview.rejection.ts";
import { ScriptApproved } from "../events/SharedEvents.ts";
import { StaleRevision } from "../rejections/StaleRevision.rejection.ts";

export class ApproveScript extends Domain.Command(
  "ApproveScript",
  {
    input: { runId: RunId, revision: Schema.Int, by: Schema.String },
    events: [ScriptApproved],
    rejects: [NotAwaitingReview, StaleRevision],
  },
  { description: "運用者が現在の revision の台本を承認する。" },
) {}
