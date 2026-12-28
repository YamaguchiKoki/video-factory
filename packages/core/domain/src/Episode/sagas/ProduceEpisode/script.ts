import * as Effect from "effect/Effect";
import { Activity, DurableDeferred } from "effect/workflow";
import type { Newsroom } from "../../../External/Newsroom.external.ts";
import { StageFailure } from "../../../External/StageFailure.rejection.ts";
import { SubmitForReview } from "../../commands/SubmitForReview.command.ts";
import { ArtifactMap } from "../../values/Values.ts";
import { reviewDeferred } from "./deferreds.ts";
import { retryTransient, type Run } from "./run.ts";

/**
 * 台本ステージ。台本を書き、レビューで承認されるまで書き直す。
 *
 * 1周ごとに revision が1つ上がり、Activity と待ち合わせ地点の名前もそれに合わせて変わる
 * （`script#1` → `submit#1` → `review#1`、差し戻されたら `script#2` …）。
 * レビューゲートが OFF なら、最初の台本をそのまま確定する。
 */
export const writeReviewedScript = (run: Run, newsroom: Effect.Success<typeof Newsroom>) =>
  Effect.gen(function* () {
    if (run.isDone("script")) return;
    run.enter("script");
    const { runId, attempt, settings } = run.input;

    let revision = run.input.revision;
    let feedback: string | null = null;
    let approved: ArtifactMap | undefined;
    while (approved === undefined) {
      // 台本を書く。
      const candidate = yield* Activity.make({
        name: `script#${revision}`,
        success: ArtifactMap,
        error: StageFailure,
        execute: retryTransient(newsroom.write({ ...run.args(), revision, feedback })).pipe(
          Effect.map((result) => result.artifacts),
        ),
      });
      if (!settings.review.gate) {
        approved = candidate;
        break;
      }
      // レビューに出し、結果が届くまで眠る。
      yield* Activity.make({
        name: `submit#${revision}`,
        execute: run.episodes.send(new SubmitForReview({ runId, attempt, revision, candidate })),
      });
      const decision = yield* DurableDeferred.await(reviewDeferred(revision));
      if (decision._tag === "Approved") {
        approved = candidate;
      } else {
        feedback = decision.comment;
        revision += 1;
      }
    }

    const script = approved;
    yield* Activity.make({ name: "script", execute: run.record("script", script) });
    run.keep(script);
  });
