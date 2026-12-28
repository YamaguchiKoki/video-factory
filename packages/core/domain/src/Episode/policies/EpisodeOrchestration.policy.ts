import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { PublishApproved } from "../commands/ApprovePublish.command.ts";
import { Episode } from "../aggregate/Episode.aggregate.ts";
import { sagaKeyOf } from "../aggregate/Episode.id.ts";
import { jobDeferred, PublishApproval, reviewDeferred } from "../sagas/ProduceEpisode/deferreds.ts";
import { ProduceEpisode } from "../sagas/ProduceEpisode/ProduceEpisode.saga.ts";
import { RevisionRequested } from "../commands/RequestRevision.command.ts";
import { EpisodeRequested } from "../commands/RequestEpisode.command.ts";
import { EpisodeRetried } from "../commands/RetryEpisode.command.ts";
import { EpisodeRejected, JobFinished, ScriptApproved } from "../events/SharedEvents.ts";

/** Episode のイベントを Saga に伝える: 起動・再開、レビューとジョブと公開の signal、却下による中断。 */
export class EpisodeOrchestration extends Domain.Policy("EpisodeOrchestration", {
  from: Episode,
  on: [
    EpisodeRequested,
    EpisodeRetried,
    ScriptApproved,
    RevisionRequested,
    EpisodeRejected,
    JobFinished,
    PublishApproved,
  ],
}) {}

export const EpisodeOrchestrationLive = EpisodeOrchestration.toLayer(
  Effect.gen(function* () {
    const runs = yield* ProduceEpisode;
    return Effect.fn(function* ({ source, event }) {
      const runId = source.id;
      switch (event._tag) {
        case "EpisodeRequested":
          yield* runs.start(sagaKeyOf(runId, 1), {
            runId,
            packId: event.packId,
            window: event.window,
            settings: event.settings,
            attempt: 1,
            revision: 1,
            completed: [],
          });
          return;
        case "EpisodeRetried":
          yield* runs.start(sagaKeyOf(runId, event.attempt), {
            runId,
            packId: event.packId,
            window: event.window,
            settings: event.settings,
            attempt: event.attempt,
            revision: event.revision,
            completed: event.completed,
          });
          return;
        case "ScriptApproved":
          return yield* runs
            .get(sagaKeyOf(runId, event.attempt))
            .signal(reviewDeferred(event.revision), { _tag: "Approved" });
        case "RevisionRequested":
          return yield* runs
            .get(sagaKeyOf(runId, event.attempt))
            .signal(reviewDeferred(event.revision), { _tag: "Revise", comment: event.comment });
        case "EpisodeRejected":
          return yield* runs.get(sagaKeyOf(runId, event.attempt)).interrupt;
        case "JobFinished":
          return yield* runs
            .get(sagaKeyOf(runId, event.attempt))
            .signal(jobDeferred(event.job, event.jobAttempt), event.result);
        case "PublishApproved":
          return yield* runs
            .get(sagaKeyOf(runId, event.attempt))
            .signal(PublishApproval, "approved");
      }
    });
  }),
);
