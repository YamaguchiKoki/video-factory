import { describe, expect, it } from "@effect/vitest";
import { ArtifactStore, memoryArtifactStore } from "@vf/adapters/ArtifactStore";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import {
  ArtifactName,
  ArtifactRunId,
  Artifacts,
  artifactsLive,
} from "../../../src/inbound/operator/OperatorHttp.ts";

// PipelineApi の他のグループ（Model.Internals が要る）を持ち込まず、成果物のグループだけで試す。
// グループの handlers はグループの識別子で引かれるので、同じ id の小さな Api で配信できる。
const TestApi = HttpApi.make("PipelineApi").add(Artifacts).prefix("/api");

const SCRIPT = '{"title":"台本","segments":[]}';

/** script.r1 だけを置いたメモリの成果物置き場で、成果物のグループを配信する。 */
const makeHandler = () => {
  const store = Effect.runSync(
    Effect.gen(function* () {
      const store = yield* ArtifactStore;
      yield* store.putText("runs/fx-daily:2026-12-28/script/r1.json", SCRIPT, "application/json");
      return store;
    }).pipe(Effect.provide(memoryArtifactStore()), Effect.provide(RuntimeContext.phantom)),
  );
  return HttpRouter.toWebHandler(
    HttpApiBuilder.layer(TestApi).pipe(
      Layer.provide(artifactsLive(store)),
      Layer.provide([HttpPlatform.layer, Etag.layer]),
      // Worker では init の環境が与える。ファイルは配信しないので空の実装でよい。
      Layer.provide([FileSystem.layerNoop({}), Path.layer]),
    ),
    { disableLogger: true },
  );
};

const get = async (path: string) => {
  const { handler, dispose } = makeHandler();
  try {
    // R2 の操作はリクエストごとの RuntimeContext を要求する（Worker では alchemy が与える）。
    // メモリ実装は使わないので、型の上だけで満たす。
    return await handler(
      new Request(`http://localhost${path}`),
      Context.empty() as Context.Context<RuntimeContext>,
    );
  } finally {
    await dispose();
  }
};

describe("GET /api/runs/{runId}/artifacts/{name}", () => {
  it("置いてある成果物の JSON をそのまま application/json で返す", async () => {
    const response = await get("/api/runs/fx-daily%3A2026-12-28/artifacts/script.r1");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(await response.text()).toBe(SCRIPT);
  });

  it("runId の : はエンコードしなくてもよい", async () => {
    const response = await get("/api/runs/fx-daily:2026-12-28/artifacts/script.r1");
    expect(response.status).toBe(200);
  });

  it("無い成果物は 404 の ArtifactNotFound", async () => {
    const response = await get("/api/runs/fx-daily%3A2026-12-28/artifacts/script.short-r1");
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      _tag: "ArtifactNotFound",
      runId: "fx-daily:2026-12-28",
      name: "script.short-r1",
    });
  });

  it("エンコードした / や .. を含む名前は 400", async () => {
    for (const name of ["..%2Fx", "script%2Fr1", "script..r1", "Script.r1", "script.r1.json"]) {
      const response = await get(`/api/runs/fx-daily%3A2026-12-28/artifacts/${name}`);
      expect(response.status, name).toBe(400);
    }
  });

  it("形の違う runId（/ を含むものなど）は 400", async () => {
    for (const runId of [
      "fx-daily%3A2026-12-28%2Fx",
      "..%2Fx",
      "fx-daily",
      "fx-daily%3A20261228",
    ]) {
      const response = await get(`/api/runs/${runId}/artifacts/script.r1`);
      expect(response.status, runId).toBe(400);
    }
  });

  it("エンコードしない / はパスの区切りになり、どのエンドポイントにも当たらない", async () => {
    const response = await get("/api/runs/fx-daily%3A2026-12-28/artifacts/script/r1");
    expect(response.status).toBe(404);
  });
});

describe("成果物の読み取りの path パラメータ", () => {
  const isName = Schema.is(ArtifactName);
  const isRunId = Schema.is(ArtifactRunId);

  it("名前は <段階>.<名前> の形だけを受け付ける", () => {
    for (const name of ["script.r1", "script.short-r1", "collect.items", "script.lint-r1"]) {
      expect(isName(name), name).toBe(true);
    }
    for (const name of [
      "../x",
      "script/r1",
      "script",
      ".r1",
      "script.",
      "a.b.c",
      "script.r1/",
      "",
    ]) {
      expect(isName(name), name).toBe(false);
    }
  });

  it("runId は {packId}:{YYYY-MM-DD} の形だけを受け付ける", () => {
    expect(isRunId("fx-daily:2026-12-28")).toBe(true);
    for (const runId of ["fx-daily", "fx-daily:2026-12-28/x", "../x", "FX:2026-12-28", ""]) {
      expect(isRunId(runId), runId).toBe(false);
    }
  });
});
