import { describe, expect, it } from "@effect/vitest";
import type { NewsItem } from "../../src/Content/NewsItem.ts";
import type { Block, Draft } from "../../src/Content/Script.ts";
import { lintScript } from "../../src/Content/ScriptLint.ts";
import type { Topic } from "../../src/Content/Topic.ts";

const window = { from: "2026-12-28T00:00:00.000Z", to: "2026-12-29T00:00:00.000Z" };
const rules = { maxUtteranceChars: 20, maxLintRetries: 2, minVerbatimChars: 12 };
const items: Array<NewsItem> = [
  {
    id: "a",
    source: "s",
    url: "https://example.com/a",
    publishedAt: "2026-12-28T01:00:00.000Z",
    title: "Dollar jumps after strong payrolls",
    summary: "",
    language: "en",
  },
];
const topics: Array<Topic> = [
  {
    id: "topic-1",
    title: "t",
    subjects: ["USD"],
    itemIds: ["a"],
    timeRange: { from: items[0]!.publishedAt, to: items[0]!.publishedAt },
    angle: "",
    score: { news: 1, signal: 0, recency: 1, total: 1 },
  },
];
let counter = 0;
const block = (phase: Block["phase"], over: Partial<Block> = {}): Block => ({
  phase,
  scene: { kind: "headline-card", itemId: "a", headline: "h" },
  utterances: [{ id: `u${(counter += 1)}`, text: "短い発話です。", cues: [] }],
  ...over,
});
const valid = (): Draft => ({
  script: {
    title: "t",
    greeting: block("greeting"),
    overview: block("overview"),
    topics: [
      { topicId: "topic-1", blocks: [block("premise"), block("detail"), block("deepDive")] },
    ],
    closing: block("closing"),
  },
  short: {
    title: "s",
    topicId: "topic-1",
    hook: block("hook"),
    summary: block("summary"),
    cta: block("cta"),
  },
});
const lint = (draft: Draft) =>
  lintScript({ ...draft, topics, items, window, rules }).map((v) => `${v.rule} ${v.path}`);

