import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Activity, DurableDeferred } from "effect/workflow";
import type { Channel } from "../../../External/Channel.external.ts";
import { StageFailure } from "../../../External/StageFailure.rejection.ts";
import { BeginPublish } from "../../commands/BeginPublish.command.ts";
import { RecordPublished } from "../../commands/RecordPublished.command.ts";
import { SubmitForPublish } from "../../commands/SubmitForPublish.command.ts";
import { PublishApproval } from "./deferreds.ts";
import { retryTransient, type Run } from "./run.ts";

/**
 * 公開ステージ。公開ゲートが ON なら承認を待ち、却下されていないことを Episode に
 * 確かめてから1度だけ公開し、結果を記録する。
 *
 * 却下は Saga の中断で伝わるが、中断が届くのは次に眠る地点に来たときだけ。そのため
 * package の処理中に却下されると、中断が届かないまま公開まで進みうる。公開の直前に
 * BeginPublish で Episode に尋ね、却下が先に記録されていれば公開せずに終える。
 */
export const publishUnlessRejected = (run: Run, channel: Effect.Success<typeof Channel>) =>
  Effect.gen(function* () {
    run.enter("publish");
    const { runId, attempt, settings } = run.input;

    if (settings.publishGate) {
      yield* Activity.make({
        name: "submit-publish",
        execute: run.episodes.send(new SubmitForPublish({ runId, attempt })),
      });
      yield* DurableDeferred.await(PublishApproval);
    }

    const mayPublish = yield* Activity.make({
      name: "begin-publish",
      success: Schema.Boolean,
      execute: run.episodes
        .send(new BeginPublish({ runId, attempt }))
        .pipe(Effect.map((receipt) => receipt.events.some((e) => e._tag === "PublishStarted"))),
    });
    // 却下・失敗済みなら Episode はもう終わっている。公開せずに run を終える。
    if (!mayPublish) return;

    const published = yield* Activity.make({
      name: "publish",
      success: Schema.Struct({ videoIds: Schema.Array(Schema.String) }),
      error: StageFailure,
      execute: retryTransient(channel.publish(run.args())).pipe(
        Effect.map((result) => ({ videoIds: result.videoIds })),
      ),
    });
    yield* Activity.make({
      name: "record-published",
      execute: run.episodes.send(
        new RecordPublished({ runId, attempt, videoIds: published.videoIds }),
      ),
    });
  });
