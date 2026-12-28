import type { ContextRef } from "@vf/domain/Content/NewsItem";
import { HttpFetch, type SourcePlugin, SourceFailure } from "@vf/domain/Content/ports";
import type { SourceConfig } from "@vf/domain/Pack/GenrePack";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** パックの `options` の形。linkPattern の最初のグループを対象（大文字）にする。 */
export const PdfIndexOptions = Schema.Struct({
  url: Schema.String,
  linkPattern: Schema.String,
});

/** 一覧ページの href を集め、パターンに合うものを対象ごとに最初の1つだけ返す。http(s) 以外は捨てる。 */
export const extractPdfLinks = (
  html: string,
  baseUrl: string,
  pattern: RegExp,
): Array<{ subject: string; url: string }> => {
  const seen = new Set<string>();
  const out: Array<{ subject: string; url: string }> = [];
  for (const match of html.matchAll(/href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const raw = match[1] ?? match[2];
    const href = raw?.replaceAll("&amp;", "&");
    if (href === undefined || !URL.canParse(href, baseUrl)) continue;
    const resolved = new URL(href, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
    const subject = resolved.pathname.match(pattern)?.[1]?.toUpperCase();
    if (subject === undefined || seen.has(subject)) continue;
    seen.add(subject);
    out.push({ subject, url: resolved.toString() });
  }
  return out;
};

/** 一覧ページから PDF の参照を取る context ソース（FX Wave）。 */
export const pdfIndexPlugin: SourcePlugin = {
  kind: "html-pdf-index",
  context: (source: SourceConfig) =>
    Effect.gen(function* () {
      const fail = (message: string, transient: boolean) =>
        new SourceFailure({ source: source.name, transient, message });
      const options = yield* Schema.decodeUnknownEffect(PdfIndexOptions)(source.options).pipe(
        Effect.mapError((error) => fail(String(error), false)),
      );
      const pattern = yield* Effect.try({
        try: () => new RegExp(options.linkPattern),
        catch: () => fail(`invalid linkPattern: ${options.linkPattern}`, false),
      });
      const http = yield* HttpFetch;
      const html = yield* http
        .getText(options.url)
        .pipe(Effect.mapError((failure) => fail(failure.message, failure.transient)));
      const links = extractPdfLinks(html, options.url, pattern);
      if (links.length === 0) return yield* fail(`no links match ${options.linkPattern}`, false);
      return links.map(({ subject, url }): ContextRef => ({
        source: source.name,
        subject,
        label: `${source.name} ${subject}`,
        url,
      }));
    }),
};
