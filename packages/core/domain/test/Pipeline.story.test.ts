import { Story } from "@alchemy.run/domain/Story";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ApproveScript } from "../src/Episode/ApproveScript.command.ts";
import { StageCompleted } from "../src/Episode/RecordStageCompleted.command.ts";
import { RequestRevision, RevisionRequested } from "../src/Episode/RequestRevision.command.ts";
import { ScriptApproved } from "../src/Episode/SharedEvents.ts";
import { Newsroom } from "../src/Production/Newsroom.external.ts";
import { ART, ep, makeStory, RUN, settings } from "./fixtures.ts";
import { collectAndSelect, finishAfterScript, requestEpisode, writeForReview } from "./steps.ts";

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
