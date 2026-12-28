import { itemIdOf } from "@vf/domain/Content/itemId";
import type { NewsItem } from "@vf/domain/Content/NewsItem";
import { HttpFailure, HttpFetch, type SourcePlugin, SourceFailure } from "@vf/domain/Content/ports";
import type { SourceConfig } from "@vf/domain/Pack/GenrePack";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { XMLParser } from "fast-xml-parser";

/** パックの `options` の形。 */
export const RssOptions = Schema.Struct({
  urls: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
  language: Schema.Literals(["en", "ja"]),
});

/** 要約の長さの上限（文字）。LLM に渡す量を抑える。 */
const MAX_SUMMARY_CHARS = 600;

export interface RawRssItem {
  readonly title: string;
  readonly link: string;
  readonly publishedAt: string;
  readonly summary: string;
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  rsquo: "\u2019",
  lsquo: "\u2018",
  rdquo: "\u201D",
  ldquo: "\u201C",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  laquo: "\u00AB",
  raquo: "\u00BB",
  copy: "\u00A9",
  reg: "\u00AE",
  trade: "\u2122",
  yen: "\u00A5",
  euro: "\u20AC",
  pound: "\u00A3",
};

/** 数値参照を文字にする。範囲外・サロゲート・数値でないものは参照のまま返す。 */
const fromCodePoint = (whole: string, code: number): string =>
  Number.isNaN(code) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)
    ? whole
    : String.fromCodePoint(code);

/** HTML の断片を平文にする。タグを除き、実体参照を戻し、空白をまとめる。 */
export const stripHtml = (html: string): string =>
  html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
      if (name.startsWith("#x") || name.startsWith("#X")) {
        return fromCodePoint(whole, Number.parseInt(name.slice(2), 16));
      }
      if (name.startsWith("#")) return fromCodePoint(whole, Number.parseInt(name.slice(1), 10));
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .trim();

const parser = new XMLParser({
  ignoreAttributes: true,
  parseTagValue: false,
  trimValues: true,
  processEntities: true,
  htmlEntities: false,
  isArray: (_name, jpath) => jpath === "rss.channel.item",
});

const text = (value: unknown): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : "";

const isHttpUrl = (link: string): boolean =>
  URL.canParse(link) && /^https?:$/.test(new URL(link).protocol);

/**
 * RSS 2.0 を読む。リンクか日時の読めない記事は捨てる。本文は `description`
 * （CDATA の HTML でも、実体参照でエスケープした HTML でもよい）を平文にした要約。
 */
export const parseRss = (xml: string): Array<RawRssItem> => {
  const doc = parser.parse(xml) as {
    rss?: { channel?: { item?: Array<Record<string, unknown>> } };
  };
  // channel が無いものは RSS 2.0 ではない（HTML の中継ページ、空文字、Atom、RDF）。item が無いだけなら 0 件。
  if (typeof doc.rss?.channel !== "object" || doc.rss.channel === null) {
    throw new Error("not an RSS 2.0 document");
  }
  return (doc.rss.channel.item ?? []).flatMap((item) => {
    const link = text(item["link"]).trim();
    const at = Date.parse(text(item["pubDate"]));
    // 記事 id は URL を正規化して作る（new URL）。読めないリンクは捨て、ソース全体を落とさない。
    if (!isHttpUrl(link) || !Number.isFinite(at)) return [];
    const summary = Array.from(stripHtml(text(item["description"])))
      .slice(0, MAX_SUMMARY_CHARS)
      .join("");
    return [
      {
        title: stripHtml(text(item["title"])),
        link,
        publishedAt: new Date(at).toISOString(),
        summary,
      },
    ];
  });
};

/** RSS のソース。複数の URL を並行で読み、一部が失敗しても残りを返す。 */
export const rssPlugin: SourcePlugin = {
  kind: "rss",
  news: (source: SourceConfig) =>
    Effect.gen(function* () {
      const options = yield* Schema.decodeUnknownEffect(RssOptions)(source.options).pipe(
        Effect.mapError(
          (error) =>
            new SourceFailure({ source: source.name, transient: false, message: String(error) }),
        ),
      );
      const http = yield* HttpFetch;
      const results = yield* Effect.forEach(
        options.urls,
        (url) =>
          http.getText(url).pipe(
            // 解析の例外は defect にせず、この URL の失敗として記録する（spec §4.1 のソース単位の失敗）。
            Effect.flatMap((xml) =>
              Effect.try({
                try: () => parseRss(xml),
                catch: (cause) =>
                  new HttpFailure({
                    url,
                    status: null,
                    transient: false,
                    message: `could not parse the feed: ${cause instanceof Error ? cause.message : String(cause)}`,
                  }),
              }),
            ),
            Effect.result,
          ),
        { concurrency: "unbounded" },
      );
      const failures = results.filter(Result.isFailure).map((result) => result.failure);
      const pages = results.filter(Result.isSuccess).map((result) => result.success);
      for (const failure of failures) {
        yield* Effect.logWarning(`rss ${source.name}: ${failure.url} failed: ${failure.message}`);
      }
      if (pages.length === 0) {
        return yield* new SourceFailure({
          source: source.name,
          transient: failures.some((failure) => failure.transient),
          message: failures.map((failure) => `${failure.url}: ${failure.message}`).join("; "),
        });
      }
      return yield* Effect.forEach(pages.flat(), (raw) =>
        itemIdOf(raw.link).pipe(
          Effect.map((id): NewsItem => ({
            id,
            source: source.name,
            url: raw.link,
            publishedAt: raw.publishedAt,
            title: raw.title,
            summary: raw.summary,
            language: options.language,
          })),
        ),
      );
    }),
};
