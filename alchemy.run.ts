import * as Cloudflare from "@alchemy.run/cloudflare";
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare";
import PipelineWorker from "@vf/pipeline/PipelineWorker";
import { StubStageNotAllowed, stubsAllowedOn } from "@vf/pipeline/outbound/StubStages";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { defaultProviderMode, type ProviderMode } from "alchemy/ProviderMode";
import { Stage } from "alchemy/Stage";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export default Alchemy.Stack(
  "VideoFactory",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), DomainCloudflare.providers()),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    // PipelineWorker は stage にかかわらず、Studio と Channel に stub のステージ（StubStages）を
    // 配線する（Newsroom は本物）。stub は動画を作らず、コールバック用のトークンをログに出す。
    // 本物のアダプタに置き換えるまで、dev 以外の stage（`prod`、`alchemy deploy` の既定 `live_${USER}` など）への配備はここで止める。
    // destroy はスタックのプログラムを実行しないので、この検査に止められない。
    const stage = yield* Stage;
    if (!stubsAllowedOn(stage)) {
      return yield* Effect.die(new StubStageNotAllowed({ stage }));
    }
    const pipeline = yield* PipelineWorker;

    // alchemy dev のローカルの Worker にはクラウド側の ID も公開 URL も無く、Access で守れない。
    // ローカルでは Worker の dev.access がログイン済みの1人を模すので、Access は Worker が
    // クラウドで動くときだけ作る。判定は Worker 自身のモードで行う（alchemy が Worker の access
    // 設定に使うのと同じ式）。alchemy dev の中でも remote() で配備した Worker は守られる。
    const workerMode =
      (pipeline as { readonly Mode?: ProviderMode }).Mode ?? (yield* defaultProviderMode);
    const callbackBypassDomain =
      workerMode === "local" ? undefined : yield* protectWithAccess(pipeline);

    return {
      url: pipeline.url.as<string>(),
      crons: pipeline.crons,
      callbackBypassDomain,
    };
  }),
);

/**
 * Worker 全体を Access で守り（workers.dev とバージョンのプレビュー URL を含む）、
 * ジョブのコールバックだけを通す。許可するメールアドレスはリポジトリに置かず、
 * 配備時の環境変数で渡す。
 */
const protectWithAccess = (pipeline: Effect.Success<typeof PipelineWorker>) =>
  Effect.gen(function* () {
    // Worker も同じ値を読んで照合する（AllowedOperator）。
    const allowedEmail = yield* Config.String("ACCESS_ALLOWED_EMAIL");
    yield* Cloudflare.Access.Application("PipelineAccess", {
      type: "self_hosted",
      destinations: [
        { type: "worker", workerId: pipeline.workerId },
        { type: "preview_worker", workerId: pipeline.workerId },
      ],
      policies: [{ decision: "allow", include: [{ email: allowedEmail }] }],
    });

    // ジョブのコールバックだけは Access を通さない（ジョブ単位の署名トークンで守る）。
    // パス単位のアプリケーションは Worker 単位のものより先に評価される。
    const callbackBypass = yield* Cloudflare.Access.Application("JobCallbackBypass", {
      type: "self_hosted",
      domain: pipeline.url
        .as<string>()
        .pipe(Output.map((url: string) => `${new URL(url).host}/jobs/callback`)),
      policies: [{ decision: "bypass", include: ["everyone"] }],
    });
    return callbackBypass.domain;
  });
