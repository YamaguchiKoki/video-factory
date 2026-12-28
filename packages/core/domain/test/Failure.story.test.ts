import { Story } from "@alchemy.run/domain/Story";
import { it } from "@effect/vitest";
import { EpisodeStatus } from "../src/Episode/views/EpisodeStatus.view.ts";
import { EpisodeFailed } from "../src/Episode/commands/MarkFailed.command.ts";
import { ProduceEpisode } from "../src/Episode/sagas/ProduceEpisode/ProduceEpisode.saga.ts";
import { RecordJobResult } from "../src/Episode/commands/RecordJobResult.command.ts";
import { StageCompleted } from "../src/Episode/commands/RecordStageCompleted.command.ts";
import { EpisodeRetried, RetryEpisode } from "../src/Episode/commands/RetryEpisode.command.ts";
import { JobFinished } from "../src/Episode/events/SharedEvents.ts";
import { Newsroom } from "../src/External/Newsroom.external.ts";
import { StageFailure } from "../src/External/StageFailure.rejection.ts";
import { Studio } from "../src/External/Studio.external.ts";
import { ART, ep, key, makeStory, PACK, RUN, settings, WINDOW } from "./fixtures.ts";
import {
  collectAndSelect,
  packageAndPublish,
  renderStarts,
  renderSucceeds,
  requestEpisode,
} from "./steps.ts";

/** ゲート OFF で Script → Voice → ResolveVisuals を進める。 */
const scriptThroughResolveVisuals = (attempt: number) => [
  Story.call(Newsroom.write, { runId: RUN, revision: 1, feedback: null }),
  Story.succeed(Newsroom.write, { artifacts: ART.script(1) }),
  Story.then(ep, new StageCompleted({ attempt, stage: "script", artifacts: ART.script(1) })),
  Story.call(Studio.narrate, { runId: RUN }),
  Story.succeed(Studio.narrate, { artifacts: ART.voice }),
  Story.then(ep, new StageCompleted({ attempt, stage: "voice", artifacts: ART.voice })),
  Story.call(Studio.resolveVisuals, { runId: RUN }),
  Story.succeed(Studio.resolveVisuals, { artifacts: ART.resolveVisuals }),
  Story.then(
    ep,
    new StageCompleted({ attempt, stage: "resolveVisuals", artifacts: ART.resolveVisuals }),
  ),
];

it.effect("一時的な失敗は同じステップの中でリトライし、恒久的な失敗で Episode を失敗にする", () =>
  makeStory().story(
    ...requestEpisode(settings({ gate: false })),
    Story.call(Newsroom.collect, { runId: RUN }),
    Story.fail(Newsroom.collect, new StageFailure({ reason: "rate limited", transient: true })),
    Story.call(Newsroom.collect, { runId: RUN }),
    Story.succeed(Newsroom.collect, { artifacts: ART.collect }),
    Story.then(ep, new StageCompleted({ attempt: 1, stage: "collect", artifacts: ART.collect })),
    Story.call(Newsroom.select, { runId: RUN }),
    Story.fail(Newsroom.select, new StageFailure({ reason: "no topics", transient: false })),
    Story.then(ep, new EpisodeFailed({ attempt: 1, stage: "select", reason: "no topics" })),
    Story.saga(ProduceEpisode, key(1), {
      _tag: "Rejected",
      rejection: new StageFailure({ reason: "no topics", transient: false }),
    }),
    Story.view(EpisodeStatus, ep, {
      status: "failed",
      failedStage: "select",
      reason: "no topics",
      completedStages: ["collect"],
    }),
  ),
);

it.effect("一時的な失敗がリトライの回数を超えたら、Episode を失敗にする", () => {
  const limited = new StageFailure({ reason: "rate limited", transient: true });
  return makeStory().story(
    ...requestEpisode(settings({ gate: false })),
    // 初回 + リトライ2回
    Story.call(Newsroom.collect, { runId: RUN }),
    Story.fail(Newsroom.collect, limited),
    Story.call(Newsroom.collect, { runId: RUN }),
    Story.fail(Newsroom.collect, limited),
    Story.call(Newsroom.collect, { runId: RUN }),
    Story.fail(Newsroom.collect, limited),
    Story.then(ep, new EpisodeFailed({ attempt: 1, stage: "collect", reason: "rate limited" })),
    Story.saga(ProduceEpisode, key(1), { _tag: "Rejected", rejection: limited }),
  );
});

