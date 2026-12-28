import { describe, expect, it } from "@effect/vitest";
import { findPlugin, HttpFailure, SourceFailure } from "../../src/Content/ports.ts";
import { WriterFailure } from "../../src/Content/Writer.ts";

describe("ports", () => {
  it("kind でプラグインを引く", () => {
    const plugins = [{ kind: "rss" }, { kind: "html-pdf-index" }];
    expect(findPlugin(plugins, "rss")?.kind).toBe("rss");
    expect(findPlugin(plugins, "atom")).toBeUndefined();
  });

  it("失敗は一時的かどうかを持つ", () => {
    expect(
      new HttpFailure({ url: "u", status: 503, transient: true, message: "m" }).transient,
    ).toBe(true);
    expect(new SourceFailure({ source: "s", transient: false, message: "m" })._tag).toBe(
      "SourceFailure",
    );
    expect(new WriterFailure({ reason: "r", transient: false })._tag).toBe("WriterFailure");
  });
});
