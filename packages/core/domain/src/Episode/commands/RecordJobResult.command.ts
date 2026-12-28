import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";
import { JobFinished } from "../events/SharedEvents.ts";
import { JobResult } from "../values/Values.ts";

export class RecordJobResult extends Domain.Command(
  "RecordJobResult",
  {
    input: {
      runId: RunId,
      attempt: Schema.Int,
      job: Schema.String,
      jobAttempt: Schema.Int,
      result: JobResult,
    },
    events: [JobFinished],
  },
  {
    description:
      "ジョブのコールバックが結果を記録する。実行中のジョブと一致しない古い結果は無視する。",
  },
) {}
