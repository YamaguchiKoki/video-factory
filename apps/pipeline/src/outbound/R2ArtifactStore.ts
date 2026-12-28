import * as Cloudflare from "@alchemy.run/cloudflare";
import { ArtifactStore } from "@vf/adapters/ArtifactStore";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** 成果物を置く R2 バケット。 */
export const Artifacts = Cloudflare.R2.Bucket("Artifacts");

/** ArtifactStore の R2 実装。R2 の失敗は defect にする（ステージの再試行は Saga に任せる）。 */
export const R2ArtifactStore = Layer.effect(
  ArtifactStore,
  Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(Artifacts);
    return {
      putText: (key, body, contentType) =>
        bucket.put(key, body, { httpMetadata: { contentType } }).pipe(Effect.orDie, Effect.asVoid),
      getText: (key) =>
        bucket.get(key).pipe(
          Effect.flatMap((object) => (object === null ? Effect.succeed(null) : object.text())),
          Effect.orDie,
        ),
    };
  }),
).pipe(Layer.provide(Cloudflare.R2.ReadWriteBucketBinding));
