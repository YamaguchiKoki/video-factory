import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";

export class PublishApprovalRequested extends Domain.Event("PublishApprovalRequested", {
  attempt: Schema.Int,
}) {}

export class SubmitForPublish extends Domain.Command(
  "SubmitForPublish",
  { input: { runId: RunId, attempt: Schema.Int }, events: [PublishApprovalRequested] },
  { description: "Saga が公開の承認を求める（PublishGate が有効なとき）。" },
) {}
