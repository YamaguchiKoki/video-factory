import type { RequestEpisode } from "@vf/domain/Episode/RequestEpisode.command";
import * as Effect from "effect/Effect";
import { planEpisodeStart } from "@vf/domain/Schedule/planEpisodeStart";
import { packs } from "./packs.ts";

export type RequestInput = ConstructorParameters<typeof RequestEpisode>[0];

/** いま開始すべき Episode の RequestEpisode 入力。cron は30分おきに呼ぶ。 */
export const plannedRequests = (now: Date): ReadonlyArray<RequestInput> =>
  packs.flatMap((pack) => {
    const plan = planEpisodeStart(now, pack);
    return plan === null
      ? []
      : [
          {
            runId: plan.runId,
            packId: pack.id,
            window: plan.window,
            settings: pack.settings,
            trigger: "cron" as const,
          },
        ];
  });

/**
 * 入力ごとに `send` を実行する。1つの失敗（defect を含む）はログに出して、残りを続ける。
 */
export const requestEach = <I extends { readonly runId: string }, E, R>(
  inputs: ReadonlyArray<I>,
  send: (input: I) => Effect.Effect<unknown, E, R>,
): Effect.Effect<void, never, R> =>
  Effect.forEach(
    inputs,
    (input) =>
      send(input).pipe(
        Effect.catchCause((cause) =>
          Effect.logError(`cron failed to request ${input.runId}`, cause),
        ),
      ),
    { discard: true },
  );
