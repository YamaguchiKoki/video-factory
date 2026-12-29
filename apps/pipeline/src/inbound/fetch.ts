import * as Cloudflare from "@alchemy.run/cloudflare";
import type * as Model from "@alchemy.run/domain/Model";
import type { ArtifactStore } from "@vf/adapters/ArtifactStore";
import { JobsApi } from "@vf/domain/api/JobsApi.api";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import { handleJobCallback } from "./jobs/JobCallback.ts";
import { operatorOf } from "./operator/AccessAuth.ts";
import { PipelineApi, pipelineApiLive } from "./operator/OperatorHttp.ts";
import { route } from "./route.ts";

export interface FetchOptions {
  /** init で読んだジョブの秘密鍵（JobSecret）。 */
  readonly jobSecret: Redacted.Redacted<string>;
  /** init で読んだ運用 API を使ってよい人（AllowedOperator）。 */
  readonly allowedOperator: string;
  /** init で読んだ完全自動の投稿の on / off（AutoPublish）。手動起動の設定に使う。 */
  readonly autoPublish: boolean;
  /**
   * ホストしたモデルのサービスだけを入れた context。
   * fetch は init の返り値で、alchemy が init を評価し終えた後、PipelineLive を provide した範囲の
   * 外で登録する（alchemy の Platform.ts で serve を呼ぶ箇所）。そのため fetch には PipelineLive の
   * サービスが無い。in-process のクライアントと運用 API の handlers が要求する Model.Internals だけを
   * これで渡し、init の context 全体（Scope、MemoMap、ConfigProvider、Logger など）は持ち込まない。
   */
  readonly hosted: Context.Context<Model.Internals>;
  /**
   * init で取り出した成果物置き場（R2）。運用 API の成果物の読み取りが閉包に持つ。
   * R2 の操作が要求する RuntimeContext は、fetch の各リクエストで alchemy が与える。
   */
  readonly artifacts: ArtifactStore["Service"];
}

/**
 * Worker の fetch。init の中で1度だけ評価し、運用 API の app もここで1度だけ組み立てる。
 * 行き先は {@link route} で決める: ジョブのコールバック（Access の外）と運用 API（Access の背後）。
 */
export const makeFetch = ({
  jobSecret,
  allowedOperator,
  autoPublish,
  hosted,
  artifacts,
}: FetchOptions) =>
  Effect.gen(function* () {
    // 運用 API（domain の Api の一部、手動起動、成果物の読み取り）。OpenAPI も Access の背後に置く。
    const operatorApp = yield* HttpApiBuilder.layer(PipelineApi, {
      openapiPath: "/api/openapi.json",
    }).pipe(
      Layer.provide(pipelineApiLive({ autoPublish, artifacts })),
      Layer.provide([HttpPlatform.layer, Etag.layer]),
      HttpRouter.toHttpEffect,
    );

    return Effect.gen(function* () {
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
    }).pipe(Effect.scoped);
  });
