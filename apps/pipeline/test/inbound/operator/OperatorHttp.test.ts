import { describe, expect, it } from "@effect/vitest";
import * as OpenApi from "effect/http-api/OpenApi";
import { PipelineApi } from "../../../src/inbound/operator/OperatorHttp.ts";

const spec = OpenApi.fromApi(PipelineApi);
const paths = Object.keys(spec.paths);

describe("PipelineApi", () => {
  it("RequestEpisode を HTTP に公開しない（settings をクライアントに決めさせない）", () => {
    expect(paths.some((path) => path.includes("RequestEpisode"))).toBe(false);
  });

  it("運用の操作、手動起動、成果物の読み取りを /api 以下で公開する", () => {
    expect(paths).toEqual(
      expect.arrayContaining([
        "/api/ApproveScript",
        "/api/RequestRevision",
        "/api/RejectEpisode",
        "/api/ApprovePublish",
        "/api/RetryEpisode",
        "/api/EpisodeStatus/{key}",
        "/api/episodes/start",
        "/api/runs/{runId}/artifacts/{name}",
      ]),
    );
  });

  it("手動起動の入力はパックと取引日だけ", () => {
    const body = spec.paths["/api/episodes/start"]?.post?.requestBody;
    expect(JSON.stringify(body)).not.toContain("settings");
    expect(JSON.stringify(body)).toContain("packId");
  });
});