it.effect("RetryEpisode は失敗したステージから再開し、それ以前の成果物を再利用する", () => {
  const s = settings({ gate: false, maxAttempts: 1 });
  const permanent = { _tag: "Failed" as const, reason: "codec error", transient: false };
  const reused = [
    { stage: "collect" as const, artifacts: ART.collect },
    { stage: "select" as const, artifacts: ART.select },
    { stage: "script" as const, artifacts: ART.script(1) },
    { stage: "voice" as const, artifacts: ART.voice },
    { stage: "resolveVisuals" as const, artifacts: ART.resolveVisuals },
  ];
  return makeStory().story(
    ...requestEpisode(s),
    ...collectAndSelect(),
    ...scriptThroughResolveVisuals(1),
    ...renderStarts(1, 1),
    Story.when(
      new RecordJobResult({
        runId: RUN,
        attempt: 1,
        job: "render",
        jobAttempt: 1,
        result: permanent,
      }),
    ),
    Story.then(
      ep,
      new JobFinished({ attempt: 1, job: "render", jobAttempt: 1, result: permanent }),
      new EpisodeFailed({ attempt: 1, stage: "render", reason: "render: codec error" }),
    ),
    Story.saga(ProduceEpisode, key(1), {
      _tag: "Rejected",
      rejection: new StageFailure({ reason: "render: codec error", transient: false }),
    }),
    // 再開: attempt 2 は render から。collect〜resolveVisuals は呼ばれない。
    // jobAttempt は試行ごとに 1 から数え直す。
    Story.when(new RetryEpisode({ runId: RUN, fromStage: null })),
    Story.then(
      ep,
      new EpisodeRetried({
        attempt: 2,
        packId: PACK,
        window: WINDOW,
        settings: s,
        revision: 1,
        resumeFrom: "render",
        completed: reused,
      }),
    ),
    Story.view(EpisodeStatus, ep, {
      status: "in-progress",
      attempt: 2,
      failedStage: null,
      reason: null,
      completedStages: ["collect", "select", "script", "voice", "resolveVisuals"],
    }),
    ...renderSucceeds(2, 1),
    ...packageAndPublish(2),
  );
});

it.effect("fromStage を指定すると、そのステージからやり直す", () => {
  const s = settings({ gate: false });
  return makeStory().story(
    ...requestEpisode(s),
    Story.call(Newsroom.collect, { runId: RUN }),
    Story.succeed(Newsroom.collect, { artifacts: ART.collect }),
    Story.then(ep, new StageCompleted({ attempt: 1, stage: "collect", artifacts: ART.collect })),
    Story.call(Newsroom.select, { runId: RUN }),
    Story.fail(Newsroom.select, new StageFailure({ reason: "bad", transient: false })),
    Story.then(ep, new EpisodeFailed({ attempt: 1, stage: "select", reason: "bad" })),
    Story.saga(ProduceEpisode, key(1), {
      _tag: "Rejected",
      rejection: new StageFailure({ reason: "bad", transient: false }),
    }),
    Story.when(new RetryEpisode({ runId: RUN, fromStage: "collect" })),
    Story.then(
      ep,
      new EpisodeRetried({
        attempt: 2,
        packId: PACK,
        window: WINDOW,
        settings: s,
        revision: 1,
        resumeFrom: "collect",
        completed: [],
      }),
    ),
    Story.view(EpisodeStatus, ep, { status: "in-progress", attempt: 2, completedStages: [] }),
    ...collectAndSelect(2),
    ...scriptThroughResolveVisuals(2),
    ...renderSucceeds(2, 1),
    ...packageAndPublish(2),
  );
});
