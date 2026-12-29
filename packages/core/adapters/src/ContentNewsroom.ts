import { dedupeItems, inWindow } from "@vf/domain/Content/dedupe";
import {
  CollectedContext,
  CollectedItems,
  type ContextRef,
  type NewsItem,
  type SourceStatus,
} from "@vf/domain/Content/NewsItem";
import {
  findPlugin,
  HttpFetch,
  type SourceFailure,
  type SourcePlugin,
  SourcePlugins,
} from "@vf/domain/Content/ports";
import { type Draft, makeScriptSchemas } from "@vf/domain/Content/Script";
import { LintReport, lintScript, type Violation } from "@vf/domain/Content/ScriptLint";
import { scoreCandidates, selectTopics, validateDrafts } from "@vf/domain/Content/selection";
import { SelectedTopics } from "@vf/domain/Content/Topic";
import { type ScriptBrief, Writer, type WriterFailure } from "@vf/domain/Content/Writer";
import type { RunId } from "@vf/domain/Episode/aggregate/Episode.id";
import { Newsroom } from "@vf/domain/External/Newsroom.external";
import { StageFailure } from "@vf/domain/External/StageFailure.rejection";
import type { GenrePack, SourceConfig } from "@vf/domain/Pack/GenrePack";
import { PackRegistry } from "@vf/domain/Pack/PackRegistry";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { ArtifactStore } from "./ArtifactStore.ts";
import { artifactKey, getJson, type MissingArtifact, putJson } from "./Artifacts.ts";

/** 台本に添える context 資料の上限（PDF の数）。 */
const MAX_CONTEXTS = 3;

const permanent = (reason: string) => new StageFailure({ reason, transient: false });

/**
 * ハンドラの中で起きうる失敗。ここに無い失敗は mapError の型で弾かれるので、
 * 新しい失敗を足したら対応をここに書く必要がある。
 */
type HandlerFailure = StageFailure | WriterFailure | MissingArtifact;

/** 部品の失敗を StageFailure にする。Writer の transient は引き継ぎ、成果物の欠けは恒久的な失敗。 */
const toStageFailure = (error: HandlerFailure): StageFailure => {
  switch (error._tag) {
    case "StageFailure":
      return error;
    case "WriterFailure":
      return new StageFailure({ reason: error.reason, transient: error.transient });
    case "MissingArtifact":
      return permanent(error.message);
  }
};

/**
 * 1つのソースの結果。失敗したソースも status に記録し、values は空にする。
 * status.count はソースが返した件数（対象期間での絞り込みと重複除去の前）。
 * transient は失敗が一時的か（成功したソースと、plugin が無いソースは false）。成果物には書かない。
 */
interface SourceResult<A> {
  readonly status: SourceStatus;
  readonly values: ReadonlyArray<A>;
  readonly transient: boolean;
}

type SourceRun<A> = (
  source: SourceConfig,
) => Effect.Effect<ReadonlyArray<A>, SourceFailure, HttpFetch>;

const failed = <A>(source: SourceConfig, error: string, transient: boolean): SourceResult<A> => ({
  status: { source: source.name, ok: false, count: 0, error },
  values: [],
  transient,
});

const sourcesOf = (pack: GenrePack, role: SourceConfig["role"]) =>
  pack.sources.filter((source) => source.role === role);

