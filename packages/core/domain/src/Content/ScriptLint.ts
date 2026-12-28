import * as Schema from "effect/Schema";
import type { Window } from "../Episode/values/Values.ts";
import type { ScriptRules } from "../Pack/GenrePack.ts";
import type { NewsItem } from "./NewsItem.ts";
import type { Block, Phase, Script, Short } from "./Script.ts";
import type { Topic } from "./Topic.ts";
import type { Cue, Scene } from "./visuals.ts";

export const Violation = Schema.Struct({
  rule: Schema.String,
  path: Schema.String,
  message: Schema.String,
});
export type Violation = typeof Violation.Type;

/** Script の成果物 `script.lint-r{n}`。 */
export const LintReport = Schema.Struct({
  passed: Schema.Boolean,
  attempts: Schema.Int,
  violations: Schema.Array(Violation),
});
export type LintReport = typeof LintReport.Type;

export interface LintInput {
  readonly script: Script;
  readonly short: Short;
  readonly topics: ReadonlyArray<Topic>;
  readonly items: ReadonlyArray<NewsItem>;
  readonly window: Window;
  readonly rules: ScriptRules;
}

const TOPIC_PHASES: ReadonlyArray<Phase> = ["premise", "detail", "deepDive"];

/** 比べるための正規化: NFKC にそろえて小文字にし、空白の並びを1つの空白にする。 */
const flatten = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** text の長さ n の部分文字列（コードポイント単位）をすべて集める。 */
const grams = (text: string, n: number): Set<string> => {
  const out = new Set<string>();
  if (n <= 0) return out;
  const chars = Array.from(flatten(text));
  for (let i = 0; i + n <= chars.length; i += 1) out.add(chars.slice(i, i + n).join(""));
  return out;
};

