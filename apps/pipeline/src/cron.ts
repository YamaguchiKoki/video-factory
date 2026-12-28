import type { RequestEpisode } from "@vf/domain/Episode/RequestEpisode.command";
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
