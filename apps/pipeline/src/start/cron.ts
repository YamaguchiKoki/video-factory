import * as Cloudflare from "@alchemy.run/cloudflare";
import { OperatorApi } from "@vf/domain/api/OperatorApi.api";
import type { RequestEpisode } from "@vf/domain/Episode/commands/RequestEpisode.command";
import type { GenrePack } from "@vf/domain/Pack/GenrePack";
import { planEpisodeStart } from "@vf/domain/Schedule/planEpisodeStart";
import * as Effect from "effect/Effect";
import { packs as registeredPacks } from "../pipeline/packs.ts";
import { type StartOptions, settingsFor } from "./autoPublish.ts";

export type RequestInput = ConstructorParameters<typeof RequestEpisode>[0];

/** いま開始すべきなら、そのパックの RequestEpisode 入力。でなければ null。 */
export const planRequest = (
  now: Date,
  pack: GenrePack,
  options: StartOptions,
): RequestInput | null => {
  const plan = planEpisodeStart(now, pack);
  return plan === null
    ? null
    : {
        runId: plan.runId,
        packId: pack.id,
        window: plan.window,
        settings: settingsFor(pack, options),
        trigger: "cron",
      };
};

/**
 * パックごとに計画して `send` を実行する。cron は30分おきに呼ぶ。
 * 計画（例外を含む）も送信（defect を含む）もパック単位で受け止め、ログに出して残りを続ける。
 */
export const requestPlanned = <E, R>(
  now: Date,
  packs: ReadonlyArray<GenrePack>,
  options: StartOptions,
  send: (input: RequestInput) => Effect.Effect<unknown, E, R>,
): Effect.Effect<void, never, R> =>
  Effect.forEach(
    packs,
    (pack) =>
      Effect.suspend(() => {
        const input = planRequest(now, pack, options);
        return input === null ? Effect.void : send(input);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logError(`cron failed to request pack ${pack.id}`, cause),
        ),
      ),
    { discard: true },
  );

/**
 * 30分おき: 開始すべき Episode を起動する（同じ runId は AlreadyRequested で冪等）。
 * Worker の init の中で yield する。alchemy の listen は登録時の context を捕まえて各回の実行に
 * 渡すので、init に provide した PipelineLive の Model.Internals を in-process のクライアントが使える。
 * `options` は init で読んだ値（{@link StartOptions}）。
 */
export const registerCron = (options: StartOptions) =>
  Cloudflare.Workers.cron("*/30 * * * *", (controller) =>
    Effect.gen(function* () {
      const client = yield* OperatorApi.clientInProcess;
      // パックごとに計画と送信の失敗を受け止め、1つの失敗で残りのパックを飛ばさない。
      yield* requestPlanned(new Date(controller.scheduledTime), registeredPacks, options, (input) =>
        client.RequestEpisode(input).pipe(
          Effect.tap(() => Effect.logInfo(`requested ${input.runId}`)),
          Effect.catchTag("AlreadyRequested", () => Effect.void),
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.catchCause((cause) => Effect.logError("cron failed", cause)),
    ),
  );
