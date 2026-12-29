import { describe, expect, it } from "@effect/vitest";
import { HttpFailure, HttpFetch } from "@vf/domain/Content/ports";
import type { SourceConfig } from "@vf/domain/Pack/GenrePack";
import * as Effect from "effect/Effect";
import { extractPdfLinks, pdfIndexPlugin } from "../src/pdfIndex.ts";

const PAGE = `
<a class="card link-card" href="https://www.example.co.jp/assets/fx/v2/pdf/usd_1.pdf" target="_blank">
<a class="card link-card" href="/assets/fx/v2/pdf/gbp_1.pdf" target="_blank">
<a href="https://www.example.co.jp/assets/fx/v2/pdf/usd_5.pdf">
<a href="https://www.example.co.jp/other/manual.pdf">
`;
const PATTERN = "/assets/fx/v2/pdf/([a-z]{3})_\\d+\\.pdf$";

const source: SourceConfig = {
  kind: "html-pdf-index",
  name: "Wave",
  role: "context",
  options: { url: "https://www.example.co.jp/fx/wave/", linkPattern: PATTERN },
};

const http = (page: string | null) =>
  HttpFetch.of({
    getText: (url) =>
      page === null
        ? Effect.fail(new HttpFailure({ url, status: 500, transient: true, message: "down" }))
        : Effect.succeed(page),
    getBytes: (url) =>
      Effect.fail(new HttpFailure({ url, status: null, transient: false, message: "unused" })),
  });

describe("extractPdfLinks", () => {
  it("相対リンクを解決し、対象ごとに最初のリンクだけ残す", () => {
    expect(
      extractPdfLinks(PAGE, "https://www.example.co.jp/fx/wave/", new RegExp(PATTERN)),
    ).toEqual([
      { subject: "USD", url: "https://www.example.co.jp/assets/fx/v2/pdf/usd_1.pdf" },
      { subject: "GBP", url: "https://www.example.co.jp/assets/fx/v2/pdf/gbp_1.pdf" },
    ]);
  });

  it("単引用符・= 前後の空白・大文字の HREF も拾い、&amp; を & に戻す", () => {
    const html = `<a href='/assets/fx/v2/pdf/usd_1.pdf'><a href = "/assets/fx/v2/pdf/gbp_1.pdf"><a HREF="/assets/fx/v2/pdf/eur_1.pdf?a=1&amp;b=2">`;
    expect(
      extractPdfLinks(html, "https://www.example.co.jp/fx/wave/", new RegExp(PATTERN)),
    ).toEqual([
      { subject: "USD", url: "https://www.example.co.jp/assets/fx/v2/pdf/usd_1.pdf" },
      { subject: "GBP", url: "https://www.example.co.jp/assets/fx/v2/pdf/gbp_1.pdf" },
      { subject: "EUR", url: "https://www.example.co.jp/assets/fx/v2/pdf/eur_1.pdf?a=1&b=2" },
    ]);
  });

  it("http(s) 以外のリンクは捨てる", () => {
    const html = `<a href="javascript:void(0)//assets/fx/v2/pdf/usd_1.pdf"><a href="ftp://example.co.jp/assets/fx/v2/pdf/eur_1.pdf">`;
    expect(
      extractPdfLinks(html, "https://www.example.co.jp/fx/wave/", new RegExp(PATTERN)),
    ).toEqual([]);
  });
});

describe("pdfIndexPlugin", () => {
  it.effect("ContextRef を返す", () =>
    Effect.gen(function* () {
      const refs = yield* pdfIndexPlugin.context!(source).pipe(
        Effect.provideService(HttpFetch, http(PAGE)),
      );
      expect(refs.map((ref) => [ref.source, ref.subject, ref.label])).toEqual([
        ["Wave", "USD", "Wave USD"],
        ["Wave", "GBP", "Wave GBP"],
      ]);
    }),
  );

  it.effect("リンクが1つも無ければ SourceFailure（transient: false）", () =>
    Effect.gen(function* () {
      const failure = yield* pdfIndexPlugin.context!(source).pipe(
        Effect.provideService(HttpFetch, http("<html></html>")),
        Effect.flip,
      );
      expect(failure).toMatchObject({ _tag: "SourceFailure", transient: false });
    }),
  );

  it.effect("ページを読めなければ HTTP の失敗の transient を引き継ぐ", () =>
    Effect.gen(function* () {
      const failure = yield* pdfIndexPlugin.context!(source).pipe(
        Effect.provideService(HttpFetch, http(null)),
        Effect.flip,
      );
      expect(failure.transient).toBe(true);
    }),
  );
});
