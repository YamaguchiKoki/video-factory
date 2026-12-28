import * as Schema from "effect/Schema";

/** 1本の動画制作を表す id: `{packId}:{取引日}`。同じ取引日の Episode は1つだけ。 */
export const RunId = Schema.String.pipe(Schema.brand("RunId"));
export type RunId = typeof RunId.Type;

/** ジャンルパックの id（例: `fx-daily`）。 */
export const PackId = Schema.String.pipe(Schema.brand("PackId"));
export type PackId = typeof PackId.Type;

/** ProduceEpisode Saga の run を表すキー: `{runId}#{attempt}`。 */
export const SagaKey = Schema.String.pipe(Schema.brand("ProduceEpisodeKey"));
export type SagaKey = typeof SagaKey.Type;

export const runIdOf = (packId: PackId, tradingDate: string): RunId =>
  RunId.make(`${packId}:${tradingDate}`);

export const sagaKeyOf = (runId: RunId, attempt: number): SagaKey =>
  SagaKey.make(`${runId}#${attempt}`);
