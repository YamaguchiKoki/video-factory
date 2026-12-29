import { ArtifactStore } from "@vf/adapters/ArtifactStore";
import { signJobToken } from "@vf/adapters/JobToken";
import type { RunId } from "@vf/domain/Episode/aggregate/Episode.id";
import { Channel } from "@vf/domain/External/Channel.external";
import { Newsroom } from "@vf/domain/External/Newsroom.external";
import { Studio } from "@vf/domain/External/Studio.external";
import { UserFacingError } from "alchemy/UserFacingError";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { JobSecret } from "../inbound/jobs/JobSecret.ts";

/**
 * stub を配線してよい stage か。`dev`（Task 13 の配備）と、`alchemy dev` の既定 `dev_${USER}` だけ。
 * Studio と Channel の本物のアダプタ（サブプロジェクト3〜5）に置き換えるまで、ほかの stage への配備は alchemy.run.ts で止める。
 */
export const stubsAllowedOn = (stage: string): boolean =>
  stage === "dev" || stage.startsWith("dev_");

/** stub のまま dev 以外へ配備しようとした。alchemy の CLI は `message` を1行のエラーとして表示する。 */
export class StubStageNotAllowed extends Data.TaggedError("StubStageNotAllowed")<{
  readonly stage: string;
}> {
  readonly [UserFacingError] = true;
  override get message(): string {
    return (
      `stage "${this.stage}" への配備は止めている: pipeline はまだ Studio と Channel に stub のステージを配線している。` +
      "dev（--stage dev、または alchemy dev の既定 dev_${USER}）だけに配備できる。"
    );
  }
}

/** コールバック用トークンの有効期間（秒）。 */
const CALLBACK_TOKEN_TTL_SECONDS = 2 * 60 * 60;

/**
 * プレースホルダの成果物を R2 に書き、成果物の対応を返す（サブプロジェクト1の dev 用）。
 * `collect.items` は `runs/<runId>/collect/items.json` に置く。
 */
const placeholderWith =
  (store: ArtifactStore["Service"]) =>
  (runId: RunId, name: string, payload: Record<string, unknown> = {}) => {
    const key = `runs/${runId}/${name.replace(".", "/")}.json`;
    return store
      .putText(key, JSON.stringify({ stub: true, ...payload }), "application/json")
      .pipe(Effect.as({ artifacts: { [name]: key } }));
  };

export const StubNewsroom = Newsroom.toLayer(
  Effect.gen(function* () {
    const put = placeholderWith(yield* ArtifactStore);
    return {
      collect: ({ runId, window }) => put(runId, "collect.items", { window }),
      select: ({ runId }) => put(runId, "select.topics"),
      write: ({ runId, revision, feedback }) => put(runId, `script.r${revision}`, { feedback }),
    };
  }),
);

export const StubStudio = Studio.toLayer(
  Effect.gen(function* () {
    const put = placeholderWith(yield* ArtifactStore);
    const secret = yield* JobSecret;
    return {
      narrate: ({ runId }) => put(runId, "voice.narration"),
      resolveVisuals: ({ runId }) => put(runId, "visuals.resolved"),
      // 本物のコンテナの代わりに、コールバックに使うトークンをログに出す（dev の E2E で手動で叩く）。
      // dev 専用: トークンは結果を記録できる資格情報なので、本物のコンテナに置き換えるとき
      // （サブプロジェクト4）にこのログは必ず消す。
      startRender: ({ runId, attempt, job, jobAttempt }) =>
        signJobToken(Redacted.value(secret), {
          runId,
          attempt,
          job,
          jobAttempt,
          exp: Math.floor(Date.now() / 1000) + CALLBACK_TOKEN_TTL_SECONDS,
        }).pipe(
          // 秘密鍵は初期化で検証済み。ここで失敗するのは設定の誤りなので defect にする。
          Effect.orDie,
          Effect.tap((token) =>
            Effect.logInfo(`[stub render] callback token: ${token}`).pipe(
              Effect.annotateLogs({ runId, job, jobAttempt }),
            ),
          ),
          Effect.as({}),
        ),
      package: ({ runId }) => put(runId, "package.metadata"),
    };
  }),
);

export const StubChannel = Channel.toLayer(
  Effect.gen(function* () {
    const put = placeholderWith(yield* ArtifactStore);
    return {
      publish: ({ runId }) =>
        put(runId, "publish.result").pipe(
          Effect.map(({ artifacts }) => ({ artifacts, videoIds: [`stub-${runId}`] })),
        ),
    };
  }),
);

export const StubStages = Layer.mergeAll(StubNewsroom, StubStudio, StubChannel);