/** 台本を検査する（spec §4.3 の 4）。違反が無ければ空の配列。 */
export const lintScript = (input: LintInput): Array<Violation> => {
  const { script, short, topics, items, window, rules } = input;
  const violations: Array<Violation> = [];
  const add = (rule: string, path: string, message: string) =>
    violations.push({ rule, path, message });

  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  /** 対象期間は収集（inWindow）と同じ半開区間 from <= t < to。 */
  const within = (iso: string) => {
    const at = Date.parse(iso);
    return Number.isFinite(at) && at >= from && at < to;
  };
  /** チャートの終わりは区間の端なので、対象期間の終了ちょうどまで許す。 */
  const withinEnd = (iso: string) => {
    const at = Date.parse(iso);
    return Number.isFinite(at) && at > from && at <= to;
  };
  const referenced = new Set(topics.flatMap((topic) => topic.itemIds));
  const sources = items.filter((item) => referenced.has(item.id));
  const sourceGrams = new Set(
    sources.flatMap((item) => [
      ...grams(item.title, rules.minVerbatimChars),
      ...grams(item.summary, rules.minVerbatimChars),
    ]),
  );
  const seenIds = new Set<string>();

  const checkScene = (scene: Scene, path: string, topic: Topic | undefined) => {
    if (scene.kind === "price-chart") {
      const { range } = scene;
      if (!(
        within(range.from) &&
        withinEnd(range.to) &&
        Date.parse(range.from) < Date.parse(range.to)
      )) {
        add(
          "time-range",
          path,
          `チャートの期間 ${range.from}〜${range.to} が対象期間の外か、順序が逆です（対象期間は ${window.from}〜${window.to}、from < to）。`,
        );
      }
      if (topic && !topic.subjects.some((subject) => scene.pair.toUpperCase().includes(subject))) {
        add(
          "subject",
          path,
          `チャートの通貨ペア ${scene.pair} がトピックの対象（${topic.subjects.join("、")}）を含みません。`,
        );
      }
    }
    if (scene.kind === "headline-card" && !referenced.has(scene.itemId)) {
      add(
        "item-ref",
        path,
        `見出しカードの記事 ${scene.itemId} は、選んだトピックの参照記事にありません。`,
      );
    }
  };
  const checkCue = (cue: Cue, path: string) => {
    if (!within(cue.at))
      add(
        "time-range",
        path,
        `マーカーの時刻 ${cue.at} が対象期間の外です（対象期間は ${window.from}〜${window.to}）。`,
      );
    if (cue.itemId !== undefined && !referenced.has(cue.itemId)) {
      add(
        "item-ref",
        path,
        `マーカーの記事 ${cue.itemId} は、選んだトピックの参照記事にありません。`,
      );
    }
  };
  const checkBlock = (block: Block, path: string, phase: Phase, topic?: Topic) => {
    if (block.phase !== phase)
      add(
        "structure",
        path,
        `このブロックの phase は ${phase} でなければなりません（${block.phase}）。`,
      );
    if (block.utterances.length === 0) add("structure", path, "発話が1つもありません。");
    checkScene(block.scene, `${path}.scene`, topic);
    block.utterances.forEach((utterance, index) => {
      const at = `${path}.utterances[${index}]`;
      const length = Array.from(utterance.text).length;
      if (length > rules.maxUtteranceChars) {
        add(
          "utterance-length",
          at,
          `発話が ${length} 文字です（上限 ${rules.maxUtteranceChars}）。文を分けてください。`,
        );
      }
      if (seenIds.has(utterance.id))
        add("utterance-id", at, `発話の id ${utterance.id} が重複しています。`);
      seenIds.add(utterance.id);
      const matched = [...grams(utterance.text, rules.minVerbatimChars)].find((gram) =>
        sourceGrams.has(gram),
      );
      if (matched !== undefined) {
        add(
          "verbatim",
          at,
          `ソースの文を ${rules.minVerbatimChars} 文字以上そのまま写しています（「${matched}」）。言い換えてください。`,
        );
      }
      utterance.cues.forEach((cue, cueIndex) => checkCue(cue, `${at}.cues[${cueIndex}]`));
    });
  };

  checkBlock(script.greeting, "script.greeting", "greeting");
  checkBlock(script.overview, "script.overview", "overview");
  const expected = topics.map((topic) => topic.id).join(",");
  const actual = script.topics.map((section) => section.topicId).join(",");
  if (expected !== actual) {
    add(
      "structure",
      "script.topics",
      `トピックは ${expected} の順に1つずつ書いてください（${actual}）。`,
    );
  }
  script.topics.forEach((section, index) => {
    const path = `script.topics[${index}]`;
    const topic = topics.find((candidate) => candidate.id === section.topicId);
    if (section.blocks.map((block) => block.phase).join(",") !== TOPIC_PHASES.join(",")) {
      add(
        "structure",
        path,
        `各トピックは premise・detail・deepDive の3ブロックをこの順に持ちます（実際: ${section.blocks.map((block) => block.phase).join(",")}）。`,
      );
      // 並びが違っても中身は検査する（phase の指摘が二重にならないよう、各ブロック自身の phase を期待値にする）。
      section.blocks.forEach((block, blockIndex) =>
        checkBlock(block, `${path}.blocks[${blockIndex}]`, block.phase, topic),
      );
      return;
    }
    section.blocks.forEach((block, blockIndex) =>
      checkBlock(block, `${path}.blocks[${blockIndex}]`, TOPIC_PHASES[blockIndex]!, topic),
    );
  });
  checkBlock(script.closing, "script.closing", "closing");

  const shortTopic = topics.find((topic) => topic.id === short.topicId);
  if (shortTopic === undefined) {
    add(
      "structure",
      "short.topicId",
      `ショートのトピック ${short.topicId} は選んだトピックにありません。`,
    );
  }
  checkBlock(short.hook, "short.hook", "hook", shortTopic);
  checkBlock(short.summary, "short.summary", "summary", shortTopic);
  checkBlock(short.cta, "short.cta", "cta", shortTopic);
  return violations;
};
