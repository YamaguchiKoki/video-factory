import { describe, expect, it } from "@effect/vitest";
import { makeScriptSchemas } from "@vf/domain/Content/Script";
import { GenrePack } from "@vf/domain/Pack/GenrePack";
import { PdfIndexOptions } from "@vf/source-html-pdf-index/pdfIndex";
import { RssOptions } from "@vf/source-rss/rss";
import * as Schema from "effect/Schema";
import { sourcePlugins } from "../../src/outbound/sourcePlugins.ts";
import { packs } from "../../src/pipeline/packs.ts";

describe("packs", () => {
  it.each(packs.map((pack) => [pack.id, pack] as const))(
    "%s は GenrePack として正しい",
    (_id, pack) => {
      expect(() => Schema.decodeUnknownSync(GenrePack)(pack)).not.toThrow();
    },
  );

  it("id が重複しない", () => {
    const ids = packs.map((pack) => pack.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

const OPTIONS: Record<string, Schema.Decoder<unknown>> = {
  rss: RssOptions,
  "html-pdf-index": PdfIndexOptions,
};

describe("パックのコンテンツ設定", () => {
  for (const pack of packs) {
    it(`${pack.id}: 各ソースに role に合うプラグインがあり、options がそのスキーマに合う`, () => {
      for (const source of pack.sources) {
        const plugin = sourcePlugins.find((candidate) => candidate.kind === source.kind);
        expect(plugin, source.name).toBeDefined();
        expect(source.role === "news" ? plugin?.news : plugin?.context, source.name).toBeDefined();
        expect(() => Schema.decodeUnknownSync(OPTIONS[source.kind]!)(source.options)).not.toThrow();
      }
    });

    it(`${pack.id}: ビジュアル種別がすべて既知で、news ソースがある`, () => {
      expect(() => makeScriptSchemas(pack.visuals)).not.toThrow();
      expect(pack.sources.some((source) => source.role === "news")).toBe(true);
    });
  }
});
