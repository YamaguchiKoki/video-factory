import { Story } from "@alchemy.run/domain/Story";
import { it } from "@effect/vitest";
import { ApproveScript } from "../src/Episode/commands/ApproveScript.command.ts";
import { EpisodeStatus } from "../src/Episode/views/EpisodeStatus.view.ts";
import { ProduceEpisode } from "../src/Episode/sagas/ProduceEpisode/ProduceEpisode.saga.ts";
import { StageCompleted } from "../src/Episode/commands/RecordStageCompleted.command.ts";
import { RejectEpisode } from "../src/Episode/commands/RejectEpisode.command.ts";
import {
  RequestRevision,
  RevisionLimitReached,
  RevisionRequested,
} from "../src/Episode/commands/RequestRevision.command.ts";
import { EpisodeRejected, ScriptApproved } from "../src/Episode/events/SharedEvents.ts";
import { StaleRevision } from "../src/Episode/rejections/StaleRevision.rejection.ts";
import { Studio } from "../src/External/Studio.external.ts";
import { ART, ep, key, makeStory, RUN, settings } from "./fixtures.ts";
import {
  collectAndSelect,
  finishAfterScript,
  renderSucceeds,
  packageAndPublish,
  requestEpisode,
  writeForReview,
} from "./steps.ts";

it.effect("運用者が却下すると、Saga は中断される", () =>
  makeStory().story(
    ...requestEpisode(settings()),
    ...collectAndSelect(),
    ...writeForReview(1, null),
    Story.when(new RejectEpisode({ runId: RUN, reason: "材料不足", by: "op" })),
    // 中断された Saga の finalizer は MarkFailed を送るが、却下済みなので何も起きない。
    Story.then(ep, new EpisodeRejected({ attempt: 1, reason: "材料不足", by: "op" })),
    Story.saga(ProduceEpisode, key(1), { _tag: "Interrupted" }),
    Story.view(EpisodeStatus, ep, { status: "rejected", candidate: null, reason: "材料不足" }),
  ),
);

it.effect("レビュー期限が来たら、onTimeout=reject に従って却下する", () =>
  makeStory().story(
    Story.clock("2026-12-24T22:30:00Z"),
    ...requestEpisode(settings({ onTimeout: "reject" })),
    ...collectAndSelect(),
    ...writeForReview(1, null),
    Story.advance("119 minutes"),
    Story.then(ep),
    Story.advance("1 minute"),
    Story.then(ep, new EpisodeRejected({ attempt: 1, reason: "review timed out", by: "timeout" })),
    Story.saga(ProduceEpisode, key(1), { _tag: "Interrupted" }),
    Story.view(EpisodeStatus, ep, { status: "rejected", reason: "review timed out" }),
  ),
);

it.effect("onTimeout=approve なら、期限で自動承認して先に進む", () =>
  makeStory().story(
    Story.clock("2026-12-24T22:30:00Z"),
    ...requestEpisode(settings({ onTimeout: "approve" })),
    ...collectAndSelect(),
    ...writeForReview(1, null),
    Story.advance("120 minutes"),
    Story.then(
      ep,
      new ScriptApproved({ attempt: 1, revision: 1, by: "timeout" }),
      new StageCompleted({ attempt: 1, stage: "script", artifacts: ART.script(1) }),
    ),
    ...finishAfterScript(),
  ),
);

it.effect("承認したあとに期限が来ても何も起きない", () =>
  makeStory().story(
    Story.clock("2026-12-24T22:30:00Z"),
    ...requestEpisode(settings()),
    ...collectAndSelect(),
    ...writeForReview(1, null),
    Story.when(new ApproveScript({ runId: RUN, revision: 1, by: "op" })),
    Story.then(
      ep,
      new ScriptApproved({ attempt: 1, revision: 1, by: "op" }),
      new StageCompleted({ attempt: 1, stage: "script", artifacts: ART.script(1) }),
    ),
    // Saga がまだ進行中（Voice の途中）のうちに、レビューの期限が来る。
    Story.call(Studio.narrate, { runId: RUN }),
    Story.advance("120 minutes"),
    Story.then(ep),
    Story.succeed(Studio.narrate, { artifacts: ART.voice }),
    Story.then(ep, new StageCompleted({ attempt: 1, stage: "voice", artifacts: ART.voice })),
    Story.call(Studio.resolveVisuals, { runId: RUN }),
    Story.succeed(Studio.resolveVisuals, { artifacts: ART.resolveVisuals }),
    Story.then(
      ep,
      new StageCompleted({ attempt: 1, stage: "resolveVisuals", artifacts: ART.resolveVisuals }),
    ),
    ...renderSucceeds(1, 1),
    ...packageAndPublish(1),
  ),
);

it.effect("差し戻しの上限を超えると拒否され、運用者が却下する", () =>
  makeStory().story(
    ...requestEpisode(settings({ maxRevisions: 1 })),
    ...collectAndSelect(),
    ...writeForReview(1, null),
    Story.when(new RequestRevision({ runId: RUN, revision: 1, comment: "直して", by: "op" })),
    Story.then(ep, new RevisionRequested({ attempt: 1, revision: 1, comment: "直して", by: "op" })),
    Story.view(EpisodeStatus, ep, { status: "in-progress", revision: 2, candidate: null }),
    ...writeForReview(2, "直して"),
    Story.view(EpisodeStatus, ep, {
      status: "awaiting-review",
      revision: 2,
      candidate: ART.script(2),
    }),
    Story.when(new RequestRevision({ runId: RUN, revision: 2, comment: "もう一度", by: "op" })),
    Story.rejected(new RevisionLimitReached({ maxRevisions: 1 })),
    Story.when(new RejectEpisode({ runId: RUN, reason: "上限", by: "op" })),
    Story.then(ep, new EpisodeRejected({ attempt: 1, reason: "上限", by: "op" })),
    Story.saga(ProduceEpisode, key(1), { _tag: "Interrupted" }),
  ),
);

it.effect("古い revision の承認は拒否される", () =>
  makeStory().story(
    ...requestEpisode(settings()),
    ...collectAndSelect(),
    ...writeForReview(1, null),
    Story.when(new RequestRevision({ runId: RUN, revision: 1, comment: "直して", by: "op" })),
    Story.then(ep, new RevisionRequested({ attempt: 1, revision: 1, comment: "直して", by: "op" })),
    ...writeForReview(2, "直して"),
    Story.when(new ApproveScript({ runId: RUN, revision: 1, by: "op" })),
    Story.rejected(new StaleRevision({ current: 2 })),
    Story.when(new ApproveScript({ runId: RUN, revision: 2, by: "op" })),
    Story.then(
      ep,
      new ScriptApproved({ attempt: 1, revision: 2, by: "op" }),
      new StageCompleted({ attempt: 1, stage: "script", artifacts: ART.script(2) }),
    ),
    ...finishAfterScript(),
  ),
);
