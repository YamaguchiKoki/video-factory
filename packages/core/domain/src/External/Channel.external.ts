import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { StageArgs } from "./Newsroom.external.ts";
import { StageFailure } from "./StageFailure.rejection.ts";
import { ArtifactMap } from "../Episode/values/Values.ts";

export class Channel extends Domain.ExternalSystem(
  "Channel",
  {
    /** runId について冪等であること（同じ runId で2本上げない）。 */
    publish: {
      args: StageArgs,
      success: { artifacts: ArtifactMap, videoIds: Schema.Array(Schema.String) },
      error: StageFailure,
    },
  },
  { description: "動画の公開（予約投稿）。" },
) {}
