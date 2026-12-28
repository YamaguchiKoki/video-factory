import { Story } from "@alchemy.run/domain/Story";
import { PublishStarted } from "../src/Episode/commands/BeginPublish.command.ts";
import { EpisodePublished } from "../src/Episode/commands/RecordPublished.command.ts";
import { StageCompleted } from "../src/Episode/commands/RecordStageCompleted.command.ts";
import { RecordJobResult } from "../src/Episode/commands/RecordJobResult.command.ts";
import {
  RequestEpisode,
  EpisodeRequested,
} from "../src/Episode/commands/RequestEpisode.command.ts";
import { JobFinished } from "../src/Episode/events/SharedEvents.ts";
import { JobStarted } from "../src/Episode/commands/StartJob.command.ts";
import { ScriptSubmittedForReview } from "../src/Episode/commands/SubmitForReview.command.ts";
import type { EpisodeSettings } from "../src/Episode/values/EpisodeSettings.ts";
import { ProduceEpisode } from "../src/Episode/sagas/ProduceEpisode/ProduceEpisode.saga.ts";
import { Channel } from "../src/External/Channel.external.ts";
import { Newsroom } from "../src/External/Newsroom.external.ts";
import { Studio } from "../src/External/Studio.external.ts";
import { ART, ep, key, PACK, RUN, WINDOW } from "./fixtures.ts";

/** Episode を開始し、EpisodeRequested を確認する。 */
export const requestEpisode = (s: EpisodeSettings) => [
  Story.when(
    new RequestEpisode({ runId: RUN, packId: PACK, window: WINDOW, settings: s, trigger: "cron" }),
  ),
  Story.then(
    ep,
    new EpisodeRequested({ packId: PACK, window: WINDOW, settings: s, trigger: "cron" }),
  ),
];

export const collectAndSelect = (attempt = 1) => [
  Story.call(Newsroom.collect, { runId: RUN }),
  Story.succeed(Newsroom.collect, { artifacts: ART.collect }),
  Story.then(ep, new StageCompleted({ attempt, stage: "collect", artifacts: ART.collect })),
  Story.call(Newsroom.select, { runId: RUN }),
  Story.succeed(Newsroom.select, { artifacts: ART.select }),
  Story.then(ep, new StageCompleted({ attempt, stage: "select", artifacts: ART.select })),
];

/** revision の台本を書き、レビューに出されたことを確認する（ゲート ON）。 */
export const writeForReview = (revision: number, feedback: string | null, attempt = 1) => [
  Story.call(Newsroom.write, { runId: RUN, revision, feedback }),
  Story.succeed(Newsroom.write, { artifacts: ART.script(revision) }),
  Story.then(
    ep,
    new ScriptSubmittedForReview({
      attempt,
      revision,
      candidate: ART.script(revision),
      timeoutMinutes: 120,
    }),
  ),
];

/** 台本確定後の Voice → ResolveVisuals → Render（1回で成功）→ Package → Publish → Saga 完了。 */
export const finishAfterScript = (attempt = 1) => [
  Story.call(Studio.narrate, { runId: RUN }),
  Story.succeed(Studio.narrate, { artifacts: ART.voice }),
  Story.then(ep, new StageCompleted({ attempt, stage: "voice", artifacts: ART.voice })),
  Story.call(Studio.resolveVisuals, { runId: RUN }),
  Story.succeed(Studio.resolveVisuals, { artifacts: ART.resolveVisuals }),
  Story.then(
    ep,
    new StageCompleted({ attempt, stage: "resolveVisuals", artifacts: ART.resolveVisuals }),
  ),
  ...renderSucceeds(attempt, 1),
  ...packageAndPublish(attempt),
];

/** jobAttempt 回目のレンダリングを起動し、成功で終わらせる。 */
export const renderSucceeds = (attempt: number, jobAttempt: number) => [
  ...renderStarts(attempt, jobAttempt),
  Story.when(
    new RecordJobResult({
      runId: RUN,
      attempt,
      job: "render",
      jobAttempt,
      result: { _tag: "Succeeded", artifacts: ART.render },
    }),
  ),
  Story.then(
    ep,
    new JobFinished({
      attempt,
      job: "render",
      jobAttempt,
      result: { _tag: "Succeeded", artifacts: ART.render },
    }),
    new StageCompleted({ attempt, stage: "render", artifacts: ART.render }),
  ),
];

/** jobAttempt 回目のレンダリングの起動までを確認する。 */
export const renderStarts = (attempt: number, jobAttempt: number) => [
  Story.then(ep, new JobStarted({ attempt, job: "render", jobAttempt, deadlineMinutes: 60 })),
  Story.call(Studio.startRender, { runId: RUN, jobAttempt }),
  Story.succeed(Studio.startRender, {}),
];

export const packageAndPublish = (attempt: number) => [
  Story.call(Studio.package, { runId: RUN }),
  Story.succeed(Studio.package, { artifacts: ART.package }),
  Story.then(ep, new StageCompleted({ attempt, stage: "package", artifacts: ART.package })),
  ...publish(attempt),
];

export const publish = (attempt: number) => [
  Story.then(ep, new PublishStarted({ attempt })),
  Story.call(Channel.publish, { runId: RUN }),
  Story.succeed(Channel.publish, { artifacts: ART.publish, videoIds: ["yt-long", "yt-short"] }),
  Story.then(ep, new EpisodePublished({ attempt, videoIds: ["yt-long", "yt-short"] })),
  Story.saga(ProduceEpisode, key(attempt), { _tag: "Completed", result: undefined }),
];
