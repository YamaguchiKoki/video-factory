import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { JobResult } from "../values/Values.ts";

/** 台本が承認された（運用者、またはタイムアウト時の自動承認）。 */
export class ScriptApproved extends Domain.Event("ScriptApproved", {
  attempt: Schema.Int,
  revision: Schema.Int,
  by: Schema.String,
}) {}

/** Episode が却下された（運用者、またはレビューのタイムアウト）。 */
export class EpisodeRejected extends Domain.Event("EpisodeRejected", {
  attempt: Schema.Int,
  reason: Schema.String,
  by: Schema.String,
}) {}

/** 長時間ジョブが終わった（コールバック、または期限切れ）。 */
export class JobFinished extends Domain.Event("JobFinished", {
  attempt: Schema.Int,
  job: Schema.String,
  jobAttempt: Schema.Int,
  result: JobResult,
}) {}
