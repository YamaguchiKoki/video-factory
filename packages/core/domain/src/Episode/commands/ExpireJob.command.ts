import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";
import { JobFinished } from "../events/SharedEvents.ts";

export class ExpireJob extends Domain.Command(
  "ExpireJob",
  {
    input: { runId: RunId, attempt: Schema.Int, job: Schema.String, jobAttempt: Schema.Int },
    events: [JobFinished],
  },
  {
    description:
      "ジョブの期限。まだ実行中なら一時的失敗として終わらせる。予約して使うので拒否しない。",
  },
) {}
