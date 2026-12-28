import * as Cloudflare from "@alchemy.run/cloudflare";
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare";
import * as Model from "@alchemy.run/domain/Model";
import { LogNotifier } from "@vf/adapters/LogNotifier";
import { JobsApi } from "@vf/domain/api/JobsApi.api";
import { OperatorApi } from "@vf/domain/api/OperatorApi.api";
import { VideoFactory, VideoFactoryHandlers } from "@vf/domain/VideoFactory.model";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import { AllowedOperator, operatorOf } from "./operator/AccessAuth.ts";
import { requestPlanned } from "./start/cron.ts";
import { handleJobCallback } from "./jobs/JobCallback.ts";
import { JobSecret, JobSecretLive } from "./jobs/JobSecret.ts";
import { packs } from "./packs.ts";
import { PipelineApi, PipelineApiLive } from "./operator/OperatorHttp.ts";
import { R2ArtifactStore } from "./outbound/R2ArtifactStore.ts";
import { route } from "./route.ts";
import { ContentStages } from "./outbound/ContentStages.ts";

/**
 * 1つの Layer: Durable Objects でホストしたモデルと、それが要求する全アダプタ。
 * ジョブの秘密鍵は1度だけ読み、stub のレンダラ（署名）と Worker（検証）で共有する。
 * Newsroom は Claude を呼ぶので、`ANTHROPIC_API_KEY` を配備時の環境変数で渡す（ClaudeClientLive が初期化で読む）。
 */
const PipelineLive = VideoFactory.layer(VideoFactoryHandlers).pipe(
  Layer.provide(Layer.mergeAll(ContentStages, LogNotifier)),
  Layer.provide(R2ArtifactStore),
  Layer.provideMerge(JobSecretLive),
  Layer.provide(DomainCloudflare.layerDurableObjects()),
);

export default class PipelineWorker extends Cloudflare.Worker<PipelineWorker>()(
  "PipelineWorker",
  {
    main: import.meta.url,
    // Worker 全体は alchemy.run.ts の Access アプリケーションで守る。alchemy dev ではログイン済みの
    // 1人を模す（配備した Worker には効かない）。ローカルでは ACCESS_ALLOWED_EMAIL を同じ値にする。
    dev: { access: { identity: { email: "dev@localhost" } } },
  },
  Effect.gen(function* () {
    // Init で読んだ Config は、配備時に環境変数から読まれて Worker に secret として束縛される。
    // 誤った値は設定エラーにして、配備の時点で止める。
    const jobSecret = yield* JobSecret;
    const allowedOperator = yield* AllowedOperator;
    // in-process のクライアントと運用 API の handlers は、リクエストごとにホストしたモデルを要求する。
    // 初期化の context 全体（Scope、MemoMap、ConfigProvider、Logger など）をリクエストに持ち込まない
    // ように、モデルのサービスだけを取り出して渡す。
    const hosted = Context.make(Model.Internals, yield* Model.Internals);

    // 30分おき: 開始すべき Episode を起動する（同じ runId は AlreadyRequested で冪等）。
    // cron の handler はこの init の中で登録する。alchemy の listen は登録時の context を捕まえて
    // 各回の実行に渡すので、末尾の Effect.provide(PipelineLive) が入れた Model.Internals がそのまま
    // 使える。一方 fetch は init の返り値で、alchemy が init を評価し終えた後、PipelineLive を
    // provide した範囲の外で登録する（alchemy の Platform.ts で serve を呼ぶ箇所）。そのため
    // fetch には PipelineLive のサービスが無く、in-process のクライアントが要求する
    // Model.Internals だけを `hosted` で渡す（init の context 全体は、上のとおり意図して渡さない）。
    yield* Cloudflare.Workers.cron("*/30 * * * *", (controller) =>
      Effect.gen(function* () {
        const client = yield* OperatorApi.clientInProcess;
        // パックごとに計画と送信の失敗を受け止め、1つの失敗で残りのパックを飛ばさない。
        yield* requestPlanned(new Date(controller.scheduledTime), packs, (input) =>
          client.RequestEpisode(input).pipe(
            Effect.tap(() => Effect.logInfo(`requested ${input.runId}`)),
            Effect.catchTag("AlreadyRequested", () => Effect.void),
          ),
        );
      }).pipe(
        Effect.scoped,
        Effect.catchCause((cause) => Effect.logError("cron failed", cause)),
      ),
    );

    // 運用 API（domain の Api の一部と手動起動）。OpenAPI も Access の背後に置く。
    const operatorApp = yield* HttpApiBuilder.layer(PipelineApi, {
      openapiPath: "/api/openapi.json",
    }).pipe(
      Layer.provide(PipelineApiLive),
      Layer.provide([HttpPlatform.layer, Etag.layer]),
      HttpRouter.toHttpEffect,
    );

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const target = route(request.url, request.method);
        switch (target._tag) {
          case "MethodNotAllowed":
            return HttpServerResponse.text("method not allowed", {
              status: 405,
              headers: { allow: target.allow },
            });
          // ジョブのコールバック: 署名トークンで認証する（Access の外）。
          case "JobCallback":
            return yield* handleJobCallback({
              secret: jobSecret,
              body: request.json,
              nowSeconds: Math.floor(Date.now() / 1000),
              record: (input) =>
                JobsApi.clientInProcess.pipe(
                  Effect.flatMap((jobs) => jobs.RecordJobResult(input)),
                  Effect.scoped,
                  Effect.provideContext(hosted),
                ),
            });
          // 運用 API: Access が通した、許可した人のリクエストか Worker でも確かめる（operatorOf）。
          case "Api": {
            const access = yield* Cloudflare.Access.Context;
            const operator = yield* operatorOf(access, allowedOperator).pipe(Effect.option);
            if (operator._tag === "None") {
              return HttpServerResponse.text("unauthorized", { status: 401 });
            }
            return yield* operatorApp.pipe(
              Effect.provideContext(hosted),
              Effect.annotateLogs({ operator: operator.value }),
            );
          }
          case "NotFound":
            break;
        }
        return HttpServerResponse.text("Not Found", { status: 404 });
      }).pipe(Effect.scoped),
    };
  }).pipe(Effect.provide(Layer.mergeAll(PipelineLive, Cloudflare.Workers.CronEventSourceLive))),
) {}
