import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";

/** 古い revision への操作。現在の revision を返す。 */
export class StaleRevision extends Domain.Rejection("StaleRevision", { current: Schema.Int }) {}
