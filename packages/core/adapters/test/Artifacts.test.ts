import { describe, expect, it } from "@effect/vitest";
import { RunId } from "@vf/domain/Episode/aggregate/Episode.id";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ArtifactStore, memoryArtifactStore } from "../src/ArtifactStore.ts";
import { artifactKey, getJson, putJson } from "../src/Artifacts.ts";

const runId = RunId.make("fx-daily:2026-12-28");
const Payload = Schema.Struct({ n: Schema.Int });

describe("Artifacts", () => {
  it("名前の最初の . をパスの区切りにする", () => {
    expect(artifactKey(runId, "collect.items")).toBe("runs/fx-daily:2026-12-28/collect/items.json");
    expect(artifactKey(runId, "script.short-r2")).toBe(
      "runs/fx-daily:2026-12-28/script/short-r2.json",
    );
  });

  it.effect("書いた JSON を名前で読み戻す", () =>
    Effect.gen(function* () {
      const store = yield* ArtifactStore;
      const written = yield* putJson(store, runId, "collect.items", Payload, { n: 1 });
      expect(written).toEqual({ "collect.items": artifactKey(runId, "collect.items") });
      expect(yield* getJson(store, written, "collect.items", Payload)).toEqual({ n: 1 });
    }).pipe(Effect.provide(memoryArtifactStore()), Effect.provide(RuntimeContext.phantom)),
  );

  it.effect("入力に無い名前は MissingArtifact", () =>
    Effect.gen(function* () {
      const store = yield* ArtifactStore;
      const error = yield* getJson(store, {}, "select.topics", Payload).pipe(Effect.flip);
      expect(error._tag).toBe("MissingArtifact");
      expect(error.artifact).toBe("select.topics");
    }).pipe(Effect.provide(memoryArtifactStore()), Effect.provide(RuntimeContext.phantom)),
  );

  it.effect("オブジェクトが無ければ MissingArtifact", () =>
    Effect.gen(function* () {
      const store = yield* ArtifactStore;
      const error = yield* getJson(store, { "a.b": "runs/x/a/b.json" }, "a.b", Payload).pipe(
        Effect.flip,
      );
      expect(error._tag).toBe("MissingArtifact");
      expect(error.artifact).toBe("a.b");
    }).pipe(Effect.provide(memoryArtifactStore()), Effect.provide(RuntimeContext.phantom)),
  );

  it.effect("壊れた JSON は MissingArtifact（malformed）", () =>
    Effect.gen(function* () {
      const store = yield* ArtifactStore;
      yield* store.putText("runs/x/a/b.json", "not json", "application/json");
      const error = yield* getJson(store, { "a.b": "runs/x/a/b.json" }, "a.b", Payload).pipe(
        Effect.flip,
      );
      expect(error._tag).toBe("MissingArtifact");
      expect(error.artifact).toBe("a.b");
      expect(error.message).toContain("malformed");
    }).pipe(Effect.provide(memoryArtifactStore()), Effect.provide(RuntimeContext.phantom)),
  );
});
