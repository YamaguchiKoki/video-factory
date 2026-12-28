import { describe, expect, it } from "@effect/vitest";
import type { NewsItem } from "@vf/domain/Content/NewsItem";
import { type SourcePlugin, SourceFailure, SourcePlugins } from "@vf/domain/Content/ports";
import type { Draft } from "@vf/domain/Content/Script";
import { Writer, WriterFailure } from "@vf/domain/Content/Writer";
import { PackId, RunId } from "@vf/domain/Episode/aggregate/Episode.id";
import { Newsroom } from "@vf/domain/External/Newsroom.external";
import { PackRegistry } from "@vf/domain/Pack/PackRegistry";
import { HttpFetch } from "@vf/domain/Content/ports";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ArtifactStore, memoryArtifactStore } from "../src/ArtifactStore.ts";
import { ContentNewsroom } from "../src/ContentNewsroom.ts";
import { testPack } from "./fixtures/pack.ts";

const runId = RunId.make("test-pack:2026-12-28");
const packId = PackId.make("test-pack");
const window = { from: "2026-12-28T00:00:00.000Z", to: "2026-12-29T00:00:00.000Z" };
const item = (id: string, source: string, title: string, publishedAt: string): NewsItem => ({
  id,
  source,
  url: `https://example.com/${id}`,
  publishedAt,
  title,
  summary: "",
  language: "en",
});

