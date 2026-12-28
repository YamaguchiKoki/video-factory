import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as Layer from "effect/Layer";
import { PublishApproved } from "../src/Episode/commands/ApprovePublish.command.ts";
import { Episode } from "../src/Episode/aggregate/Episode.aggregate.ts";
import { PackId, RunId, sagaKeyOf } from "../src/Episode/aggregate/Episode.id.ts";
import type { EpisodeSettings } from "../src/Episode/values/EpisodeSettings.ts";
import { ExpireReview } from "../src/Episode/commands/ExpireReview.command.ts";
import { EpisodeFailed } from "../src/Episode/commands/MarkFailed.command.ts";
import { ProduceEpisode } from "../src/Episode/sagas/ProduceEpisode/ProduceEpisode.saga.ts";
import { StageCompleted } from "../src/Episode/commands/RecordStageCompleted.command.ts";
import { EpisodeRequested } from "../src/Episode/commands/RequestEpisode.command.ts";
import { EpisodeRetried, RetryEpisode } from "../src/Episode/commands/RetryEpisode.command.ts";
import {
  EpisodeRejected,
  JobFinished,
  ScriptApproved,
} from "../src/Episode/events/SharedEvents.ts";
import { JobStarted, StartJob } from "../src/Episode/commands/StartJob.command.ts";
import {
  PublishApprovalRequested,
  SubmitForPublish,
} from "../src/Episode/commands/SubmitForPublish.command.ts";
import {
  ScriptSubmittedForReview,
  SubmitForReview,
} from "../src/Episode/commands/SubmitForReview.command.ts";
import { Channel } from "../src/External/Channel.external.ts";
import { Newsroom } from "../src/External/Newsroom.external.ts";
import { memoryNotifier } from "../src/External/Notifier.ts";
import { StageFailure } from "../src/External/StageFailure.rejection.ts";
import { Studio } from "../src/External/Studio.external.ts";
import { VideoFactory, VideoFactoryHandlers } from "../src/VideoFactory.model.ts";

const story = Story.make(VideoFactory, {
  layer: VideoFactoryHandlers.pipe(Layer.provide(memoryNotifier().layer)),
  stub: [Newsroom, Studio, Channel],
});

const RUN = RunId.make("fx-daily:2026-12-24");
const episode = Episode.ref(RUN);
const window = { from: "2026-12-23T21:00:00Z", to: "2026-12-24T21:00:00Z" };
const settings: EpisodeSettings = {
  review: { gate: true, timeoutMinutes: 60, onTimeout: "reject", maxRevisions: 2 },
  publishGate: true,
  render: { deadlineMinutes: 30, maxAttempts: 3 },
};
const requested = new EpisodeRequested({
  packId: PackId.make("fx-daily"),
  window,
  settings,
  trigger: "cron",
});
const completed = (attempt: number, stage: "collect" | "select" | "script") =>
  new StageCompleted({ attempt, stage, artifacts: { [`${stage}.out`]: `runs/${stage}.json` } });
const candidate = { "script.text": "runs/script.json" };
const ttsDown = new StageFailure({ reason: "tts down", transient: false });

