import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { Episode } from "../aggregate/Episode.aggregate.ts";
import { ExpireReview } from "../commands/ExpireReview.command.ts";
import { ScriptSubmittedForReview } from "../commands/SubmitForReview.command.ts";

/** レビューに出したら、その revision の期限を予約する。承認と期限の競合は Episode が決める。 */
export class ReviewDeadline extends Domain.Policy("ReviewDeadline", {
  from: Episode,
  on: [ScriptSubmittedForReview],
}) {}

export const ReviewDeadlineLive = ReviewDeadline.toLayer(
  Effect.gen(function* () {
    const episodes = yield* Episode;
    return Effect.fn(function* ({ source, event }) {
      yield* episodes.schedule(
        new ExpireReview({ runId: source.id, attempt: event.attempt, revision: event.revision }),
        {
          after: Duration.minutes(event.timeoutMinutes),
        },
      );
    });
  }),
);
