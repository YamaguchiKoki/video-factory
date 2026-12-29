import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Model from "@alchemy.run/domain/Model";
import { ArtifactStore } from "@vf/adapters/ArtifactStore";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { makeFetch } from "./inbound/fetch.ts";
import { JobSecret } from "./inbound/jobs/JobSecret.ts";
import { AllowedOperator } from "./inbound/operator/AccessAuth.ts";
import { PipelineLive } from "./pipeline/PipelineLive.ts";
import { AutoPublish } from "./start/autoPublish.ts";
import { registerCron } from "./start/cron.ts";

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
    // 誤った値は設定エラーにして、配備の時点で止める。ANTHROPIC_API_KEY は末尾の PipelineLive が読む。
    const jobSecret = yield* JobSecret;
    const allowedOperator = yield* AllowedOperator;
    // AUTO_PUBLISH=true なら、cron と手動の起動でレビューと公開承認のゲートを外す（start/autoPublish.ts）。
    const autoPublish = yield* AutoPublish;
    // init は isolate ごとに走るので、info だと開発中に何度も出る。debug にする。
    yield* Effect.logDebug(
      autoPublish
        ? "auto publish is on: review and publish gates are skipped"
        : "auto publish is off: pack settings are used",
    );
    // fetch は PipelineLive の範囲の外で動くので、ホストしたモデルのサービスだけを渡す（inbound/fetch.ts）。
    const hosted = Context.make(Model.Internals, yield* Model.Internals);
    // 運用 API の成果物の読み取りに使う。サービスの値だけを渡し、init の context は渡さない。
    // R2 の binding は PipelineLive の R2ArtifactStore が配備時に Worker へ登録している。
    const artifacts = yield* ArtifactStore;

    // cron の handler は init の中で登録する（登録時の context を各回の実行に使う）。
    yield* registerCron({ autoPublish });

    return {
      fetch: yield* makeFetch({ jobSecret, allowedOperator, autoPublish, hosted, artifacts }),
    };
  }).pipe(Effect.provide(Layer.mergeAll(PipelineLive, Cloudflare.Workers.CronEventSourceLive))),
) {}
