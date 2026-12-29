import * as DomainHttp from "@alchemy.run/domain/Http";
import { OperatorApi } from "@vf/domain/api/OperatorApi.api";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { StartOptions } from "../../start/autoPublish.ts";
import { manualRequest } from "../../start/manualStart.ts";

/**
 * 運用 API のうち、domain の Api をそのまま公開する部分。`RequestEpisode` は公開しない:
 * クライアントが settings を送れると、レビューのゲートを外せてしまうため。
 * 手動起動は {@link StartEpisode} を使う。
 */
export const OperatorHttp = DomainHttp.toHttpApi(OperatorApi, {
  expose: [
    "ApproveScript",
    "RequestRevision",
    "RejectEpisode",
    "ApprovePublish",
    "RetryEpisode",
    "EpisodeStatus.get",
  ],
});

export class UnknownPack extends Schema.TaggedError<UnknownPack>()(
  "UnknownPack",
  { packId: Schema.String },
  { httpApiStatus: 404 },
) {}

export class InvalidTradingDate extends Schema.TaggedError<InvalidTradingDate>()(
  "InvalidTradingDate",
  { reason: Schema.String },
  { httpApiStatus: 422 },
) {}

export class AlreadyStarted extends Schema.TaggedError<AlreadyStarted>()(
  "AlreadyStarted",
  { runId: Schema.String },
  { httpApiStatus: 409 },
) {}

/**
 * 手動起動。受け取るのはパックと取引日だけで、window と settings はパックから導く。
 * 余分な項目（settings など）は捨てる。
 */
export const StartEpisode = HttpApiEndpoint.post("StartEpisode", "/episodes/start", {
  payload: Schema.Struct({
    packId: Schema.String,
    tradingDate: Schema.optional(Schema.String),
  }),
  success: Schema.Struct({ runId: Schema.String }),
  error: [UnknownPack, InvalidTradingDate, AlreadyStarted],
});

export class Episodes extends HttpApiGroup.make("Episodes")
  .add(StartEpisode)
  .annotate(OpenApi.Description, "パックのスケジュールと設定に従った、Episode の手動起動。") {}

/** Worker が `/api` 以下で配信する API（Cloudflare Access の背後）。 */
export class PipelineApi extends HttpApi.make("PipelineApi")
  .add(OperatorHttp.group)
  .add(Episodes)
  .prefix("/api") {}

/** 手動起動の handler。`options` は init で読んだ値で、クライアントからは受け取らない。 */
export const episodesLive = (options: StartOptions) =>
  HttpApiBuilder.group(PipelineApi, "Episodes", (handlers) =>
    handlers.handle(
      "StartEpisode",
      Effect.fn(function* ({ payload }) {
        const now = new Date(yield* Clock.currentTimeMillis);
        const result = manualRequest(now, payload, options);
        switch (result._tag) {
          case "UnknownPack":
            return yield* new UnknownPack({ packId: result.packId });
          case "InvalidTradingDate":
            return yield* new InvalidTradingDate({ reason: result.reason });
          case "Request":
            break;
        }
        const { input } = result;
        const operator = yield* OperatorApi.clientInProcess;
        yield* operator.RequestEpisode(input).pipe(
          Effect.catchTag("AlreadyRequested", () => new AlreadyStarted({ runId: input.runId })),
          // 宣言していない失敗（in-process の転送エラーなど）は defect にする。
          Effect.catchIf(
            (error): error is Exclude<typeof error, AlreadyStarted> =>
              !(error instanceof AlreadyStarted),
            Effect.die,
          ),
        );
        yield* Effect.logInfo(`manual start requested ${input.runId}`);
        return { runId: input.runId };
      }, Effect.scoped),
    ),
  );

/** `/api` 以下の全エンドポイントの handlers。 */
export const pipelineApiLive = (options: StartOptions) =>
  Layer.mergeAll(OperatorHttp.layerFor(PipelineApi), episodesLive(options));
