import * as Domain from "@alchemy.run/domain";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { Activity, DurableDeferred, Workflow } from "effect/workflow";
import { Channel } from "../../External/Channel.external.ts";
import { Newsroom } from "../../External/Newsroom.external.ts";
import { StageFailure } from "../../External/StageFailure.rejection.ts";
import { Studio } from "../../External/Studio.external.ts";
import { BeginPublish } from "../commands/BeginPublish.command.ts";
import { Episode } from "../aggregate/Episode.aggregate.ts";
import { PackId, RunId, SagaKey } from "../aggregate/Episode.id.ts";
import { EpisodeSettings } from "../values/EpisodeSettings.ts";
import { MarkFailed } from "../commands/MarkFailed.command.ts";
import { RecordPublished } from "../commands/RecordPublished.command.ts";
import { RecordStageCompleted } from "../commands/RecordStageCompleted.command.ts";
import { type Stage, STAGES } from "../values/Stage.ts";
import { StartJob } from "../commands/StartJob.command.ts";
import { SubmitForPublish } from "../commands/SubmitForPublish.command.ts";
import { SubmitForReview } from "../commands/SubmitForReview.command.ts";
import { ArtifactMap, JobResult, StageRecord, Window } from "../values/Values.ts";

/** レビューの結果。却下は Saga の中断（interrupt）で伝えるので、ここには含めない。 */
export const ReviewDecision = Schema.Union([
  Schema.TaggedStruct("Approved", {}),
  Schema.TaggedStruct("Revise", { comment: Schema.String }),
]);

/** revision ごとに別の Deferred にする（同じ名前だと、完了済みの値が返るだけになる）。 */
export const reviewDeferred = (revision: number) =>
  DurableDeferred.make(`review#${revision}`, { success: ReviewDecision });

/** ジョブの試行ごとに別の Deferred にする。 */
export const jobDeferred = (job: string, jobAttempt: number) =>
  DurableDeferred.make(`${job}#${jobAttempt}`, { success: JobResult });

export const PublishApproval = DurableDeferred.make("publish", {
  success: Schema.Literal("approved"),
});

/**
 * 1本の動画を作る工程表。キーは `{runId}#{attempt}`。再開時は、Episode が記録した
 * 完了済みステージ（completed）の成果物を再利用して飛ばす。
 */
export class ProduceEpisode extends Domain.Saga(
  "ProduceEpisode",
  {
    key: SagaKey,
    input: {
      runId: RunId,
      packId: PackId,
      window: Window,
      settings: EpisodeSettings,
      attempt: Schema.Int,
      revision: Schema.Int,
      completed: Schema.Array(StageRecord),
    },
    rejects: [StageFailure],
  },
  { description: "収集から公開までを1ステップずつ進める。失敗したら Episode に記録する。" },
) {}

/** run が受け取る値（キーと input）。toLayer は handler の引数に型を付けないので明示する。 */
type ProduceEpisodeRun = typeof ProduceEpisode.workflow.payloadSchema.Type;

/** Episode に記録する失敗の理由。"interrupted" は中断だけで終わったときに限る。 */
const reasonOf = (cause: Cause.Cause<unknown>): string => {
  const failure = cause.reasons.find(Cause.isFailReason);
  if (failure !== undefined) {
    const error = failure.error as { readonly _tag?: string };
    return error?._tag === "StageFailure"
      ? (error as StageFailure).reason
      : `failed: ${error?._tag ?? String(failure.error)}`;
  }
  const defect = cause.reasons.find(Cause.isDieReason);
  if (defect !== undefined) {
    return `defect: ${defect.defect instanceof Error ? defect.defect.message : String(defect.defect)}`;
  }
  return "interrupted";
};

const retryTransient = <A, R>(effect: Effect.Effect<A, StageFailure, R>) =>
  effect.pipe(Effect.retry({ times: 2, while: (failure) => failure.transient }));

