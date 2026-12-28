import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";

export class EpisodePublished extends Domain.Event("EpisodePublished", {
  attempt: Schema.Int,
  videoIds: Schema.Array(Schema.String),
}) {}

export class RecordPublished extends Domain.Command(
  "RecordPublished",
  {
    input: { runId: RunId, attempt: Schema.Int, videoIds: Schema.Array(Schema.String) },
    events: [EpisodePublished],
  },
  {
    description: "Saga が公開済みの videoId を記録する。公開済みなら何もしない（二重公開の防止）。",
  },
) {}
