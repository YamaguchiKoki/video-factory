import * as DomainHttp from "@alchemy.run/domain/Http";
import type { ArtifactStore } from "@vf/adapters/ArtifactStore";
import { artifactKey } from "@vf/adapters/Artifacts";
import { OperatorApi } from "@vf/domain/api/OperatorApi.api";
import { RunId } from "@vf/domain/Episode/aggregate/Episode.id";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as OpenApi from "effect/http-api/OpenApi";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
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

/**
 * 成果物を読む path の runId。domain の RunId に加えて `{packId}:{YYYY-MM-DD}` の形に限る
 * （エンコードした `/` などで、R2 の別のキーを指せないようにする）。
 */
export const ArtifactRunId = RunId.check(Schema.isPattern(/^[a-z][a-z0-9-]*:\d{4}-\d{2}-\d{2}$/));

/**
 * 成果物の名前 `<段階>.<名前>`（例: `script.r1`、`script.short-r1`、`collect.items`）。
 * `/` と `.` の重なりを許さないので、キーは必ず `runs/{runId}/<段階>/<名前>.json` になる。
 */
export const ArtifactName = Schema.String.check(
  Schema.isPattern(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9-]*$/),
);

export class ArtifactNotFound extends Schema.TaggedError<ArtifactNotFound>()(
  "ArtifactNotFound",
  { runId: Schema.String, name: Schema.String },
  { httpApiStatus: 404 },
) {}

/** ステージの成果物（R2 に置いた JSON）を、置いたままの本文で返す。 */
export const ReadArtifact = HttpApiEndpoint.get("ReadArtifact", "/runs/:runId/artifacts/:name", {
  params: { runId: ArtifactRunId, name: ArtifactName },
  success: Schema.Unknown,
  error: ArtifactNotFound,
});

export class Artifacts extends HttpApiGroup.make("Artifacts")
  .add(ReadArtifact)
  .annotate(OpenApi.Description, "ステージの成果物（台本の候補など）の読み取り。") {}

/** Worker が `/api` 以下で配信する API（Cloudflare Access の背後）。 */
export class PipelineApi extends HttpApi.make("PipelineApi")
  .add(OperatorHttp.group)
  .add(Episodes)
  .add(Artifacts)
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

/**
 * 成果物の読み取りの handler。`store` は init で取り出した成果物置き場で、閉包に持つ
 * （fetch は PipelineLive の範囲の外で動くので、リクエストの context からは引けない）。
 * 本文は検証も再エンコードもせず、置いたままの JSON を返す。
 */
export const artifactsLive = (store: ArtifactStore["Service"]) =>
  HttpApiBuilder.group(PipelineApi, "Artifacts", (handlers) =>
    handlers.handle(
      "ReadArtifact",
      Effect.fn(function* ({ params }) {
        const text = yield* store.getText(artifactKey(params.runId, params.name));
        if (text === null) {
          return yield* new ArtifactNotFound({ runId: params.runId, name: params.name });
        }
        return HttpServerResponse.text(text, { contentType: "application/json" });
      }),
    ),
  );

export interface PipelineApiOptions extends StartOptions {
  /** init で取り出した成果物置き場（R2）。 */
  readonly artifacts: ArtifactStore["Service"];
}

/** `/api` 以下の全エンドポイントの handlers。 */
export const pipelineApiLive = ({ artifacts, ...options }: PipelineApiOptions) =>
  Layer.mergeAll(
    OperatorHttp.layerFor(PipelineApi),
    episodesLive(options),
    artifactsLive(artifacts),
  );
