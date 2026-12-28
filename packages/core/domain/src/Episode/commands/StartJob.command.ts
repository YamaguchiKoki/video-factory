import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";

export class JobStarted extends Domain.Event("JobStarted", {
  attempt: Schema.Int,
  job: Schema.String,
  jobAttempt: Schema.Int,
  deadlineMinutes: Schema.Int,
}) {}

export class StartJob extends Domain.Command(
  "StartJob",
  {
    input: { runId: RunId, attempt: Schema.Int, job: Schema.String, jobAttempt: Schema.Int },
    events: [JobStarted],
  },
  { description: "Saga が長時間ジョブの起動を記録する。期限は Policy が予約する。" },
) {}
