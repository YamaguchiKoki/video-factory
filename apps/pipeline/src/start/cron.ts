import type { RequestEpisode } from "@vf/domain/Episode/commands/RequestEpisode.command";
import type { GenrePack } from "@vf/domain/Pack/GenrePack";
import { planEpisodeStart } from "@vf/domain/Schedule/planEpisodeStart";
import * as Effect from "effect/Effect";

export type RequestInput = ConstructorParameters<typeof RequestEpisode>[0];

/** いま開始すべきなら、そのパックの RequestEpisode 入力。でなければ null。 */
export const planRequest = (now: Date, pack: GenrePack): RequestInput | null => {
  const plan = planEpisodeStart(now, pack);
  return plan === null
    ? null
    : {
        runId: plan.runId,
        packId: pack.id,
        window: plan.window,
        settings: pack.settings,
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
  send: (input: RequestInput) => Effect.Effect<unknown, E, R>,
): Effect.Effect<void, never, R> =>
  Effect.forEach(
    packs,
    (pack) =>
      Effect.suspend(() => {
        const input = planRequest(now, pack);
        return input === null ? Effect.void : send(input);
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logError(`cron failed to request pack ${pack.id}`, cause),
        ),
      ),
    { discard: true },
  );
