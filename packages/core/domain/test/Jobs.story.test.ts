import { Story } from "@alchemy.run/domain/Story";
import { it } from "@effect/vitest";
import { EpisodeStatus } from "../src/Episode/views/EpisodeStatus.view.ts";
import { EpisodeFailed } from "../src/Episode/commands/MarkFailed.command.ts";
import { ProduceEpisode } from "../src/Episode/sagas/ProduceEpisode/ProduceEpisode.saga.ts";
import { RecordJobResult } from "../src/Episode/commands/RecordJobResult.command.ts";
import { StageCompleted } from "../src/Episode/commands/RecordStageCompleted.command.ts";
import { JobFinished } from "../src/Episode/events/SharedEvents.ts";
import { Newsroom } from "../src/External/Newsroom.external.ts";
import { StageFailure } from "../src/External/StageFailure.rejection.ts";
import { Studio } from "../src/External/Studio.external.ts";
import { ART, ep, key, makeStory, RUN, settings } from "./fixtures.ts";
import {
  collectAndSelect,
  packageAndPublish,
  publish,
  renderStarts,
  renderSucceeds,
  requestEpisode,
} from "./steps.ts";

// レンダリングの起動（Studio.startRender）がリトライ後も一時的に失敗する場合は
// Pipeline.story.test.ts で固定済み。ここではジョブの結果（コールバック・期限）を扱う。

/** ゲート OFF で、Render の直前まで進める。 */
const upToRender = (maxAttempts = 2) => [
  ...requestEpisode(settings({ gate: false, maxAttempts })),
  ...collectAndSelect(),
  Story.call(Newsroom.write, { runId: RUN, revision: 1, feedback: null }),
  Story.succeed(Newsroom.write, { artifacts: ART.script(1) }),
  Story.then(ep, new StageCompleted({ attempt: 1, stage: "script", artifacts: ART.script(1) })),
  Story.call(Studio.narrate, { runId: RUN }),
  Story.succeed(Studio.narrate, { artifacts: ART.voice }),
  Story.then(ep, new StageCompleted({ attempt: 1, stage: "voice", artifacts: ART.voice })),
  Story.call(Studio.resolveVisuals, { runId: RUN }),
  Story.succeed(Studio.resolveVisuals, { artifacts: ART.resolveVisuals }),
  Story.then(
    ep,
    new StageCompleted({ attempt: 1, stage: "resolveVisuals", artifacts: ART.resolveVisuals }),
  ),
];

const transientFailure = { _tag: "Failed" as const, reason: "container lost", transient: true };

it.effect("一時的な失敗のあと、2回目のジョブで成功する", () =>
  makeStory().story(
    ...upToRender(),
    ...renderStarts(1, 1),
    Story.when(
      new RecordJobResult({
        runId: RUN,
        attempt: 1,
        job: "render",
        jobAttempt: 1,
        result: transientFailure,
      }),
    ),
    Story.then(
      ep,
      new JobFinished({ attempt: 1, job: "render", jobAttempt: 1, result: transientFailure }),
    ),
    // 再試行中も Episode は進行中のまま（失敗の表示は出ない）。
    Story.view(EpisodeStatus, ep, { status: "in-progress", failedStage: null, reason: null }),
    ...renderSucceeds(1, 2),
    ...packageAndPublish(1),
  ),
);

it.effect("期限までに結果が来なければ一時的失敗として再試行し、古い結果は無視する", () =>
  makeStory().story(
    Story.clock("2026-12-24T22:30:00Z"),
    ...upToRender(),
    ...renderStarts(1, 1),
    Story.advance("59 minutes"),
    Story.then(ep),
    Story.advance("1 minute"),
    Story.then(
      ep,
      new JobFinished({
        attempt: 1,
        job: "render",
        jobAttempt: 1,
        result: { _tag: "Failed", reason: "deadline exceeded", transient: true },
      }),
    ),
    ...renderStarts(1, 2),
    // 1回目のジョブから遅れて届いた結果は無視される
    Story.when(
      new RecordJobResult({
        runId: RUN,
        attempt: 1,
        job: "render",
        jobAttempt: 1,
        result: { _tag: "Succeeded", artifacts: ART.render },
      }),
    ),
    Story.then(ep),
    Story.when(
      new RecordJobResult({
        runId: RUN,
        attempt: 1,
        job: "render",
        jobAttempt: 2,
        result: { _tag: "Succeeded", artifacts: ART.render },
      }),
    ),
    Story.then(
      ep,
      new JobFinished({
        attempt: 1,
        job: "render",
        jobAttempt: 2,
        result: { _tag: "Succeeded", artifacts: ART.render },
      }),
      new StageCompleted({ attempt: 1, stage: "render", artifacts: ART.render }),
    ),
    ...packageAndPublish(1),
  ),
);

it.effect("結果のあとに来た期限は何もしない", () =>
  makeStory().story(
    Story.clock("2026-12-24T22:30:00Z"),
    ...upToRender(),
    ...renderSucceeds(1, 1),
    // Package の途中で、1回目のジョブの期限が来る。
    Story.call(Studio.package, { runId: RUN }),
    Story.advance("60 minutes"),
    Story.then(ep),
    Story.succeed(Studio.package, { artifacts: ART.package }),
    Story.then(ep, new StageCompleted({ attempt: 1, stage: "package", artifacts: ART.package })),
    ...publish(1),
  ),
);

it.effect("恒久的な失敗なら、再試行せずに Episode を失敗にする", () => {
  const permanent = { _tag: "Failed" as const, reason: "codec error", transient: false };
  return makeStory().story(
    ...upToRender(),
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
    Story.view(EpisodeStatus, ep, {
      status: "failed",
      failedStage: "render",
      reason: "render: codec error",
    }),
  );
});

it.effect("最大試行回数に達したら、一時的失敗でも Episode を失敗にする", () =>
  makeStory().story(
    ...upToRender(1),
    ...renderStarts(1, 1),
    Story.when(
      new RecordJobResult({
        runId: RUN,
        attempt: 1,
        job: "render",
        jobAttempt: 1,
        result: transientFailure,
      }),
    ),
    Story.then(
      ep,
      new JobFinished({ attempt: 1, job: "render", jobAttempt: 1, result: transientFailure }),
      new EpisodeFailed({ attempt: 1, stage: "render", reason: "render: container lost" }),
    ),
    Story.saga(ProduceEpisode, key(1), {
      _tag: "Rejected",
      rejection: new StageFailure({ reason: "render: container lost", transient: false }),
    }),
  ),
);
