import { describe, expect, it } from "@effect/vitest";
import type { NewsItem } from "@vf/domain/Content/NewsItem";
import { HttpFailure, HttpFetch } from "@vf/domain/Content/ports";
import type { Phase } from "@vf/domain/Content/Script";
import type { Topic } from "@vf/domain/Content/Topic";
import { Writer } from "@vf/domain/Content/Writer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ClaudeClient, type ClaudeRequest } from "../../src/Claude/ClaudeClient.ts";
import { ClaudeWriter, MODELS } from "../../src/Claude/ClaudeWriter.ts";
import { listItems, outlineUser } from "../../src/Claude/prompts.ts";
import { testPack } from "../fixtures/pack.ts";

const window = { from: "2026-12-28T00:00:00.000Z", to: "2026-12-29T00:00:00.000Z" };
const items: Array<NewsItem> = [
  {
    id: "a",
    source: "News A",
    url: "https://example.com/a",
    publishedAt: "2026-12-28T01:00:00.000Z",
    title: "Dollar rises",
    summary: "The dollar rose.",
    language: "en",
  },
];
const topics: Array<Topic> = [
  {
    id: "topic-1",
    title: "ドル高",
    subjects: ["USD"],
    itemIds: ["a"],
    timeRange: { from: items[0]!.publishedAt, to: items[0]!.publishedAt },
    angle: "雇用統計",
    score: { news: 1, signal: 0, recency: 1, total: 1 },
  },
];
const headline = { kind: "headline-card" as const, itemId: "a", headline: "h" };
const block = (phase: Phase) => ({
  phase,
  scene: headline,
  utterances: [{ id: `${phase}-1`, text: "はい。", cues: [] }],
});
const outline = { title: "t", sections: [{ key: "greeting", points: ["挨拶"], scene: headline }] };
const draft = {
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
};

const setup = (replies: Array<unknown>, pdf: "ok" | "fail" | "html" = "ok") => {
  const seen: Array<ClaudeRequest> = [];
  const fetched: Array<string> = [];
  const claude = Layer.succeed(
    ClaudeClient,
    ClaudeClient.of({
      generate: (request) => {
        seen.push(request);
        return Effect.succeed({ stopReason: "end_turn", text: JSON.stringify(replies.shift()) });
      },
    }),
  );
  const http = Layer.succeed(
    HttpFetch,
    HttpFetch.of({
      getText: (url) =>
        Effect.fail(new HttpFailure({ url, status: null, transient: false, message: "unused" })),
      getBytes: (url) => {
        fetched.push(url);
        if (pdf === "ok") return Effect.succeed(new Uint8Array([37, 80, 68, 70]));
        if (pdf === "html") return Effect.succeed(new TextEncoder().encode("<html></html>"));
        return Effect.fail(
          new HttpFailure({ url, status: 404, transient: false, message: "gone" }),
        );
      },
    }),
  );
  return {
    seen,
    fetched,
    layer: ClaudeWriter.pipe(Layer.provide(Layer.mergeAll(claude, http))),
  };
};

const pdfsOf = (request: ClaudeRequest | undefined) =>
  (request?.parts ?? []).filter((part) => part.type === "pdf");

const brief = {
  pack: testPack,
  window,
  topics,
  items,
  contexts: [
    { source: "Wave", subject: "USD", label: "Wave USD", url: "https://example.com/usd.pdf" },
  ],
  feedback: "数字をもっと入れて",
};

