import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Channel } from "../../../External/Channel.external.ts";
import { Newsroom } from "../../../External/Newsroom.external.ts";
import { StageFailure } from "../../../External/StageFailure.rejection.ts";
import { Studio } from "../../../External/Studio.external.ts";
import { Episode } from "../../aggregate/Episode.aggregate.ts";
import { PackId, RunId, SagaKey } from "../../aggregate/Episode.id.ts";
import { EpisodeSettings } from "../../values/EpisodeSettings.ts";
import { StageRecord, Window } from "../../values/Values.ts";
import { publishUnlessRejected } from "./publish.ts";
import { renderVideo } from "./render.ts";
import { startRun } from "./run.ts";
import { writeReviewedScript } from "./script.ts";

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
export type ProduceEpisodeRun = typeof ProduceEpisode.workflow.payloadSchema.Type;

/**
 * 工程の順番。各段階の中身は同じフォルダのファイルにある:
 * run.ts（準備と1ステージの基本形）、script.ts、render.ts、publish.ts、deferreds.ts。
 */
export const ProduceEpisodeLive = ProduceEpisode.toLayer(
  Effect.gen(function* () {
    const episodes = yield* Episode;
    const newsroom = yield* Newsroom;
    const studio = yield* Studio;
    const channel = yield* Channel;

    return Effect.fn(function* (input: ProduceEpisodeRun) {
      const run = yield* startRun(input, episodes);

      yield* run.stage("collect", newsroom.collect);
      yield* run.stage("select", newsroom.select);
      yield* writeReviewedScript(run, newsroom);
      yield* run.stage("voice", studio.narrate);
      yield* run.stage("resolveVisuals", studio.resolveVisuals);
      yield* renderVideo(run, studio);
      yield* run.stage("package", studio.package);
      yield* publishUnlessRejected(run, channel);
    });
  }),
);
