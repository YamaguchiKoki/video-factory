import * as Schema from "effect/Schema";

/** パイプラインのステージ（実行順）。 */
export const STAGES = [
  "collect",
  "select",
  "script",
  "voice",
  "resolveVisuals",
  "render",
  "package",
  "publish",
] as const;

export const Stage = Schema.Literals(STAGES);
export type Stage = typeof Stage.Type;

/** `stage` より前のステージ。再開時に再利用してよい範囲。 */
export const stagesBefore = (stage: Stage): ReadonlyArray<Stage> =>
  STAGES.slice(0, STAGES.indexOf(stage));

/** `stage` の次のステージ。最後なら null。 */
export const nextStage = (stage: Stage): Stage | null => STAGES[STAGES.indexOf(stage) + 1] ?? null;
