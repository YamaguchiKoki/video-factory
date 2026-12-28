import type { RuntimeContext } from "alchemy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * 成果物の保存先（本番は R2）。アダプタ同士は R2 キーで成果物を受け渡す。
 * R2 のクライアントは呼び出しごとに RuntimeContext を要求するので、ポートもそれを宣言する
 * （ExternalSystem のハンドラと Policy の中では、ランタイムが提供する）。
 */
export class ArtifactStore extends Context.Service<
  ArtifactStore,
  {
    readonly putText: (
      key: string,
      body: string,
      contentType: string,
    ) => Effect.Effect<void, never, RuntimeContext>;
    readonly getText: (key: string) => Effect.Effect<string | null, never, RuntimeContext>;
  }
>()("VideoFactory/ArtifactStore") {}

/** メモリ上の実装（テスト用）。 */
export const memoryArtifactStore = () => {
  const objects = new Map<string, string>();
  return Layer.succeed(ArtifactStore, {
    putText: (key, body) => Effect.sync(() => void objects.set(key, body)),
    getText: (key) => Effect.sync(() => objects.get(key) ?? null),
  });
};
