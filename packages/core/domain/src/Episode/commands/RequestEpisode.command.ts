import * as Domain from "@alchemy.run/domain";
import { PackId, RunId } from "../aggregate/Episode.id.ts";
import { EpisodeSettings } from "../values/EpisodeSettings.ts";
import { Trigger, Window } from "../values/Values.ts";

export class AlreadyRequested extends Domain.Rejection("AlreadyRequested") {}

export class EpisodeRequested extends Domain.Event("EpisodeRequested", {
  packId: PackId,
  window: Window,
  settings: EpisodeSettings,
  trigger: Trigger,
}) {}

export class RequestEpisode extends Domain.Command(
  "RequestEpisode",
  {
    input: {
      runId: RunId,
      packId: PackId,
      window: Window,
      settings: EpisodeSettings,
      trigger: Trigger,
    },
    events: [EpisodeRequested],
    rejects: [AlreadyRequested],
  },
  { description: "Episode を開始する。同じ runId は1度だけ受け付ける。" },
) {}
