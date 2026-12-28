import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { makeScriptSchemas } from "../../src/Content/Script.ts";

const block = (phase: string, scene: unknown) => ({
  phase,
  scene,
  utterances: [{ id: `${phase}-1`, text: "こんにちは。", cues: [] }],
});
const headline = { kind: "headline-card", itemId: "a", headline: "見出し" };
const chart = {
  kind: "price-chart",
  pair: "USDJPY",
  tf: "M5",
  range: { from: "2026-12-28T00:00:00.000Z", to: "2026-12-28T06:00:00.000Z" },
};

describe("makeScriptSchemas", () => {
  const schemas = makeScriptSchemas({ scenes: ["headline-card"], cues: ["event-marker"] });

  it("有効なビジュアル種別だけの台本を受け入れる", () => {
    const script = {
      title: "t",
      greeting: block("greeting", headline),
      overview: block("overview", headline),
      topics: [{ topicId: "topic-1", blocks: [block("premise", headline)] }],
      closing: block("closing", headline),
    };
    expect(Schema.decodeUnknownSync(schemas.Script)(script).title).toBe("t");
  });

  it("パックで有効でないビジュアル種別は拒否する", () => {
    const script = {
      title: "t",
      greeting: block("greeting", chart),
      overview: block("overview", headline),
      topics: [],
      closing: block("closing", headline),
    };
    expect(() => Schema.decodeUnknownSync(schemas.Script)(script)).toThrow();
  });

  it("cue を発話に付けられる", () => {
    const short = {
      title: "s",
      topicId: "topic-1",
      hook: {
        ...block("hook", headline),
        utterances: [
          {
            id: "h-1",
            text: "速報です。",
            cues: [{ kind: "event-marker", at: "2026-12-28T01:30:00.000Z", label: "米CPI" }],
          },
        ],
      },
      summary: block("summary", headline),
      cta: block("cta", headline),
    };
    expect(Schema.decodeUnknownSync(schemas.Short)(short).hook.utterances[0]?.cues).toHaveLength(1);
  });

  it("知らないビジュアル種別を指定するとエラーになる", () => {
    expect(() => makeScriptSchemas({ scenes: ["hologram"], cues: [] })).toThrow(/hologram/);
  });
});
