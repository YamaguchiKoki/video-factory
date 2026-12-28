import { Story } from "@alchemy.run/domain/Story";
import { it } from "@effect/vitest";
import {
  ApprovePublish,
  NotAwaitingPublish,
  PublishApproved,
} from "../src/Episode/commands/ApprovePublish.command.ts";
import { EpisodeStatus } from "../src/Episode/views/EpisodeStatus.view.ts";
import { ProduceEpisode } from "../src/Episode/sagas/ProduceEpisode/ProduceEpisode.saga.ts";
import { StageCompleted } from "../src/Episode/commands/RecordStageCompleted.command.ts";
import { RejectEpisode } from "../src/Episode/commands/RejectEpisode.command.ts";
import { EpisodeRejected } from "../src/Episode/events/SharedEvents.ts";
import { PublishApprovalRequested } from "../src/Episode/commands/SubmitForPublish.command.ts";
import { Newsroom } from "../src/External/Newsroom.external.ts";
import { Studio } from "../src/External/Studio.external.ts";
import { ART, ep, key, makeStory, RUN, settings } from "./fixtures.ts";
import { collectAndSelect, publish, renderSucceeds, requestEpisode } from "./steps.ts";

/** ゲート OFF・PublishGate ON で、Package を終えて公開の承認待ちになるまで進める。 */
const upToPublishApproval = () => [
  ...requestEpisode(settings({ gate: false, publishGate: true })),
  ...collectAndSelect(),
  Story.call(Newsroom.write, { runId: RUN, revision: 1, feedback: null }),
  Story.succeed(Newsroom.write, { artifacts: ART.script(1) }),
  Story.then(ep, new StageCompleted({ attempt: 1, stage: "script", artifacts: ART.script(1) })),
  // 公開待ちになる前の承認は拒否される
  Story.call(Studio.narrate, { runId: RUN }),
  Story.when(new ApprovePublish({ runId: RUN, by: "op" })),
  Story.rejected(new NotAwaitingPublish()),
  Story.succeed(Studio.narrate, { artifacts: ART.voice }),
  Story.then(ep, new StageCompleted({ attempt: 1, stage: "voice", artifacts: ART.voice })),
  Story.call(Studio.resolveVisuals, { runId: RUN }),
  Story.succeed(Studio.resolveVisuals, { artifacts: ART.resolveVisuals }),
  Story.then(
    ep,
    new StageCompleted({ attempt: 1, stage: "resolveVisuals", artifacts: ART.resolveVisuals }),
  ),
  ...renderSucceeds(1, 1),
  Story.call(Studio.package, { runId: RUN }),
  Story.succeed(Studio.package, { artifacts: ART.package }),
  // PublishStarted も Channel.publish もまだ起きない（起きれば未確認で Story が失敗する）。
  Story.then(
    ep,
    new StageCompleted({ attempt: 1, stage: "package", artifacts: ART.package }),
    new PublishApprovalRequested({ attempt: 1 }),
  ),
  Story.view(EpisodeStatus, ep, { status: "awaiting-publish" }),
];

it.effect("PublishGate が有効なら、承認されるまで公開しない", () =>
  makeStory().story(
    ...upToPublishApproval(),
    Story.when(new ApprovePublish({ runId: RUN, by: "op" })),
    // Deferred "publish" の signal のあと、Activity "publish" で Channel.publish を呼ぶ。
    // publish() は PublishStarted を確かめてから Channel.publish の呼び出しを確かめる。
    Story.then(ep, new PublishApproved({ attempt: 1, by: "op" })),
    ...publish(1),
    Story.view(EpisodeStatus, ep, { status: "published", videoIds: ["yt-long", "yt-short"] }),
  ),
);

it.effect("公開の承認待ちで却下されたら、公開せずに Saga は中断される", () =>
  makeStory().story(
    ...upToPublishApproval(),
    Story.when(new RejectEpisode({ runId: RUN, reason: "見送り", by: "op" })),
    // PublishStarted も Channel.publish も起きない。
    Story.then(ep, new EpisodeRejected({ attempt: 1, reason: "見送り", by: "op" })),
    Story.saga(ProduceEpisode, key(1), { _tag: "Interrupted" }),
    Story.when(new ApprovePublish({ runId: RUN, by: "op" })),
    Story.rejected(new NotAwaitingPublish()),
    Story.view(EpisodeStatus, ep, { status: "rejected", reason: "見送り" }),
  ),
);
