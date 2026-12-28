import * as Cloudflare from "@alchemy.run/cloudflare";
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare";
import PipelineWorker from "@vf/pipeline/PipelineWorker";
import { stubsAllowedOn } from "@vf/pipeline/StubStages";
import * as Alchemy from "alchemy";
import { Stage } from "alchemy/Stage";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export default Alchemy.Stack(
  "VideoFactory",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), DomainCloudflare.providers()),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    // PipelineWorker は stage にかかわらず stub のステージ（StubStages）を配線する。stub は動画を
    // 作らず、コールバック用のトークンをログに出す。本物のアダプタに置き換えるまで、dev 以外の
    // stage（`prod`、`alchemy deploy` の既定 `live_${USER}` など）への配備はここで止める。
    // destroy はスタックのプログラムを実行しないので、この検査に止められない。
    const stage = yield* Stage;
    if (!stubsAllowedOn(stage)) {
      return yield* Effect.die(
        new Error(
          `stage "${stage}" への配備は止めている: pipeline はまだ stub のステージを配線している。` +
            `dev（--stage dev、または alchemy dev の既定 dev_\${USER}）だけに配備できる。`,
        ),
      );
    }
    const pipeline = yield* PipelineWorker;
    return { url: pipeline.url.as<string>(), crons: pipeline.crons };
  }),
);
