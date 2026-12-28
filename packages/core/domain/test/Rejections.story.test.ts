import { Story } from "@alchemy.run/domain/Story";
import { it } from "@effect/vitest";
import { ApproveScript } from "../src/Episode/commands/ApproveScript.command.ts";
import { NotAwaitingReview } from "../src/Episode/rejections/NotAwaitingReview.rejection.ts";
import { EpisodePublished } from "../src/Episode/commands/RecordPublished.command.ts";
import {
  AlreadyTerminal,
  NotRequested,
  RejectEpisode,
} from "../src/Episode/commands/RejectEpisode.command.ts";
import {
  AlreadyRequested,
  EpisodeRequested,
  RequestEpisode,
} from "../src/Episode/commands/RequestEpisode.command.ts";
import { RequestRevision } from "../src/Episode/commands/RequestRevision.command.ts";
import { NotFailed, RetryEpisode } from "../src/Episode/commands/RetryEpisode.command.ts";
import { EpisodeRejected } from "../src/Episode/events/SharedEvents.ts";
import { ep, makeStory, PACK, RUN, settings, WINDOW } from "./fixtures.ts";

// イベントを起こさない拒否だけを given で検証する（given は Policy を起動しないので Saga も動かない）。

const requested = new EpisodeRequested({
  packId: PACK,
  window: WINDOW,
  settings: settings(),
  trigger: "cron",
});

it.effect("同じ runId の RequestEpisode は1度しか受け付けない", () =>
  makeStory().story(
    Story.given(ep, requested),
    Story.when(
      new RequestEpisode({
        runId: RUN,
        packId: PACK,
        window: WINDOW,
        settings: settings(),
        trigger: "manual",
      }),
    ),
    Story.rejected(new AlreadyRequested()),
  ),
);

it.effect("レビュー待ちでなければ承認も差し戻しもできない", () =>
  makeStory().story(
    Story.given(ep, requested),
    Story.when(new ApproveScript({ runId: RUN, revision: 1, by: "op" })),
    Story.rejected(new NotAwaitingReview()),
    Story.when(new RequestRevision({ runId: RUN, revision: 1, comment: "x", by: "op" })),
    Story.rejected(new NotAwaitingReview()),
  ),
);

it.effect("未開始の Episode は却下できない", () =>
  makeStory().story(
    Story.when(new RejectEpisode({ runId: RUN, reason: "x", by: "op" })),
    Story.rejected(new NotRequested()),
  ),
);

it.effect("公開済みの Episode は却下できない", () =>
  makeStory().story(
    Story.given(ep, requested, new EpisodePublished({ attempt: 1, videoIds: ["yt"] })),
    Story.when(new RejectEpisode({ runId: RUN, reason: "x", by: "op" })),
    Story.rejected(new AlreadyTerminal()),
  ),
);

it.effect("却下済みの Episode は却下も再開もできない", () =>
  makeStory().story(
    Story.given(ep, requested, new EpisodeRejected({ attempt: 1, reason: "x", by: "op" })),
    Story.when(new RejectEpisode({ runId: RUN, reason: "y", by: "op" })),
    Story.rejected(new AlreadyTerminal()),
    Story.when(new RetryEpisode({ runId: RUN, fromStage: null })),
    Story.rejected(new NotFailed()),
  ),
);

it.effect("失敗していない Episode は再開できない", () =>
  makeStory().story(
    Story.given(ep, requested),
    Story.when(new RetryEpisode({ runId: RUN, fromStage: null })),
    Story.rejected(new NotFailed()),
  ),
);