describe("Episode の冪等性", () => {
  it.effect("公開の承認後に SubmitForPublish が再実行されても何もしない", () =>
    story(
      Story.given(
        episode,
        requested,
        new PublishApprovalRequested({ attempt: 1 }),
        new PublishApproved({ attempt: 1, by: "op" }),
      ),
      Story.when(new SubmitForPublish({ runId: RUN, attempt: 1 })),
      Story.then(episode),
    ),
  );

  it.effect("台本の承認後に SubmitForReview が再実行されても何もしない", () =>
    story(
      Story.given(
        episode,
        requested,
        new ScriptSubmittedForReview({ attempt: 1, revision: 1, candidate, timeoutMinutes: 60 }),
        new ScriptApproved({ attempt: 1, revision: 1, by: "op" }),
      ),
      Story.when(new SubmitForReview({ runId: RUN, attempt: 1, revision: 1, candidate })),
      Story.then(episode),
    ),
  );

  describe("前の試行のレビュー期限", () => {
    const retriedAndSubmitted = Story.given(
      episode,
      requested,
      completed(1, "collect"),
      completed(1, "select"),
      new ScriptSubmittedForReview({ attempt: 1, revision: 1, candidate, timeoutMinutes: 60 }),
      new ScriptApproved({ attempt: 1, revision: 1, by: "op" }),
      new EpisodeFailed({ attempt: 1, stage: "voice", reason: "tts down" }),
      new EpisodeRetried({
        attempt: 2,
        packId: PackId.make("fx-daily"),
        window,
        settings,
        revision: 1,
        resumeFrom: "script",
        completed: [
          { stage: "collect", artifacts: { "collect.out": "runs/collect.json" } },
          { stage: "select", artifacts: { "select.out": "runs/select.json" } },
        ],
      }),
      new ScriptSubmittedForReview({ attempt: 2, revision: 1, candidate, timeoutMinutes: 60 }),
    );

    it.effect("別の試行の ExpireReview は何もしない", () =>
      story(
        retriedAndSubmitted,
        Story.when(new ExpireReview({ runId: RUN, attempt: 1, revision: 1 })),
        Story.then(episode),
      ),
    );

    it.effect("同じ試行の ExpireReview は onTimeout に従う", () =>
      story(
        retriedAndSubmitted,
        Story.when(new ExpireReview({ runId: RUN, attempt: 2, revision: 1 })),
        Story.then(
          episode,
          new EpisodeRejected({ attempt: 2, reason: "review timed out", by: "timeout" }),
        ),
      ),
    );
  });

  it.effect("StartJob は同じ jobAttempt を2度記録しない", () =>
    story(
      Story.given(episode, requested),
      Story.when(new StartJob({ runId: RUN, attempt: 1, job: "render", jobAttempt: 1 })),
      Story.then(
        episode,
        new JobStarted({ attempt: 1, job: "render", jobAttempt: 1, deadlineMinutes: 30 }),
      ),
      Story.when(new StartJob({ runId: RUN, attempt: 1, job: "render", jobAttempt: 1 })),
      Story.then(episode),
    ),
  );

  it.effect("ジョブの終了後も古い jobAttempt では起動せず、次の jobAttempt は起動する", () =>
    story(
      Story.given(
        episode,
        requested,
        new JobStarted({ attempt: 1, job: "render", jobAttempt: 1, deadlineMinutes: 30 }),
        new JobFinished({
          attempt: 1,
          job: "render",
          jobAttempt: 1,
          result: { _tag: "Failed", reason: "oom", transient: true },
        }),
      ),
      Story.when(new StartJob({ runId: RUN, attempt: 1, job: "render", jobAttempt: 1 })),
      Story.then(episode),
      Story.when(new StartJob({ runId: RUN, attempt: 1, job: "render", jobAttempt: 2 })),
      Story.then(
        episode,
        new JobStarted({ attempt: 1, job: "render", jobAttempt: 2, deadlineMinutes: 30 }),
      ),
    ),
  );

  it.effect("失敗したステージより後の fromStage は、失敗したステージからの再開になる", () =>
    story(
      Story.given(
        episode,
        requested,
        completed(1, "collect"),
        completed(1, "select"),
        completed(1, "script"),
        new EpisodeFailed({ attempt: 1, stage: "voice", reason: "tts down" }),
      ),
      Story.when(new RetryEpisode({ runId: RUN, fromStage: "package" })),
      Story.then(
        episode,
        new EpisodeRetried({
          attempt: 2,
          packId: PackId.make("fx-daily"),
          window,
          settings,
          revision: 1,
          resumeFrom: "voice",
          completed: [
            { stage: "collect", artifacts: { "collect.out": "runs/collect.json" } },
            { stage: "select", artifacts: { "select.out": "runs/select.json" } },
            { stage: "script", artifacts: { "script.out": "runs/script.json" } },
          ],
        }),
      ),
      // 再試行で ProduceEpisode が voice から再開する。ここでは失敗させて run を終わらせる。
      Story.call(Studio.narrate, { runId: RUN }),
      Story.fail(Studio.narrate, ttsDown),
      Story.then(episode, new EpisodeFailed({ attempt: 2, stage: "voice", reason: "tts down" })),
      Story.saga(ProduceEpisode, sagaKeyOf(RUN, 2), { _tag: "Rejected", rejection: ttsDown }),
    ),
  );
});
