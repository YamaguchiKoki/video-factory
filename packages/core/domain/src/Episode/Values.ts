import * as Schema from "effect/Schema";
import { Stage } from "./Stage.ts";

/** 対象期間。ISO-8601（UTC）の文字列。 */
export const Window = Schema.Struct({ from: Schema.String, to: Schema.String });
export type Window = typeof Window.Type;

/**
 * 成果物の名前から R2 キーへの対応。名前は run 内で一意にする
 * （例: `collect.items` → `runs/fx-daily:2026-12-24/collect/items.json`）。
 */
export const ArtifactMap = Schema.Record(Schema.String, Schema.String);
export type ArtifactMap = typeof ArtifactMap.Type;

/** 完了したステージとその成果物。 */
export const StageRecord = Schema.Struct({ stage: Stage, artifacts: ArtifactMap });
export type StageRecord = typeof StageRecord.Type;

/** 何が Episode を起動したか。 */
export const Trigger = Schema.Literals(["cron", "manual"]);
export type Trigger = typeof Trigger.Type;

/** 長時間ジョブの結果。失敗も結果として返す。 */
export const JobResult = Schema.Union([
  Schema.TaggedStruct("Succeeded", { artifacts: ArtifactMap }),
  Schema.TaggedStruct("Failed", { reason: Schema.String, transient: Schema.Boolean }),
]);
export type JobResult = typeof JobResult.Type;
