import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** ステージの失敗。transient なら同じステップ内でリトライする。 */
export class StageFailure extends Domain.Rejection("StageFailure", {
  reason: Schema.String,
  transient: Schema.Boolean,
}) {}
