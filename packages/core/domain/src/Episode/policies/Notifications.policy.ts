import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Notifier } from "../../External/Notifier.ts";
import { Episode } from "../aggregate/Episode.aggregate.ts";
import { EpisodeFailed } from "../commands/MarkFailed.command.ts";
import { EpisodePublished } from "../commands/RecordPublished.command.ts";
import { EpisodeRejected } from "../events/SharedEvents.ts";
import { ScriptSubmittedForReview } from "../commands/SubmitForReview.command.ts";

/** 運用者が知るべき出来事を通知する。 */
export class Notifications extends Domain.Policy("Notifications", {
  from: Episode,
  on: [ScriptSubmittedForReview, EpisodeFailed, EpisodePublished, EpisodeRejected],
}) {}

export const NotificationsLive = Notifications.toLayer(
  Effect.gen(function* () {
    const notifier = yield* Notifier;
    return Effect.fn(function* ({ source, event }) {
      const runId = source.id;
      switch (event._tag) {
        case "ScriptSubmittedForReview":
          return yield* notifier.notify({
            runId,
            kind: "review-requested",
            message: `${runId} の台本 r${event.revision} がレビュー待ちです`,
          });
        case "EpisodeFailed":
          return yield* notifier.notify({
            runId,
            kind: "failed",
            message: `${runId} が ${event.stage} で失敗しました: ${event.reason}`,
          });
        case "EpisodePublished":
          return yield* notifier.notify({
            runId,
            kind: "published",
            message: `${runId} を公開しました: ${event.videoIds.join(", ")}`,
          });
        case "EpisodeRejected":
          return yield* notifier.notify({
            runId,
            kind: "rejected",
            message: `${runId} は却下されました（${event.by}）: ${event.reason}`,
          });
      }
    });
  }),
);
