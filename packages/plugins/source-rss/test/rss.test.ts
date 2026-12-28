import { describe, expect, it } from "@effect/vitest";
import { readFileSync } from "node:fs";
import { HttpFailure, HttpFetch } from "@vf/domain/Content/ports";
import type { SourceConfig } from "@vf/domain/Pack/GenrePack";
import * as Effect from "effect/Effect";
import { parseRss, rssPlugin, stripHtml } from "../src/rss.ts";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const source = (urls: ReadonlyArray<string>): SourceConfig => ({
  kind: "rss",
  name: "Example",
  role: "news",
  options: { urls: [...urls], language: "en" },
});

const http = (pages: Record<string, string>) =>
  HttpFetch.of({
    getText: (url) =>
      url in pages
        ? Effect.succeed(pages[url]!)
        : Effect.fail(new HttpFailure({ url, status: 503, transient: true, message: "down" })),
    getBytes: (url) =>
      Effect.fail(new HttpFailure({ url, status: null, transient: false, message: "unused" })),
  });

describe("stripHtml", () => {
  it("タグを除き、実体参照を戻し、空白をまとめる", () => {
    expect(stripHtml("<p>A &amp; B</p>\n  <p>C&#39;s &nbsp;end</p>")).toBe("A & B C's end");
  });
});

describe("parseRss", () => {
  it("CDATA の見出しと HTML の本文を読み、リンクが無いか読めない記事と日時の無い記事を捨てる", () => {
    const items = parseRss(fixture("breaking.xml"));
    expect(items).toEqual([
      {
        title: `Fed's Example says rates "may stay" higher`,
        link: "https://news.example.com/news/fed-example-rates/?utm_source=rss",
        publishedAt: "2026-12-28T14:35:41.000Z",
        summary: "The official said inflation remains sticky. Markets & traders reacted.",
      },
    ]);
  });

  it("実体参照でエスケープした本文を読む", () => {
    const [item] = parseRss(fixture("escaped.xml"));
    expect(item?.summary).toBe("Dollar slides Yields & the dollar fell.");
    expect(item?.publishedAt).toBe("2026-12-28T15:45:00.000Z");
  });
});

describe("rssPlugin", () => {
  it.effect("全 URL の記事を NewsItem にする（id は正規化した URL のハッシュ）", () =>
    Effect.gen(function* () {
      const items = yield* rssPlugin.news!(source(["a", "b"])).pipe(
        Effect.provideService(
          HttpFetch,
          http({ a: fixture("breaking.xml"), b: fixture("escaped.xml") }),
        ),
      );
      expect(items.map((i) => [i.source, i.language, i.id.length])).toEqual([
        ["Example", "en", 16],
        ["Example", "en", 16],
      ]);
    }),
  );

  it.effect("一部の URL が失敗しても、残りの記事を返す", () =>
    Effect.gen(function* () {
      const items = yield* rssPlugin.news!(source(["a", "down"])).pipe(
        Effect.provideService(HttpFetch, http({ a: fixture("escaped.xml") })),
      );
      expect(items).toHaveLength(1);
    }),
  );

  it.effect("解析できないフィードはその URL の失敗にし、残りの記事を返す", () =>
    Effect.gen(function* () {
      const items = yield* rssPlugin.news!(source(["a", "broken"])).pipe(
        Effect.provideService(
          HttpFetch,
          http({ a: fixture("escaped.xml"), broken: "<rss><channel><item><title>x</title></rss" }),
        ),
      );
      expect(items).toHaveLength(1);
    }),
  );

  it.effect("全 URL が失敗したら SourceFailure（一時的な失敗なら transient）", () =>
    Effect.gen(function* () {
      const failure = yield* rssPlugin.news!(source(["down"])).pipe(
        Effect.provideService(HttpFetch, http({})),
        Effect.flip,
      );
      expect(failure).toMatchObject({ _tag: "SourceFailure", source: "Example", transient: true });
    }),
  );

  it.effect("options が誤っていれば SourceFailure（transient: false）", () =>
    Effect.gen(function* () {
      const failure = yield* rssPlugin.news!({ ...source([]), options: { urls: "x" } }).pipe(
        Effect.provideService(HttpFetch, http({})),
        Effect.flip,
      );
      expect(failure.transient).toBe(false);
    }),
  );
});
