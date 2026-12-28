import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { StageArgs, StageResult } from "./Newsroom.external.ts";
import { StageFailure } from "./StageFailure.rejection.ts";

export class Studio extends Domain.ExternalSystem(
  "Studio",
  {
    narrate: { args: StageArgs, success: StageResult, error: StageFailure },
    resolveVisuals: { args: StageArgs, success: StageResult, error: StageFailure },
    /** ジョブを起動して即座に返る。結果は RecordJobResult で届く。 */
    startRender: {
      args: { ...StageArgs, attempt: Schema.Int, job: Schema.String, jobAttempt: Schema.Int },
      success: {},
      error: StageFailure,
    },
    package: { args: StageArgs, success: StageResult, error: StageFailure },
  },
  { description: "音声、ビジュアルの解決、レンダリング、メタデータとサムネイル。" },
) {}
