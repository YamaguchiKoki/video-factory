import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { Activity, Workflow } from "effect/workflow";
import { StageFailure } from "../../../External/StageFailure.rejection.ts";
import type { Episode } from "../../aggregate/Episode.aggregate.ts";
import { MarkFailed } from "../../commands/MarkFailed.command.ts";
import { RecordStageCompleted } from "../../commands/RecordStageCompleted.command.ts";
import { type Stage, STAGES } from "../../values/Stage.ts";
import { ArtifactMap } from "../../values/Values.ts";
import type { ProduceEpisodeRun } from "./ProduceEpisode.saga.ts";

export type Episodes = Effect.Success<typeof Episode>;

/** 一時的な失敗（transient）なら、あと2回までやり直す。 */
export const retryTransient = <A, R>(effect: Effect.Effect<A, StageFailure, R>) =>
  effect.pipe(Effect.retry({ times: 2, while: (failure) => failure.transient }));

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

/**
 * 1回の実行（run）の準備をする。
 *
 * run は次の2つを持ち、書き換えはこのファイルの関数だけが行う。
 * - 今どのステージにいるか（失敗したとき、どこで落ちたかを記録するため）
 * - これまでの成果物（後のステージに inputs として渡す）
 *
 * あわせて、run が成功以外で終わったら Episode に MarkFailed を送る後始末を登録する。
 */
export const startRun = (input: ProduceEpisodeRun, episodes: Episodes) =>
  Effect.gen(function* () {
    const { runId, packId, window, attempt } = input;
    // 再試行（attempt 2 以降）では、前の試行で終わったステージの成果物を受け継ぐ。
    const done = new Map(input.completed.map((record) => [record.stage, record.artifacts]));
    let current: Stage = STAGES.find((stage) => !done.has(stage)) ?? "publish";
    let artifacts: ArtifactMap = Object.assign({}, ...input.completed.map((r) => r.artifacts));

    // 最初に登録するので最後に走る（try/finally の finally にあたる）。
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

    /** 外部システムに渡す共通の引数。inputs はこれまでの成果物すべて。 */
    const args = () => ({ runId, packId, window, inputs: artifacts });

    /** これからこのステージを実行する。 */
    const enter = (stage: Stage) => {
      current = stage;
    };

    /** ステージの成果物を溜める。 */
    const keep = (more: ArtifactMap) => {
      artifacts = { ...artifacts, ...more };
    };

    /** Episode にステージの完了を報告する。 */
    const record = (stage: Stage, result: ArtifactMap) =>
      episodes.send(new RecordStageCompleted({ runId, attempt, stage, artifacts: result }));

    /**
     * 1ステージの基本形: 前の試行で終わっていれば飛ばす。そうでなければ外部システムを呼び、
     * 完了を報告し、成果物を溜める。呼び出しと報告は1つの Activity にまとめる。
     */
    const stage = <R>(
      name: Stage,
      call: (
        stageArgs: ReturnType<typeof args>,
      ) => Effect.Effect<{ readonly artifacts: ArtifactMap }, StageFailure, R>,
    ) =>
      Effect.gen(function* () {
        const prior = done.get(name);
        if (prior !== undefined) return prior;
        enter(name);
        const result = yield* Activity.make({
          name,
          success: ArtifactMap,
          error: StageFailure,
          execute: Effect.gen(function* () {
            const { artifacts: produced } = yield* retryTransient(call(args()));
            yield* record(name, produced);
            return produced;
          }),
        });
        keep(result);
        return result;
      });

    return {
      input,
      episodes,
      /** 前の試行で終わっているか。 */
      isDone: (name: Stage) => done.has(name),
      enter,
      args,
      keep,
      record,
      stage,
    };
  });

export type Run = Effect.Success<ReturnType<typeof startRun>>;
