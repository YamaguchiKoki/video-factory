import { describe, expect, it } from "@effect/vitest";
import { fxDaily } from "@vf/genre-fx-daily/fxDaily";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { AutoPublish, settingsFor } from "../../src/start/autoPublish.ts";

const read = (env: Record<string, string>) => AutoPublish.parse(ConfigProvider.fromUnknown(env));

describe("AutoPublish", () => {
  it.effect('"true" なら true、"false" なら false', () =>
    Effect.gen(function* () {
      expect(yield* read({ AUTO_PUBLISH: "true" })).toBe(true);
      expect(yield* read({ AUTO_PUBLISH: "false" })).toBe(false);
    }),
  );

  it.effect("未設定なら false（パックの設定のまま）", () =>
    Effect.gen(function* () {
      expect(yield* read({})).toBe(false);
    }),
  );

  it.effect('"true" / "false" 以外は設定エラー', () =>
    Effect.gen(function* () {
      for (const value of ["yes", "1", "TRUE"]) {
        expect(Exit.isFailure(yield* Effect.exit(read({ AUTO_PUBLISH: value })))).toBe(true);
      }
    }),
  );
});

describe("settingsFor", () => {
  it("自動投稿が off なら、パックの設定をそのまま使う", () => {
    expect(settingsFor(fxDaily, { autoPublish: false })).toEqual(fxDaily.settings);
  });

  it("自動投稿が on なら、レビューと公開承認のゲートだけを外す", () => {
    expect(settingsFor(fxDaily, { autoPublish: true })).toEqual({
      ...fxDaily.settings,
      review: { ...fxDaily.settings.review, gate: false },
      publishGate: false,
    });
  });
});
