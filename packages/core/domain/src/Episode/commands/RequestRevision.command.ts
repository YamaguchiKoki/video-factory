import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";
import { NotAwaitingReview } from "../rejections/NotAwaitingReview.rejection.ts";
import { StaleRevision } from "../rejections/StaleRevision.rejection.ts";

export class RevisionLimitReached extends Domain.Rejection("RevisionLimitReached", {
  maxRevisions: Schema.Int,
}) {}

export class RevisionRequested extends Domain.Event("RevisionRequested", {
  attempt: Schema.Int,
  revision: Schema.Int,
  comment: Schema.String,
  by: Schema.String,
}) {}

export class RequestRevision extends Domain.Command(
  "RequestRevision",
  {
    input: { runId: RunId, revision: Schema.Int, comment: Schema.String, by: Schema.String },
    events: [RevisionRequested],
    rejects: [NotAwaitingReview, StaleRevision, RevisionLimitReached],
  },
  { description: "運用者がコメント付きで台本を差し戻す。同じ Saga の中で Script だけをやり直す。" },
) {}
