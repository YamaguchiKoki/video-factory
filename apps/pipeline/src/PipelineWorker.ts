import * as Cloudflare from "@alchemy.run/cloudflare";
import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare";
import type * as Model from "@alchemy.run/domain/Model";
import { LogNotifier } from "@vf/adapters/LogNotifier";
import { JobsApi } from "@vf/domain/JobsApi.api";
import { OperatorApi } from "@vf/domain/OperatorApi.api";
import { VideoFactory, VideoFactoryHandlers } from "@vf/domain/VideoFactory.model";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import { makeAccessVerifier } from "./AccessAuth.ts";
import { plannedRequests } from "./cron.ts";
import { handleJobCallback } from "./JobCallback.ts";
import { JobSecret, JobSecretLive } from "./JobSecret.ts";
import { PipelineApi, PipelineApiLive } from "./OperatorHttp.ts";
import { R2ArtifactStore } from "./R2ArtifactStore.ts";
import { StubStages } from "./StubStages.ts";

/**
 * 1つの Layer: Durable Objects でホストしたモデルと、それが要求する全アダプタ。
 * ジョブの秘密鍵は1度だけ読み、stub のレンダラ（署名）と Worker（検証）で共有する。
 */
const PipelineLive = VideoFactory.layer(VideoFactoryHandlers).pipe(
  Layer.provide(Layer.mergeAll(StubStages, LogNotifier)),
  Layer.provide(R2ArtifactStore),
  Layer.provideMerge(JobSecretLive),
  Layer.provide(DomainCloudflare.layerDurableObjects()),
);

export default class PipelineWorker extends Cloudflare.Worker<PipelineWorker>()(
  "PipelineWorker",
  { main: import.meta.url },
  Effect.gen(function* () {
    // Init で読んだ Config は、配備時に環境変数から読まれて Worker に secret として束縛される。
    const accessIssuer = yield* Config.String("ACCESS_ISSUER");
    const accessAudience = yield* Config.String("ACCESS_AUD");
    const jobSecret = yield* JobSecret;
    const verifyOperator = makeAccessVerifier({ issuer: accessIssuer, audience: accessAudience });
    // fetch の中で in-process のクライアントを作るために、ホストしたモデルを捕まえておく
    // （運用 API の handlers もリクエストごとに要求する）。
    const hosted = yield* Effect.context<Model.Internals>();

    // 30分おき: 開始すべき Episode を起動する（同じ runId は AlreadyRequested で冪等）。
    yield* Cloudflare.Workers.cron("*/30 * * * *", (controller) =>
      Effect.gen(function* () {
        const client = yield* OperatorApi.clientInProcess;
        for (const input of plannedRequests(new Date(controller.scheduledTime))) {
          yield* client.RequestEpisode(input).pipe(
            Effect.tap(() => Effect.logInfo(`requested ${input.runId}`)),
            Effect.catchTag("AlreadyRequested", () => Effect.void),
          );
        }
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
        const path = new URL(request.url, "http://localhost").pathname;

        // ジョブのコールバック: 署名トークンで認証する（Access の外）。
        if (path === "/jobs/callback") {
          if (request.method !== "POST") {
            return HttpServerResponse.text("method not allowed", { status: 405 });
          }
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
        }

        // 運用 API: Cloudflare Access の JWT を検証する（Access の設定漏れに備えて Worker でも確かめる）。
        if (path === "/api" || path.startsWith("/api/")) {
          const token = request.headers["cf-access-jwt-assertion"];
          if (typeof token !== "string") {
            return HttpServerResponse.text("unauthorized", { status: 401 });
          }
          const operator = yield* verifyOperator(token).pipe(Effect.option);
          if (operator._tag === "None") {
            return HttpServerResponse.text("unauthorized", { status: 401 });
          }
          return yield* operatorApp.pipe(
            Effect.provideContext(hosted),
            Effect.annotateLogs({ operator: operator.value }),
          );
        }

        return HttpServerResponse.text("Not Found", { status: 404 });
      }).pipe(Effect.scoped),
    };
  }).pipe(Effect.provide(Layer.mergeAll(PipelineLive, Cloudflare.Workers.CronEventSourceLive))),
) {}
