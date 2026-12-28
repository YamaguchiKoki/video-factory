import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { Episode } from "../aggregate/Episode.aggregate.ts";
import { ExpireJob } from "../commands/ExpireJob.command.ts";
import { JobStarted } from "../commands/StartJob.command.ts";

/** ジョブを起動したら期限を予約する。コールバックと期限の競合は Episode が決める。 */
export class JobDeadline extends Domain.Policy("JobDeadline", {
  from: Episode,
  on: [JobStarted],
}) {}

export const JobDeadlineLive = JobDeadline.toLayer(
  Effect.gen(function* () {
    const episodes = yield* Episode;
    return Effect.fn(function* ({ source, event }) {
      yield* episodes.schedule(
        new ExpireJob({
          runId: source.id,
          attempt: event.attempt,
          job: event.job,
          jobAttempt: event.jobAttempt,
        }),
        { after: Duration.minutes(event.deadlineMinutes) },
      );
    });
  }),
);