describe("lintScript", () => {
  it("正しい台本には違反が無い", () => {
    expect(lint(valid())).toEqual([]);
  });

  it("トピックのブロックの並びが違えば structure", () => {
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: {
        ...draft.script,
        topics: [{ topicId: "topic-1", blocks: [block("premise"), block("deepDive")] }],
      },
    };
    expect(lint(broken)).toEqual(["structure script.topics[0]"]);
  });

  it("選んでいないトピックや順番違いは structure", () => {
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: { ...draft.script, topics: [{ ...draft.script.topics[0]!, topicId: "topic-9" }] },
      short: { ...draft.short, topicId: "topic-9" },
    };
    expect(lint(broken)).toEqual(["structure script.topics", "structure short.topicId"]);
  });

  it("長すぎる発話は utterance-length、重複した id は utterance-id", () => {
    const draft = valid();
    const long = "あ".repeat(21);
    const broken: Draft = {
      ...draft,
      script: {
        ...draft.script,
        greeting: block("greeting", { utterances: [{ id: "dup", text: long, cues: [] }] }),
        closing: block("closing", { utterances: [{ id: "dup", text: "終わり。", cues: [] }] }),
      },
    };
    expect(lint(broken)).toEqual([
      "utterance-length script.greeting.utterances[0]",
      "utterance-id script.closing.utterances[0]",
    ]);
  });

  it("対象期間の外の cue と chart は time-range", () => {
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: {
        ...draft.script,
        overview: block("overview", {
          scene: {
            kind: "price-chart",
            pair: "USDJPY",
            tf: "M5",
            range: { from: "2026-12-27T00:00:00.000Z", to: "2026-12-28T01:00:00.000Z" },
          },
          utterances: [
            {
              id: "cue",
              text: "発表です。",
              cues: [{ kind: "event-marker", at: "2026-12-30T00:00:00.000Z", label: "x" }],
            },
          ],
        }),
      },
    };
    expect(lint(broken)).toEqual([
      "time-range script.overview.scene",
      "time-range script.overview.utterances[0].cues[0]",
    ]);
  });

  it("対象期間は from <= t < to。終端ちょうどの cue は外、チャートの終わりは終端まで許す", () => {
    const draft = valid();
    const edge: Draft = {
      ...draft,
      script: {
        ...draft.script,
        overview: block("overview", {
          scene: {
            kind: "price-chart",
            pair: "USDJPY",
            tf: "M5",
            range: { from: window.from, to: window.to },
          },
          utterances: [
            {
              id: "edge",
              text: "発表です。",
              cues: [{ kind: "event-marker", at: window.to, label: "x" }],
            },
          ],
        }),
      },
    };
    expect(lint(edge)).toEqual(["time-range script.overview.utterances[0].cues[0]"]);
  });

  it("参照記事に無い itemId は item-ref、トピックと合わない通貨は subject", () => {
    const draft = valid();
    const [premise, detail, deepDive] = draft.script.topics[0]!.blocks;
    const broken: Draft = {
      ...draft,
      script: {
        ...draft.script,
        topics: [
          {
            topicId: "topic-1",
            blocks: [
              { ...premise!, scene: { kind: "headline-card", itemId: "ghost", headline: "h" } },
              {
                ...detail!,
                scene: {
                  kind: "price-chart",
                  pair: "EURGBP",
                  tf: "M5",
                  range: { from: "2026-12-28T00:00:00.000Z", to: "2026-12-28T06:00:00.000Z" },
                },
              },
              deepDive!,
            ],
          },
        ],
      },
    };
    expect(lint(broken)).toEqual([
      "item-ref script.topics[0].blocks[0].scene",
      "subject script.topics[0].blocks[1].scene",
    ]);
  });

  it("参照記事の見出しを長く写すと verbatim", () => {
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: {
        ...draft.script,
        greeting: block("greeting", {
          utterances: [{ id: "copy", text: "dollar  JUMPS after", cues: [] }],
        }),
      },
    };
    expect(lint(broken)).toEqual(["verbatim script.greeting.utterances[0]"]);
  });

  it("並びが違うセクションでも中身は検査する", () => {
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: {
        ...draft.script,
        topics: [
          {
            topicId: "topic-1",
            blocks: [
              block("premise"),
              block("deepDive", { utterances: [{ id: "long", text: "あ".repeat(21), cues: [] }] }),
            ],
          },
        ],
      },
    };
    expect(lint(broken)).toEqual([
      "structure script.topics[0]",
      "utterance-length script.topics[0].blocks[1].utterances[0]",
    ]);
  });

  it("発話の無いブロックは structure", () => {
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: { ...draft.script, greeting: block("greeting", { utterances: [] }) },
    };
    expect(lint(broken)).toEqual(["structure script.greeting"]);
  });

  it("期待と違う phase のブロックは structure", () => {
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: { ...draft.script, overview: block("detail") },
    };
    expect(lint(broken)).toEqual(["structure script.overview"]);
  });

  it("from が to より後のチャート期間は time-range", () => {
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: {
        ...draft.script,
        overview: block("overview", {
          scene: {
            kind: "price-chart",
            pair: "USDJPY",
            tf: "M5",
            range: { from: "2026-12-28T06:00:00.000Z", to: "2026-12-28T01:00:00.000Z" },
          },
        }),
      },
    };
    expect(lint(broken)).toEqual(["time-range script.overview.scene"]);
  });

  it("本編とショートで発話 id が重複すればショート側が utterance-id", () => {
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: {
        ...draft.script,
        greeting: block("greeting", {
          utterances: [{ id: "same", text: "こんにちは。", cues: [] }],
        }),
      },
      short: {
        ...draft.short,
        hook: block("hook", { utterances: [{ id: "same", text: "注目です。", cues: [] }] }),
      },
    };
    expect(lint(broken)).toEqual(["utterance-id short.hook.utterances[0]"]);
  });

  it("日本語のソース見出しを長く写すと verbatim", () => {
    const jaItems: Array<NewsItem> = [
      {
        ...items[0]!,
        title: "ドル円が急伸し一時百五十五円を突破した",
        language: "ja",
      },
    ];
    const draft = valid();
    const broken: Draft = {
      ...draft,
      script: {
        ...draft.script,
        greeting: block("greeting", {
          utterances: [{ id: "ja", text: "ドル円が急伸し一時百五十五円", cues: [] }],
        }),
      },
    };
    const found = lintScript({ ...broken, topics, items: jaItems, window, rules });
    expect(found.map((v) => `${v.rule} ${v.path}`)).toEqual([
      "verbatim script.greeting.utterances[0]",
    ]);
    expect(found[0]!.message).toContain("「ドル円が急伸し一時百五十」");
  });
});
