import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { itemIdOf, normalizeUrl } from "../../src/Content/itemId.ts";

describe("normalizeUrl", () => {
  it("スキームとホストを小文字にし、フラグメントと末尾のスラッシュを除く", () => {
    expect(normalizeUrl("HTTPS://Example.COM/News/Item/#top")).toBe(
      "https://example.com/News/Item",
    );
  });

  it("追跡用のクエリを除き、残りを並べ替える", () => {
    expect(normalizeUrl("https://example.com/a?utm_source=x&b=2&fbclid=y&a=1")).toBe(
      "https://example.com/a?a=1&b=2",
    );
  });

  it("ルートのスラッシュは残す", () => {
    expect(normalizeUrl("https://example.com/")).toBe("https://example.com/");
  });
});

describe("itemIdOf", () => {
  it.effect("正規化した URL が同じなら同じ id（16桁の hex）", () =>
    Effect.gen(function* () {
      const a = yield* itemIdOf("https://example.com/a/?utm_medium=rss");
      const b = yield* itemIdOf("https://EXAMPLE.com/a");
      expect(a).toBe(b);
      expect(a).toMatch(/^[0-9a-f]{16}$/);
    }),
  );

  it.effect("URL が違えば違う id", () =>
    Effect.gen(function* () {
      expect(yield* itemIdOf("https://example.com/a")).not.toBe(
        yield* itemIdOf("https://example.com/b"),
      );
    }),
  );
});
