import * as Effect from "effect/Effect";
import { Activity, DurableDeferred } from "effect/workflow";
import { StageFailure } from "../../../External/StageFailure.rejection.ts";
import type { Studio } from "../../../External/Studio.external.ts";
import { StartJob } from "../../commands/StartJob.command.ts";
import type { JobResult } from "../../values/Values.ts";
import { jobDeferred } from "./deferreds.ts";
import { retryTransient, type Run } from "./run.ts";

/**
 * 描画ステージ。描画は長時間かかるので Saga の中では実行しない。外部に起動を頼んだら
 * すぐ戻り、完了の合図（`render#{jobAttempt}`）が届くまで眠る。
 *
 * 失敗が一時的なら、次の jobAttempt で起動し直す。起動そのものがリトライ後も一時的に
 * 失敗した場合も、その試行の失敗として扱う。設定の maxAttempts を超えたらあきらめる。
 */
export const renderVideo = (run: Run, studio: Effect.Success<typeof Studio>) =>
  Effect.gen(function* () {
    if (run.isDone("render")) return;
    run.enter("render");
    const { settings } = run.input;

    for (let jobAttempt = 1; ; jobAttempt++) {
      const result = yield* startAndWait(run, studio, jobAttempt);
      if (result._tag === "Succeeded") {
        yield* Activity.make({ name: "render", execute: run.record("render", result.artifacts) });
        run.keep(result.artifacts);
        return;
      }
      if (!result.transient || jobAttempt >= settings.render.maxAttempts) {
        return yield* new StageFailure({ reason: `render: ${result.reason}`, transient: false });
      }
    }
  });

/** 1回分の試行: 起動して、結果が届くまで眠る。起動できなければ失敗の結果を返す。 */
const startAndWait = (run: Run, studio: Effect.Success<typeof Studio>, jobAttempt: number) => {
  const { runId, attempt } = run.input;
  return Activity.make({
    name: `render-start#${jobAttempt}`,
    error: StageFailure,
    execute: Effect.gen(function* () {
      yield* run.episodes.send(new StartJob({ runId, attempt, job: "render", jobAttempt }));
      yield* retryTransient(
        studio.startRender({ ...run.args(), attempt, job: "render", jobAttempt }),
      );
    }),
  }).pipe(
    Effect.as(null),
    // 一時的な失敗は値として受け取り、この試行の失敗にする。
    Effect.catchTag("StageFailure", (failure) =>
      failure.transient ? Effect.succeed(failure) : Effect.fail(failure),
    ),
    Effect.flatMap((startFailure) =>
      startFailure === null
        ? DurableDeferred.await(jobDeferred("render", jobAttempt))
        : Effect.succeed<JobResult>({
            _tag: "Failed",
            reason: `start: ${startFailure.reason}`,
            transient: true,
          }),
    ),
  );
};
