import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";

export class NotAwaitingPublish extends Domain.Rejection("NotAwaitingPublish") {}

export class PublishApproved extends Domain.Event("PublishApproved", {
  attempt: Schema.Int,
  by: Schema.String,
}) {}

export class ApprovePublish extends Domain.Command(
  "ApprovePublish",
  {
    input: { runId: RunId, by: Schema.String },
    events: [PublishApproved],
    rejects: [NotAwaitingPublish],
  },
  { description: "運用者が公開を承認する。" },
) {}
