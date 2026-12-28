import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "./Episode.id.ts";
import { NotAwaitingReview } from "./NotAwaitingReview.rejection.ts";
import { ScriptApproved } from "./SharedEvents.ts";
import { StaleRevision } from "./StaleRevision.rejection.ts";

export class ApproveScript extends Domain.Command(
  "ApproveScript",
  {
    input: { runId: RunId, revision: Schema.Int, by: Schema.String },
    events: [ScriptApproved],
    rejects: [NotAwaitingReview, StaleRevision],
  },
  { description: "運用者が現在の revision の台本を承認する。" },
) {}
