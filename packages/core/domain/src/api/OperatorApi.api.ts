import * as Domain from "@alchemy.run/domain";
import { VideoFactory } from "../VideoFactory.model.ts";

/** 運用者向け。Worker の前段（Cloudflare Access + JWT 検証）で認証してから届く。 */
export class OperatorApi extends Domain.Api(
  "OperatorApi",
  {
    model: VideoFactory,
    commands: [
      "RequestEpisode",
      "ApproveScript",
      "RequestRevision",
      "RejectEpisode",
      "ApprovePublish",
      "RetryEpisode",
    ],
    views: ["EpisodeStatus"],
    streams: [],
    queries: [],
  },
  { description: "Episode の手動起動、レビュー、公開承認、再開、状況の確認。" },
) {}
