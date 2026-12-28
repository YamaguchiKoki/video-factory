import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RunId } from "../aggregate/Episode.id.ts";

/** 公開してよいと Episode が判断した。Saga はこれを見てから Channel.publish を呼ぶ。 */
export class PublishStarted extends Domain.Event("PublishStarted", {
  attempt: Schema.Int,
}) {}

export class BeginPublish extends Domain.Command(
  "BeginPublish",
  { input: { runId: RunId, attempt: Schema.Int }, events: [PublishStarted] },
  {
    description:
      "Saga が公開の直前に、まだ公開してよいかを Episode に確かめる。却下・失敗・別の試行なら何もしない。",
  },
) {}
