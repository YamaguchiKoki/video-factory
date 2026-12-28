import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Episode } from "./Episode/Episode.aggregate.ts";
import {
  EpisodeOrchestration,
  EpisodeOrchestrationLive,
} from "./Episode/EpisodeOrchestration.policy.ts";
import { EpisodeStatus } from "./Episode/EpisodeStatus.view.ts";
import { JobDeadline, JobDeadlineLive } from "./Episode/JobDeadline.policy.ts";
import { Notifications, NotificationsLive } from "./Episode/Notifications.policy.ts";
import { ProduceEpisode, ProduceEpisodeLive } from "./Episode/ProduceEpisode.saga.ts";
import { ReviewDeadline, ReviewDeadlineLive } from "./Episode/ReviewDeadline.policy.ts";

export class VideoFactory extends Domain.Model("VideoFactory", {
  aggregates: [Episode],
  views: [EpisodeStatus],
  policies: [EpisodeOrchestration, ReviewDeadline, JobDeadline, Notifications],
  sagas: [ProduceEpisode],
}) {}

/** Saga と Policy の実装。Newsroom / Studio / Channel / Notifier を要求する。 */
export const VideoFactoryHandlers = Layer.mergeAll(
  ProduceEpisodeLive,
  EpisodeOrchestrationLive,
  ReviewDeadlineLive,
  JobDeadlineLive,
  NotificationsLive,
);
