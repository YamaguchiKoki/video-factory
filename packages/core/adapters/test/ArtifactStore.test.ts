import { expect, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import { ArtifactStore, memoryArtifactStore } from "../src/ArtifactStore.ts";

it.effect("書いたテキストを読み戻せ、無いキーは null", () =>
  Effect.gen(function* () {
    const store = yield* ArtifactStore;
    yield* store.putText("runs/r/collect/items.json", '{"items":[]}', "application/json");
    expect(yield* store.getText("runs/r/collect/items.json")).toBe('{"items":[]}');
    expect(yield* store.getText("runs/r/missing.json")).toBeNull();
  }).pipe(
    Effect.provide(memoryArtifactStore()),
    // メモリ実装は RuntimeContext を使わないので、型の上だけで満たす。
    Effect.provide(RuntimeContext.phantom),
  ),
);