export const ProduceEpisodeLive = ProduceEpisode.toLayer(
  Effect.gen(function* () {
    const episodes = yield* Episode;
    const newsroom = yield* Newsroom;
    const studio = yield* Studio;
    const channel = yield* Channel;

    return Effect.fn(function* (input: ProduceEpisodeRun) {
      const { runId, packId, window, settings, attempt } = input;
      const done = new Map(input.completed.map((record) => [record.stage, record.artifacts]));
      let current: Stage = STAGES.find((stage) => !done.has(stage)) ?? "publish";
      let acc: ArtifactMap = Object.assign({}, ...input.completed.map((r) => r.artifacts));

      // 最初に登録するので最後に走る: 失敗・中断を Episode に記録する。
      yield* Workflow.addFinalizer((exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : Activity.make({
              name: "record-failure",
              execute: episodes.send(
                new MarkFailed({ runId, attempt, stage: current, reason: reasonOf(exit.cause) }),
              ),
            }).pipe(Effect.orDie),
      );

      const args = () => ({ runId, packId, window, inputs: acc });
      const record = (stage: Stage, artifacts: ArtifactMap) =>
        episodes.send(new RecordStageCompleted({ runId, attempt, stage, artifacts }));

      /** 1ステージを実行する（完了済みなら飛ばす）。外部呼び出しと記録を1ステップで行う。 */
      const runStage = <R>(
        stage: Stage,
        call: () => Effect.Effect<{ readonly artifacts: ArtifactMap }, StageFailure, R>,
      ) =>
        Effect.gen(function* () {
          const prior = done.get(stage);
          if (prior !== undefined) return prior;
          current = stage;
          const artifacts = yield* Activity.make({
            name: stage,
            success: ArtifactMap,
            error: StageFailure,
            execute: Effect.gen(function* () {
              const result = yield* retryTransient(call());
              yield* record(stage, result.artifacts);
              return result.artifacts;
            }),
          });
          acc = { ...acc, ...artifacts };
          return artifacts;
        });

      yield* runStage("collect", () => newsroom.collect(args()));
      yield* runStage("select", () => newsroom.select(args()));

      // Script: レビューのループ（revision ごとに別のステップと Deferred）。
      if (!done.has("script")) {
        current = "script";
        let revision = input.revision;
        let feedback: string | null = null;
        let approved: ArtifactMap | undefined;
        while (approved === undefined) {
          const candidate = yield* Activity.make({
            name: `script#${revision}`,
            success: ArtifactMap,
            error: StageFailure,
            execute: retryTransient(newsroom.write({ ...args(), revision, feedback })).pipe(
              Effect.map((result) => result.artifacts),
            ),
          });
          if (!settings.review.gate) {
            approved = candidate;
            break;
          }
          yield* Activity.make({
            name: `submit#${revision}`,
            execute: episodes.send(new SubmitForReview({ runId, attempt, revision, candidate })),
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
        yield* Activity.make({ name: "script", execute: record("script", script) });
        acc = { ...acc, ...script };
      }

      yield* runStage("voice", () => studio.narrate(args()));
      yield* runStage("resolveVisuals", () => studio.resolveVisuals(args()));

      // Render: 長時間ジョブ。起動して返り、結果を Deferred で待つ。
      if (!done.has("render")) {
        current = "render";
        for (let jobAttempt = 1; ; jobAttempt++) {
          // 起動がリトライ後も一時的に失敗したら、その試行は失敗として次の jobAttempt に進む。
          const startFailure = yield* Activity.make({
            name: `render-start#${jobAttempt}`,
            error: StageFailure,
            execute: Effect.gen(function* () {
              yield* episodes.send(new StartJob({ runId, attempt, job: "render", jobAttempt }));
              yield* retryTransient(
                studio.startRender({ ...args(), attempt, job: "render", jobAttempt }),
              );
            }),
          }).pipe(
            Effect.as(null),
            Effect.catchTag("StageFailure", (failure) =>
              failure.transient ? Effect.succeed(failure) : Effect.fail(failure),
            ),
          );
          const result: JobResult =
            startFailure === null
              ? yield* DurableDeferred.await(jobDeferred("render", jobAttempt))
              : { _tag: "Failed", reason: `start: ${startFailure.reason}`, transient: true };
          if (result._tag === "Succeeded") {
            yield* Activity.make({ name: "render", execute: record("render", result.artifacts) });
            acc = { ...acc, ...result.artifacts };
            break;
          }
          if (!result.transient || jobAttempt >= settings.render.maxAttempts) {
            return yield* new StageFailure({
              reason: `render: ${result.reason}`,
              transient: false,
            });
          }
        }
      }

      yield* runStage("package", () => studio.package(args()));

      // Publish: 任意の PublishGate のあと、1度だけ公開して記録する。
      current = "publish";
      if (settings.publishGate) {
        yield* Activity.make({
          name: "submit-publish",
          execute: episodes.send(new SubmitForPublish({ runId, attempt })),
        });
        yield* DurableDeferred.await(PublishApproval);
      }
      // 中断は次の待ちまで届かないので、公開の直前に Episode に確かめる（却下との競合）。
      const mayPublish = yield* Activity.make({
        name: "begin-publish",
        success: Schema.Boolean,
        execute: episodes
          .send(new BeginPublish({ runId, attempt }))
          .pipe(Effect.map((receipt) => receipt.events.some((e) => e._tag === "PublishStarted"))),
      });
      // 却下・失敗済みなら Episode はもう終わっている。公開せずに run を終える。
      if (!mayPublish) return;
      const published = yield* Activity.make({
        name: "publish",
        success: Schema.Struct({ videoIds: Schema.Array(Schema.String) }),
        error: StageFailure,
        execute: retryTransient(channel.publish(args())).pipe(
          Effect.map((result) => ({ videoIds: result.videoIds })),
        ),
      });
      yield* Activity.make({
        name: "record-published",
        execute: episodes.send(
          new RecordPublished({ runId, attempt, videoIds: published.videoIds }),
        ),
      });
    });
  }),
);
