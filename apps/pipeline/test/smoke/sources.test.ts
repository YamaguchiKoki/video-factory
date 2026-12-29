import { describe, expect, it } from "@effect/vitest";
import { FetchHttp } from "@vf/adapters/FetchHttp";
import { findPlugin, type HttpFetch, type SourceFailure } from "@vf/domain/Content/ports";
import { fxDaily } from "@vf/genre-fx-daily/fxDaily";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { sourcePlugins } from "../../src/outbound/sourcePlugins.ts";

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
const enabled = env?.["VF_SMOKE"] === "1";

describe.skipIf(!enabled)("実際のソース（VF_SMOKE=1 のときだけ）", () => {
  it.effect(
    "fx-daily の各ソースを読み、件数だけを出す",
    () =>
      Effect.gen(function* () {
        for (const source of fxDaily.sources) {
          const plugin = findPlugin(sourcePlugins, source.kind);
          // news と context で返す型が違うので、件数だけ見る形にそろえる。
          expect(plugin, source.name).toBeDefined();
          const role = source.role === "news" ? plugin?.news : plugin?.context;
          expect(role, `${source.name} の ${source.role}`).toBeDefined();
          const run: Effect.Effect<
            ReadonlyArray<unknown>,
            SourceFailure,
            HttpFetch
          > = source.role === "news" ? plugin!.news!(source) : plugin!.context!(source);
          const result = yield* Effect.result(run);
          if (Result.isSuccess(result)) {
            console.log(`${source.name}: ${result.success.length} 件`);
          } else {
            console.log(`${source.name}: 失敗 ${result.failure.message}`);
          }
          expect(Result.isSuccess(result), source.name).toBe(true);
        }
      }).pipe(Effect.provide(FetchHttp({ userAgent: "video-factory/0.2" }))),
    60_000,
  );
});
