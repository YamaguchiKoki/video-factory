import { Story } from "@alchemy.run/domain/Story";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ApproveScript } from "../src/Episode/commands/ApproveScript.command.ts";
import { EpisodeStatus } from "../src/Episode/views/EpisodeStatus.view.ts";
import { ProduceEpisode } from "../src/Episode/sagas/ProduceEpisode/ProduceEpisode.saga.ts";
import { RejectEpisode } from "../src/Episode/commands/RejectEpisode.command.ts";
import { EpisodeFailed } from "../src/Episode/commands/MarkFailed.command.ts";
import { StageCompleted } from "../src/Episode/commands/RecordStageCompleted.command.ts";
import {
  RequestRevision,
  RevisionRequested,
} from "../src/Episode/commands/RequestRevision.command.ts";
import { EpisodeRejected, ScriptApproved } from "../src/Episode/events/SharedEvents.ts";
import { JobStarted } from "../src/Episode/commands/StartJob.command.ts";
import { Newsroom } from "../src/External/Newsroom.external.ts";
import { StageFailure } from "../src/External/StageFailure.rejection.ts";
import { Studio } from "../src/External/Studio.external.ts";
import { ART, ep, key, makeStory, RUN, settings } from "./fixtures.ts";

const throughResolveVisuals = () => [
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
import {
  collectAndSelect,
  finishAfterScript,
  packageAndPublish,
  renderSucceeds,
  requestEpisode,
  writeForReview,
} from "./steps.ts";

it.effect("walking skeleton: 差し戻し1回のあと承認され、公開まで進む", () => {
  const { story, notifier } = makeStory();
  return story(
    ...requestEpisode(settings()),
    ...collectAndSelect(),
    ...writeForReview(1, null),
    Story.when(new RequestRevision({ runId: RUN, revision: 1, comment: "数値を確認", by: "op" })),
    Story.then(
      ep,
      new RevisionRequested({ attempt: 1, revision: 1, comment: "数値を確認", by: "op" }),
    ),
    ...writeForReview(2, "数値を確認"),
    Story.when(new ApproveScript({ runId: RUN, revision: 2, by: "op" })),
    Story.then(
      ep,
      new ScriptApproved({ attempt: 1, revision: 2, by: "op" }),
      new StageCompleted({ attempt: 1, stage: "script", artifacts: ART.script(2) }),
    ),
    ...finishAfterScript(),
  ).pipe(
    Effect.tap(() =>
      Effect.sync(() =>
        expect(notifier.sent.map((notice) => notice.kind)).toEqual([
          "review-requested",
          "review-requested",
          "published",
        ]),
      ),
    ),
  );
});

it.effect("ゲート OFF なら、台本はレビューを経ずに確定する", () => {
  const { story } = makeStory();
  return story(
    ...requestEpisode(settings({ gate: false })),
    ...collectAndSelect(),
    Story.call(Newsroom.write, { runId: RUN, revision: 1, feedback: null }),
    Story.succeed(Newsroom.write, { artifacts: ART.script(1) }),
    Story.then(ep, new StageCompleted({ attempt: 1, stage: "script", artifacts: ART.script(1) })),
    ...finishAfterScript(),
  );
});

it.effect("公開の直前に却下されたら、Channel.publish を呼ばずに終わる", () => {
  const { story, notifier } = makeStory();
  return story(
    ...requestEpisode(settings({ gate: false })),
    ...collectAndSelect(),
    ...throughResolveVisuals(),
    ...renderSucceeds(1, 1),
    // package の実行中に却下される。中断は Saga の次の待ちまで届かない。
    Story.call(Studio.package, { runId: RUN }),
    Story.when(new RejectEpisode({ runId: RUN, reason: "内容に誤り", by: "op" })),
    Story.then(ep, new EpisodeRejected({ attempt: 1, reason: "内容に誤り", by: "op" })),
    Story.succeed(Studio.package, { artifacts: ART.package }),
    // 却下済みなので package の記録も BeginPublish も何もしない。Channel.publish は呼ばれず
    // （呼ばれれば Story が未確認の呼び出しで失敗する）、run は中断で終わる。
    Story.then(ep),
    Story.saga(ProduceEpisode, key(1), { _tag: "Interrupted" }),
  ).pipe(
    Effect.tap(() =>
      Effect.sync(() => expect(notifier.sent.map((notice) => notice.kind)).toEqual(["rejected"])),
    ),
  );
});

it.effect(
  "レンダリングの起動がリトライ後も一時的に失敗したら、次の jobAttempt で起動し直す",
  () => {
    const busy = new StageFailure({ reason: "queue full", transient: true });
    return makeStory().story(
      ...requestEpisode(settings({ gate: false })),
      ...collectAndSelect(),
      ...throughResolveVisuals(),
      // jobAttempt 1: 起動が3回（初回 + リトライ2回）とも一時的に失敗する。
      Story.then(
        ep,
        new JobStarted({ attempt: 1, job: "render", jobAttempt: 1, deadlineMinutes: 60 }),
      ),
      Story.call(Studio.startRender, { runId: RUN, jobAttempt: 1 }),
      Story.fail(Studio.startRender, busy),
      Story.call(Studio.startRender, { runId: RUN, jobAttempt: 1 }),
      Story.fail(Studio.startRender, busy),
      Story.call(Studio.startRender, { runId: RUN, jobAttempt: 1 }),
      Story.fail(Studio.startRender, busy),
      // jobAttempt 2 で起動し直して成功する。
      ...renderSucceeds(1, 2),
      ...packageAndPublish(1),
    );
  },
);

it.effect("レンダリングの起動が最大試行回数まで失敗したら、Episode は失敗になる", () => {
  const busy = new StageFailure({ reason: "queue full", transient: true });
  const startFailsThrice = (jobAttempt: number) => [
    Story.then(ep, new JobStarted({ attempt: 1, job: "render", jobAttempt, deadlineMinutes: 60 })),
    Story.call(Studio.startRender, { runId: RUN, jobAttempt }),
    Story.fail(Studio.startRender, busy),
    Story.call(Studio.startRender, { runId: RUN, jobAttempt }),
    Story.fail(Studio.startRender, busy),
    Story.call(Studio.startRender, { runId: RUN, jobAttempt }),
    Story.fail(Studio.startRender, busy),
  ];
  const failure = new StageFailure({ reason: "render: start: queue full", transient: false });
  return makeStory().story(
    ...requestEpisode(settings({ gate: false, maxAttempts: 2 })),
    ...collectAndSelect(),
    ...throughResolveVisuals(),
    ...startFailsThrice(1),
    ...startFailsThrice(2),
    Story.then(ep, new EpisodeFailed({ attempt: 1, stage: "render", reason: failure.reason })),
    Story.saga(ProduceEpisode, key(1), { _tag: "Rejected", rejection: failure }),
  );
});

it.effect("ステージが defect で落ちたら、その内容を失敗の理由に記録する", () =>
  makeStory().story(
    ...requestEpisode(settings({ gate: false })),
    Story.call(Newsroom.collect, { runId: RUN }),
    Story.die(Newsroom.collect, new Error("socket closed")),
    Story.then(
      ep,
      new EpisodeFailed({ attempt: 1, stage: "collect", reason: "defect: socket closed" }),
    ),
    Story.saga(ProduceEpisode, key(1), { _tag: "Died" }),
    Story.view(EpisodeStatus, ep, {
      status: "failed",
      failedStage: "collect",
      reason: "defect: socket closed",
    }),
  ),
);

it.effect("EpisodeStatus はレビュー待ちの revision と候補を見せ、公開後は videoId を見せる", () =>
  makeStory().story(
    ...requestEpisode(settings()),
    ...collectAndSelect(),
    ...writeForReview(1, null),
    Story.view(EpisodeStatus, ep, {
      status: "awaiting-review",
      revision: 1,
      candidate: ART.script(1),
      completedStages: ["collect", "select"],
    }),
    Story.when(new ApproveScript({ runId: RUN, revision: 1, by: "op" })),
    Story.then(
      ep,
      new ScriptApproved({ attempt: 1, revision: 1, by: "op" }),
      new StageCompleted({ attempt: 1, stage: "script", artifacts: ART.script(1) }),
    ),
    ...finishAfterScript(),
    Story.view(EpisodeStatus, ep, {
      status: "published",
      candidate: null,
      completedStages: [
        "collect",
        "select",
        "script",
        "voice",
        "resolveVisuals",
        "render",
        "package",
        "publish",
      ],
      videoIds: ["yt-long", "yt-short"],
    }),
  ),
);

it.effect("失敗した Episode を却下すると、EpisodeStatus は失敗のステージを消して却下を見せる", () =>
  makeStory().story(
    ...requestEpisode(settings({ gate: false })),
    Story.call(Newsroom.collect, { runId: RUN }),
    Story.die(Newsroom.collect, new Error("socket closed")),
    Story.then(
      ep,
      new EpisodeFailed({ attempt: 1, stage: "collect", reason: "defect: socket closed" }),
    ),
    Story.saga(ProduceEpisode, key(1), { _tag: "Died" }),
    Story.when(new RejectEpisode({ runId: RUN, reason: "見送り", by: "op" })),
    Story.then(ep, new EpisodeRejected({ attempt: 1, reason: "見送り", by: "op" })),
    Story.view(EpisodeStatus, ep, { status: "rejected", failedStage: null, reason: "見送り" }),
  ),
);