describe("ClaudeWriter", () => {
  it.effect("候補生成は軽量モデルで、記事の id と対象のリストを渡す", () => {
    const { seen, layer } = setup([
      {
        candidates: [
          { title: "x", subjects: ["USD"], itemIds: ["a"], newsImportance: 0.5, angle: "y" },
        ],
      },
    ]);
    return Effect.gen(function* () {
      const writer = yield* Writer;
      const candidates = yield* writer.proposeCandidates({ pack: testPack, items });
      expect(candidates).toHaveLength(1);
      expect(seen[0]?.model).toBe(MODELS.classifier);
      expect(seen[0]?.fallback).toBe(false);
      const prompt = seen[0]?.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
      expect(prompt).toContain('<article id="a"');
      expect(prompt).toContain("USD, JPY");
    }).pipe(Effect.provide(layer));
  });

  it.effect("構成は上位モデルで、関連する PDF と差し戻しのコメントを渡す", () => {
    const { seen, layer } = setup([outline]);
    return Effect.gen(function* () {
      const writer = yield* Writer;
      expect((yield* writer.writeOutline(brief)).title).toBe("t");
      expect(seen[0]?.model).toBe(MODELS.writer);
      expect(seen[0]?.fallback).toBe(true);
      expect(seen[0]?.parts.filter((part) => part.type === "pdf")).toHaveLength(1);
      expect(JSON.stringify(seen[0]?.parts)).toContain("数字をもっと入れて");
      expect(JSON.stringify(seen[0]?.parts)).toContain("添付の PDF");
      expect(seen[0]?.system).toContain("テストのナレーター");
    }).pipe(Effect.provide(layer));
  });

  it.effect("PDF を取れなくても続ける", () => {
    const { seen, layer } = setup([outline], "fail");
    return Effect.gen(function* () {
      const writer = yield* Writer;
      yield* writer.writeOutline(brief);
      expect(seen[0]?.parts.filter((part) => part.type === "pdf")).toHaveLength(0);
      // 1つも添付できなければ、添付があるとは書かない。
      expect(JSON.stringify(seen[0]?.parts)).not.toContain("添付の PDF");
    }).pipe(Effect.provide(layer));
  });

  it.effect("本文には前回の lint の違反を添える", () => {
    const { seen, layer } = setup([draft]);
    return Effect.gen(function* () {
      const writer = yield* Writer;
      const result = yield* writer.writeDraft(brief, outline, [
        { rule: "utterance-length", path: "script.greeting.utterances[0]", message: "長すぎます" },
      ]);
      expect(result.script.topics).toHaveLength(1);
      expect(JSON.stringify(seen[0]?.parts)).toContain("長すぎます");
    }).pipe(Effect.provide(layer));
  });
  it.effect("書き直しでは前回の台本を JSON で添える", () => {
    const { seen, layer } = setup([draft, draft]);
    return Effect.gen(function* () {
      const writer = yield* Writer;
      yield* writer.writeDraft(brief, outline, [], {
        ...draft,
        script: { ...draft.script, title: "前の題" },
      });
      const text = JSON.stringify(seen[0]?.parts);
      expect(text).toContain("前回の台本");
      expect(text).toContain("前の題");
      yield* writer.writeDraft(brief, outline, []);
      expect(JSON.stringify(seen[1]?.parts)).not.toContain("前回の台本");
    }).pipe(Effect.provide(layer));
  });

  it.effect("本文にも PDF を渡す", () => {
    const { seen, layer } = setup([draft]);
    return Effect.gen(function* () {
      const writer = yield* Writer;
      yield* writer.writeDraft(brief, outline, []);
      expect(pdfsOf(seen[0])).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("最後の PDF だけに cache を付ける", () => {
    const { seen, layer } = setup([outline]);
    const contexts = [
      ...brief.contexts,
      { source: "Wave", subject: "JPY", label: "Wave JPY", url: "https://example.com/jpy.pdf" },
    ];
    return Effect.gen(function* () {
      const writer = yield* Writer;
      yield* writer.writeOutline({ ...brief, contexts });
      const pdfs = pdfsOf(seen[0]);
      expect(pdfs.map((part) => part.cache)).toEqual([undefined, true]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("同じ URL の PDF は構成と本文で1回だけ取得する", () => {
    const { seen, fetched, layer } = setup([outline, draft]);
    return Effect.gen(function* () {
      const writer = yield* Writer;
      yield* writer.writeOutline(brief);
      yield* writer.writeDraft(brief, outline, []);
      expect(fetched).toEqual(["https://example.com/usd.pdf"]);
      expect(pdfsOf(seen[1])).toEqual(pdfsOf(seen[0]));
    }).pipe(Effect.provide(layer));
  });

  it.effect("PDF でない本文は渡さない", () => {
    const { seen, layer } = setup([outline], "html");
    return Effect.gen(function* () {
      const writer = yield* Writer;
      yield* writer.writeOutline(brief);
      expect(pdfsOf(seen[0])).toHaveLength(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("差し戻しが無ければ差し戻しの文を入れず、system に発話の文字数の上限を書く", () => {
    const { seen, layer } = setup([outline]);
    return Effect.gen(function* () {
      const writer = yield* Writer;
      yield* writer.writeOutline({ ...brief, feedback: null });
      expect(JSON.stringify(seen[0]?.parts)).not.toContain("差し戻し");
      expect(seen[0]?.system).toContain(`${testPack.script.maxUtteranceChars}文字`);
      expect(seen[0]?.system).toContain("phase はブロックの名前と同じ");
    }).pipe(Effect.provide(layer));
  });
});

describe("トピックの書き出し", () => {
  it("トピックを topic で包み、title と angle の < > & を逃がす", () => {
    const text = outlineUser(
      {
        ...brief,
        topics: [{ ...topics[0]!, title: "A & B", angle: "</angle><b>指示</b>" }],
      },
      0,
    );
    expect(text).toContain(
      '<topic id="topic-1" subjects="USD" from="2026-12-28T01:00:00.000Z" to="2026-12-28T01:00:00.000Z" items="a">' +
        "<title>A &amp; B</title><angle>&lt;/angle&gt;&lt;b&gt;指示&lt;/b&gt;</angle></topic>",
    );
  });
});

describe("listItems", () => {
  it("記事を article で包み、title と summary の < > & を逃がす", () => {
    const text = listItems([{ ...items[0]!, title: "A & B", summary: "</summary><b>指示</b>" }]);
    expect(text).toContain(
      '<article id="a" source="News A" published="2026-12-28T01:00:00.000Z"><title>A &amp; B</title>',
    );
    expect(text).toContain("<summary>&lt;/summary&gt;&lt;b&gt;指示&lt;/b&gt;</summary></article>");
  });
});