const headline = (itemId: string) => ({ kind: "headline-card" as const, itemId, headline: "h" });
let n = 0;
const block = (phase: Draft["script"]["greeting"]["phase"], itemId = "a") => ({
  phase,
  scene: headline(itemId),
  utterances: [{ id: `u${(n += 1)}`, text: "はい。", cues: [] }],
});
const goodDraft = (): Draft => ({
  script: {
    title: "t",
    greeting: block("greeting"),
    overview: block("overview"),
    topics: ["topic-1", "topic-2"].map((topicId) => ({
      topicId,
      blocks: [block("premise"), block("detail"), block("deepDive")],
    })),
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

type NewsMode = "ok" | "fail" | "flaky" | "empty";

interface Options {
  readonly newsA?: NewsMode;
  readonly newsB?: NewsMode;
  readonly drafts?: Array<Draft>;
  readonly candidates?: number;
  readonly contextFails?: boolean;
  readonly proposeFailure?: WriterFailure;
  readonly draftFailure?: WriterFailure;
}

/** テスト用の news ソース。mode で成功・失敗・空を切り替える。 */
const news = (name: string, mode: NewsMode = "ok") =>
  mode === "fail" || mode === "flaky"
    ? Effect.fail(new SourceFailure({ source: name, transient: mode === "flaky", message: "down" }))
    : Effect.succeed(
        mode === "empty"
          ? []
          : name === "News A"
            ? [
                item("a", name, "Dollar rises on jobs", "2026-12-28T01:00:00.000Z"),
                item("old", name, "Old story", "2026-12-27T01:00:00.000Z"),
              ]
            : [
                item("b", name, "Yen falls after BOJ", "2026-12-28T02:00:00.000Z"),
                item("dup", name, "Dollar rises on jobs", "2026-12-28T03:00:00.000Z"),
              ],
      );

const setup = (options: Options = {}) => {
  const calls = {
    violations: [] as Array<number>,
    feedback: [] as Array<string | null>,
    previous: [] as Array<string | null>,
  };
  const plugins: Array<SourcePlugin> = [
    {
      kind: "fake-news",
      news: (source) => news(source.name, source.name === "News A" ? options.newsA : options.newsB),
    },
    {
      kind: "fake-context",
      context: (source) =>
        options.contextFails === true
          ? Effect.fail(
              new SourceFailure({ source: source.name, transient: true, message: "timeout" }),
            )
          : Effect.succeed([
              {
                source: source.name,
                subject: "USD",
                label: "Wave USD",
                url: "https://example.com/usd.pdf",
              },
              {
                source: source.name,
                subject: "EUR",
                label: "Wave EUR",
                url: "https://example.com/eur.pdf",
              },
            ]),
    },
  ];
  const drafts = options.drafts ?? [goodDraft()];
  const writer = Writer.of({
    proposeCandidates: () =>
      options.proposeFailure !== undefined
        ? Effect.fail(options.proposeFailure)
        : Effect.succeed(
            [
              {
                title: "ドル高",
                subjects: ["USD"],
                itemIds: ["a"],
                newsImportance: 0.9,
                angle: "x",
              },
              { title: "円安", subjects: ["JPY"], itemIds: ["b"], newsImportance: 0.8, angle: "y" },
            ].slice(0, options.candidates ?? 2),
          ),
    writeOutline: (brief) => {
      calls.feedback.push(brief.feedback);
      return Effect.succeed({ title: "t", sections: [] });
    },
    writeDraft: (brief, _outline, violations, previous) => {
      calls.violations.push(violations.length);
      calls.previous.push(previous === undefined ? null : previous.script.title);
      expect(brief.contexts.map((context) => context.subject)).toEqual(["USD"]);
      if (options.draftFailure !== undefined) return Effect.fail(options.draftFailure);
      const next = drafts.shift();
      return next === undefined
        ? Effect.fail(new WriterFailure({ reason: "no more drafts", transient: false }))
        : Effect.succeed(next);
    },
  });
  const layer = ContentNewsroom.pipe(
    Layer.provideMerge(memoryArtifactStore()),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(SourcePlugins, plugins),
        Layer.succeed(Writer, writer),
        Layer.succeed(
          PackRegistry,
          PackRegistry.of({ find: (id) => (id === "test-pack" ? testPack : undefined) }),
        ),
        Layer.succeed(
          HttpFetch,
          HttpFetch.of({
            getText: () => Effect.die("unused"),
            getBytes: () => Effect.die("unused"),
          }),
        ),
      ),
    ),
  );
  return { calls, layer };
};

// Newsroom の要求の型は ExternalSystemKey なので、Layer が実際に出す型から取る。
type Services = Layer.Success<ReturnType<typeof setup>["layer"]>;

const run = <A, E>(
  effect: Effect.Effect<A, E, Services | RuntimeContext>,
  layer: Layer.Layer<Services>,
) => effect.pipe(Effect.provide(layer), Effect.provide(RuntimeContext.phantom));

const args = { runId, packId, window, inputs: {} };

describe("ContentNewsroom", () => {
  it.effect("collect: 期間内の記事を集めて重複を除き、取得状況と context を書く", () => {
    const { layer } = setup();
    return run(
      Effect.gen(function* () {
        const newsroom = yield* Newsroom;
        const store = yield* ArtifactStore;
        const { artifacts } = yield* newsroom.collect(args);
        expect(Object.keys(artifacts).toSorted()).toEqual(["collect.context", "collect.items"]);
        const collected = JSON.parse((yield* store.getText(artifacts["collect.items"]!))!);
        expect(collected.items.map((i: NewsItem) => i.id)).toEqual(["a", "b"]);
        expect(collected.statuses).toEqual([
          { source: "News A", ok: true, count: 2 },
          { source: "News B", ok: true, count: 2 },
        ]);
      }),
      layer,
    );
  });

  it.effect("collect: 一部のソースが失敗しても続け、失敗を記録する", () => {
    const { layer } = setup({ newsB: "fail" });
    return run(
      Effect.gen(function* () {
        const newsroom = yield* Newsroom;
        const store = yield* ArtifactStore;
        const { artifacts } = yield* newsroom.collect(args);
        const collected = JSON.parse((yield* store.getText(artifacts["collect.items"]!))!);
        expect(collected.statuses[1]).toEqual({
          source: "News B",
          ok: false,
          count: 0,
          error: "down",
        });
      }),
      layer,
    );
  });

  it.effect("collect: news ソースが全部失敗するか記事が無ければ、恒久的な StageFailure", () =>
    Effect.gen(function* () {
      for (const options of [
        { newsA: "fail", newsB: "fail" },
        { newsA: "flaky", newsB: "fail" },
        { newsA: "empty", newsB: "empty" },
      ] as const) {
        const { layer } = setup(options);
        const failure = yield* run(
          Effect.gen(function* () {
            return yield* (yield* Newsroom).collect(args);
          }),
          layer,
        ).pipe(Effect.flip);
        expect(failure).toMatchObject({ _tag: "StageFailure", transient: false });
      }
    }),
  );

  it.effect("collect: news ソースが全部一時的に失敗したら、一時的な StageFailure", () => {
    const { layer } = setup({ newsA: "flaky", newsB: "flaky" });
    return run(
      Effect.gen(function* () {
        const failure = yield* (yield* Newsroom).collect(args).pipe(Effect.flip);
        expect(failure).toMatchObject({ _tag: "StageFailure", transient: true });
      }),
      layer,
    );
  });

  it.effect("select: 候補を点数順に選び、足りなければ恒久的な StageFailure", () =>
    Effect.gen(function* () {
      const ok = setup();
      yield* run(
        Effect.gen(function* () {
          const newsroom = yield* Newsroom;
          const store = yield* ArtifactStore;
          const collected = yield* newsroom.collect(args);
          const { artifacts } = yield* newsroom.select({ ...args, inputs: collected.artifacts });
          const selected = JSON.parse((yield* store.getText(artifacts["select.topics"]!))!);
          expect(selected.topics.map((t: { title: string }) => t.title)).toEqual([
            "ドル高",
            "円安",
          ]);
        }),
        ok.layer,
      );
      const short = setup({ candidates: 1 });
      const failure = yield* run(
        Effect.gen(function* () {
          const newsroom = yield* Newsroom;
          const collected = yield* newsroom.collect(args);
          return yield* newsroom.select({ ...args, inputs: collected.artifacts });
        }),
        short.layer,
      ).pipe(Effect.flip);
      expect(failure).toMatchObject({ _tag: "StageFailure", transient: false });
    }),
  );

  it.effect("write: lint に通るまで書き直し、revision 付きの名前で3つ書く", () => {
    const bad = goodDraft();
    const broken: Draft = {
      script: { ...bad.script, title: "broken" },
      short: { ...bad.short, topicId: "topic-9" },
    };
    const { calls, layer } = setup({ drafts: [broken, goodDraft()] });
    return run(
      Effect.gen(function* () {
        const newsroom = yield* Newsroom;
        const store = yield* ArtifactStore;
        const collected = yield* newsroom.collect(args);
        const selected = yield* newsroom.select({ ...args, inputs: collected.artifacts });
        const inputs = { ...collected.artifacts, ...selected.artifacts };
        const { artifacts } = yield* newsroom.write({
          ...args,
          inputs,
          revision: 2,
          feedback: "直して",
        });
        expect(Object.keys(artifacts).toSorted()).toEqual([
          "script.lint-r2",
          "script.r2",
          "script.short-r2",
        ]);
        expect(calls.violations).toEqual([0, 1]);
        // 書き直しには違反した台本を添える。r1 は無いので初回は前回の台本なし。
        expect(calls.previous).toEqual([null, "broken"]);
        expect(calls.feedback).toEqual(["直して"]);
        const lint = JSON.parse((yield* store.getText(artifacts["script.lint-r2"]!))!);
        expect(lint).toEqual({ passed: true, attempts: 2, violations: [] });
      }),
      layer,
    );
  });

  it.effect("write: 差し戻しの書き直しには、前の revision の台本を添える", () => {
    const first = goodDraft();
    const previousDraft: Draft = { ...first, script: { ...first.script, title: "r1" } };
    const { calls, layer } = setup({ drafts: [previousDraft, goodDraft(), goodDraft()] });
    return run(
      Effect.gen(function* () {
        const newsroom = yield* Newsroom;
        const collected = yield* newsroom.collect(args);
        const selected = yield* newsroom.select({ ...args, inputs: collected.artifacts });
        // Saga は承認前の台本を inputs に入れないので、inputs は collect と select の成果物だけ。
        const inputs = { ...collected.artifacts, ...selected.artifacts };
        yield* newsroom.write({ ...args, inputs, revision: 1, feedback: null });
        yield* newsroom.write({ ...args, inputs, revision: 2, feedback: "直して" });
        // 差し戻しが無ければ（再試行で revision だけ進んでいても）前の台本は添えない。
        yield* newsroom.write({ ...args, inputs, revision: 3, feedback: null });
        expect(calls.previous).toEqual([null, "r1", null]);
      }),
      layer,
    );
  });

  it.effect("write: 上限まで違反が残れば、警告として残してレビューへ回す", () => {
    const bad = goodDraft();
    const broken = (): Draft => ({ ...bad, short: { ...bad.short, topicId: "topic-9" } });
    const { layer } = setup({ drafts: [broken(), broken()] });
    return run(
      Effect.gen(function* () {
        const newsroom = yield* Newsroom;
        const store = yield* ArtifactStore;
        const collected = yield* newsroom.collect(args);
        const selected = yield* newsroom.select({ ...args, inputs: collected.artifacts });
        const inputs = { ...collected.artifacts, ...selected.artifacts };
        const { artifacts } = yield* newsroom.write({
          ...args,
          inputs,
          revision: 1,
          feedback: null,
        });
        const lint = JSON.parse((yield* store.getText(artifacts["script.lint-r1"]!))!);
        expect(lint.passed).toBe(false);
        expect(lint.attempts).toBe(2);
        expect(lint.violations[0].rule).toBe("structure");
      }),
      layer,
    );
  });

  it.effect("collect: context ソースが失敗しても続け、失敗を記録する", () => {
    const { layer } = setup({ contextFails: true });
    return run(
      Effect.gen(function* () {
        const newsroom = yield* Newsroom;
        const store = yield* ArtifactStore;
        const { artifacts } = yield* newsroom.collect(args);
        const context = JSON.parse((yield* store.getText(artifacts["collect.context"]!))!);
        expect(context).toEqual({
          refs: [],
          statuses: [{ source: "Wave", ok: false, count: 0, error: "timeout" }],
        });
      }),
      layer,
    );
  });

  it.effect("select: Writer の失敗は transient を引き継いだ StageFailure になる", () =>
    Effect.gen(function* () {
      for (const transient of [true, false]) {
        const { layer } = setup({
          proposeFailure: new WriterFailure({ reason: "overloaded", transient }),
        });
        const failure = yield* run(
          Effect.gen(function* () {
            const newsroom = yield* Newsroom;
            const collected = yield* newsroom.collect(args);
            return yield* newsroom.select({ ...args, inputs: collected.artifacts });
          }),
          layer,
        ).pipe(Effect.flip);
        expect(failure).toMatchObject({ _tag: "StageFailure", reason: "overloaded", transient });
      }
    }),
  );

  it.effect("write: Writer の一時的な失敗は、一時的な StageFailure になる", () => {
    const { layer } = setup({
      draftFailure: new WriterFailure({ reason: "rate limited", transient: true }),
    });
    return run(
      Effect.gen(function* () {
        const newsroom = yield* Newsroom;
        const collected = yield* newsroom.collect(args);
        const selected = yield* newsroom.select({ ...args, inputs: collected.artifacts });
        const inputs = { ...collected.artifacts, ...selected.artifacts };
        const failure = yield* newsroom
          .write({ ...args, inputs, revision: 1, feedback: null })
          .pipe(Effect.flip);
        expect(failure).toMatchObject({
          _tag: "StageFailure",
          reason: "rate limited",
          transient: true,
        });
      }),
      layer,
    );
  });

  it.effect("write: collect.context が inputs に無ければ、恒久的な StageFailure", () => {
    const { layer } = setup();
    return run(
      Effect.gen(function* () {
        const newsroom = yield* Newsroom;
        const collected = yield* newsroom.collect(args);
        const selected = yield* newsroom.select({ ...args, inputs: collected.artifacts });
        const { "collect.context": _dropped, ...rest } = {
          ...collected.artifacts,
          ...selected.artifacts,
        };
        const failure = yield* newsroom
          .write({ ...args, inputs: rest, revision: 1, feedback: null })
          .pipe(Effect.flip);
        expect(failure).toMatchObject({ _tag: "StageFailure", transient: false });
        expect(failure.reason).toContain("collect.context");
      }),
      layer,
    );
  });

  it.effect("前のステージの成果物が無ければ、恒久的な StageFailure", () => {
    const { layer } = setup();
    return run(
      Effect.gen(function* () {
        const failure = yield* (yield* Newsroom).select(args).pipe(Effect.flip);
        expect(failure).toMatchObject({ _tag: "StageFailure", transient: false });
      }),
      layer,
    );
  });
});
