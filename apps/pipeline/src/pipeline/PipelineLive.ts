import * as DomainCloudflare from "@alchemy.run/domain/Cloudflare";
import { LogNotifier } from "@vf/adapters/LogNotifier";
import { VideoFactory, VideoFactoryHandlers } from "@vf/domain/VideoFactory.model";
import * as Layer from "effect/Layer";
import { JobSecretLive } from "../inbound/jobs/JobSecret.ts";
import { ContentStages } from "../outbound/ContentStages.ts";
import { R2ArtifactStore } from "../outbound/R2ArtifactStore.ts";

/**
 * 1つの Layer: Durable Objects でホストしたモデルと、それが要求する全アダプタ。
 * ジョブの秘密鍵は1度だけ読み、stub のレンダラ（署名）と Worker（検証）で共有する。
 * 成果物置き場（R2）は外にも出す: Worker の init が取り出して、運用 API の成果物の読み取りに渡す。
 * Newsroom は Claude を呼ぶので、`ANTHROPIC_API_KEY` を配備時の環境変数で渡す（ClaudeClientLive が初期化で読む）。
 */
export const PipelineLive = VideoFactory.layer(VideoFactoryHandlers).pipe(
  Layer.provide(Layer.mergeAll(ContentStages, LogNotifier)),
  Layer.provideMerge(R2ArtifactStore),
  Layer.provideMerge(JobSecretLive),
  Layer.provide(DomainCloudflare.layerDurableObjects()),
);
