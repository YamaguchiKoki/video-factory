import * as Domain from "@alchemy.run/domain";
import { VideoFactory } from "../VideoFactory.model.ts";

/** ジョブのコールバック用。Worker が署名トークンを検証してから、in-process で呼ぶ。 */
export class JobsApi extends Domain.Api(
  "JobsApi",
  { model: VideoFactory, commands: ["RecordJobResult"], views: [], streams: [], queries: [] },
  { description: "長時間ジョブの結果の記録。" },
) {}
