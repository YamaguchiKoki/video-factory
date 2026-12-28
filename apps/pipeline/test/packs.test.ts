import { describe, expect, it } from "@effect/vitest";
import { GenrePack } from "@vf/domain/Pack/GenrePack";
import * as Schema from "effect/Schema";
import { packs } from "../src/packs.ts";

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
