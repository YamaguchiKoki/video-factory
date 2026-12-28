import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "./Episode.id.ts";
import { EpisodeRejected } from "./SharedEvents.ts";

export class NotRequested extends Domain.Rejection("NotRequested") {}

/** 公開済み・却下済みの Episode は変更できない。 */
export class AlreadyTerminal extends Domain.Rejection("AlreadyTerminal") {}

export class RejectEpisode extends Domain.Command(
  "RejectEpisode",
  {
    input: { runId: RunId, reason: Schema.String, by: Schema.String },
    events: [EpisodeRejected],
    rejects: [NotRequested, AlreadyTerminal],
  },
  { description: "運用者が Episode を却下する。進行中の Saga は中断される。" },
) {}