/** Newsroom の本物（spec §4）。部品ポートの Layer は apps/pipeline が与える。 */
export const ContentNewsroom = Newsroom.toLayer(
  Effect.gen(function* () {
    const store = yield* ArtifactStore;
    const plugins = yield* SourcePlugins;
    const writer = yield* Writer;
    const http = yield* HttpFetch;
    const packs = yield* PackRegistry;

    const packOf = (packId: string) => {
      const pack = packs.find(packId);
      return pack === undefined
        ? Effect.fail(permanent(`unknown pack: ${packId}`))
        : Effect.succeed(pack);
    };

    /** 1つのソースを実行する。SourceFailure は status に記録し、ステージを失敗させない。 */
    const runSource = <A>(
      source: SourceConfig,
      pick: (plugin: SourcePlugin) => SourceRun<A> | undefined,
    ): Effect.Effect<SourceResult<A>> =>
      Effect.gen(function* () {
        const plugin = findPlugin(plugins, source.kind);
        const run = plugin === undefined ? undefined : pick(plugin);
        if (run === undefined) {
          const error = `no plugin for ${source.kind} (${source.role})`;
          yield* Effect.logWarning(`source ${source.name} failed: ${error}`);
          return failed<A>(source, error, false);
        }
        const result = yield* run(source).pipe(
          Effect.provideService(HttpFetch, http),
          Effect.result,
        );
        if (Result.isFailure(result)) {
          yield* Effect.logWarning(`source ${source.name} failed: ${result.failure.message}`);
          return failed<A>(source, result.failure.message, result.failure.transient);
        }
        return {
          // count は取得した件数（期間の絞り込みと重複除去の前）。
          status: { source: source.name, ok: true, count: result.success.length },
          values: result.success,
          transient: false,
        };
      });

    /**
     * 差し戻しの書き直しで、前の revision の台本を読む。Saga は承認前の台本を inputs に入れないので、
     * 同じ run の成果物のキー（名前から決まる）から読む。差し戻しでなければ、または読めなければ undefined
     * （前の台本なしでも書けるので、警告だけ残して続ける）。
     */
    const previousRevision = (
      runId: RunId,
      revision: number,
      feedback: string | null,
      pack: GenrePack,
    ) => {
      if (feedback === null || revision <= 1) return Effect.succeed<Draft | undefined>(undefined);
      const schemas = makeScriptSchemas(pack.visuals);
      const scriptName = `script.r${revision - 1}`;
      const shortName = `script.short-r${revision - 1}`;
      const inputs = {
        [scriptName]: artifactKey(runId, scriptName),
        [shortName]: artifactKey(runId, shortName),
      };
      return Effect.all({
        script: getJson(store, inputs, scriptName, schemas.Script),
        short: getJson(store, inputs, shortName, schemas.Short),
      }).pipe(
        Effect.catch((missing) =>
          Effect.logWarning(`previous script not attached: ${missing.message}`).pipe(
            Effect.as(undefined),
          ),
        ),
      );
    };

    return {
      // ここで起きうる失敗は StageFailure だけ（putJson の encode 失敗は defect）。
      collect: ({ runId, packId, window }) =>
        Effect.gen(function* () {
          const pack = yield* packOf(packId);
          const news = yield* Effect.forEach(
            sourcesOf(pack, "news"),
            (source) => runSource<NewsItem>(source, (plugin) => plugin.news),
            { concurrency: "unbounded" },
          );
          const items = dedupeItems(
            inWindow(
              news.flatMap((result) => result.values),
              window,
            ),
          );
          if (!news.some((result) => result.status.ok) || items.length === 0) {
            const summary = news
              .map(({ status }) => `${status.source}=${status.error ?? status.count}`)
              .join(", ");
            // どれも成功せず、失敗がすべて一時的ならリトライに任せる。記事が期間内に無い、
            // または恒久的な失敗が1つでもあれば、リトライしても変わらないので恒久的な失敗。
            const transient =
              news.length > 0 && news.every((result) => !result.status.ok && result.transient);
            return yield* new StageFailure({ reason: `no news collected: ${summary}`, transient });
          }
          // context の失敗は status に残すだけ（台本は context 無しでも書ける）。
          const context = yield* Effect.forEach(
            sourcesOf(pack, "context"),
            (source) => runSource<ContextRef>(source, (plugin) => plugin.context),
            { concurrency: "unbounded" },
          );
          const itemsWritten = yield* putJson(store, runId, "collect.items", CollectedItems, {
            items,
            statuses: news.map((result) => result.status),
          });
          const contextWritten = yield* putJson(store, runId, "collect.context", CollectedContext, {
            refs: context.flatMap((result) => result.values),
            statuses: context.map((result) => result.status),
          });
          return { artifacts: { ...itemsWritten, ...contextWritten } };
        }),

      select: ({ runId, packId, window, inputs }) =>
        Effect.gen(function* () {
          const pack = yield* packOf(packId);
          const { items } = yield* getJson(store, inputs, "collect.items", CollectedItems);
          const drafts = yield* writer.proposeCandidates({ pack, items });
          const scored = scoreCandidates(
            validateDrafts(drafts, items, pack.subjects),
            items,
            window,
            pack.scoring,
          );
          const selected = selectTopics(scored, pack.topicCount, pack.scoring.maxPerSubject);
          if (selected.topics.length < pack.topicCount) {
            return yield* permanent(
              `only ${selected.topics.length} of ${pack.topicCount} topics could be selected`,
            );
          }
          const written = yield* putJson(store, runId, "select.topics", SelectedTopics, selected);
          return { artifacts: written };
        }).pipe(Effect.mapError(toStageFailure)),

      write: ({ runId, packId, window, inputs, revision, feedback }) =>
        Effect.gen(function* () {
          const pack = yield* packOf(packId);
          const { items } = yield* getJson(store, inputs, "collect.items", CollectedItems);
          const { refs } = yield* getJson(store, inputs, "collect.context", CollectedContext);
          const { topics } = yield* getJson(store, inputs, "select.topics", SelectedTopics);
          const subjects = new Set(topics.flatMap((topic) => topic.subjects));
          const contexts = refs.filter((ref) => subjects.has(ref.subject)).slice(0, MAX_CONTEXTS);
          const brief: ScriptBrief = { pack, window, topics, items, contexts, feedback };
          const schemas = makeScriptSchemas(pack.visuals);
          const outline = yield* writer.writeOutline(brief);

          /** 本文を書いて lint にかける。violations と previous は前回の違反と台本（初稿は空と undefined）。 */
          const draftAndLint = (violations: ReadonlyArray<Violation>, previous?: Draft) =>
            writer.writeDraft(brief, outline, violations, previous).pipe(
              Effect.map((draft: Draft) => ({
                draft,
                violations: lintScript({ ...draft, topics, items, window, rules: pack.script }),
              })),
            );

          // 初回 + 書き直し maxLintRetries 回まで。違反が残っても成果物は書き、判断はレビューに任せる。
          const maxAttempts = pack.script.maxLintRetries + 1;
          let attempts = 1;
          let current = yield* draftAndLint(
            [],
            yield* previousRevision(runId, revision, feedback, pack),
          );
          while (current.violations.length > 0 && attempts < maxAttempts) {
            current = yield* draftAndLint(current.violations, current.draft);
            attempts += 1;
          }
          const { draft, violations } = current;
          if (violations.length > 0) {
            yield* Effect.logWarning(
              `script r${revision}: ${violations.length} lint violations remain after ${attempts} attempts`,
            );
          }

          const script = yield* putJson(
            store,
            runId,
            `script.r${revision}`,
            schemas.Script,
            draft.script,
          );
          const short = yield* putJson(
            store,
            runId,
            `script.short-r${revision}`,
            schemas.Short,
            draft.short,
          );
          const lint = yield* putJson(store, runId, `script.lint-r${revision}`, LintReport, {
            passed: violations.length === 0,
            attempts,
            violations,
          });
          return { artifacts: { ...script, ...short, ...lint } };
        }).pipe(Effect.mapError(toStageFailure)),
    };
  }),
);
