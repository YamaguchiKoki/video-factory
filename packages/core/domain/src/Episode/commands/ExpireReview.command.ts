import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";
import { EpisodeRejected, ScriptApproved } from "../events/SharedEvents.ts";

export class ExpireReview extends Domain.Command(
  "ExpireReview",
  {
    input: { runId: RunId, attempt: Schema.Int, revision: Schema.Int },
    events: [EpisodeRejected, ScriptApproved],
  },
  {
    description:
      "レビューの期限。まだその試行のその revision を待っていれば onTimeout に従う。予約して使うので拒否しない。",
  },
) {}
