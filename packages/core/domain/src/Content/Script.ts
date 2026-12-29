import * as Schema from "effect/Schema";
import { type Cue, cueKinds, type Scene, sceneKinds } from "./visuals.ts";

/** ブロックの役割。本編は greeting・overview・premise・detail・deepDive・closing、ショートは hook・summary・cta。 */
export const Phase = Schema.Literals([
  "greeting",
  "overview",
  "premise",
  "detail",
  "deepDive",
  "closing",
  "hook",
  "summary",
  "cta",
]);
export type Phase = typeof Phase.Type;

export interface Utterance {
  readonly id: string;
  readonly text: string;
  /** 読み上げ用の読み（固有名詞など）。省略時は text を読む。 */
  readonly reading?: string;
  readonly cues: ReadonlyArray<Cue>;
}
export interface Block {
  readonly phase: Phase;
  readonly scene: Scene;
  readonly utterances: ReadonlyArray<Utterance>;
}
export interface TopicSection {
  readonly topicId: string;
  readonly blocks: ReadonlyArray<Block>;
}
/** 本編の台本。topics は選んだトピックの順、各トピックは premise → detail → deepDive。 */
export interface Script {
  readonly title: string;
  readonly greeting: Block;
  readonly overview: Block;
  readonly topics: ReadonlyArray<TopicSection>;
  readonly closing: Block;
}
/** ショートの台本。hook → 1トピックの要約 → CTA。 */
export interface Short {
  readonly title: string;
  readonly topicId: string;
  readonly hook: Block;
  readonly summary: Block;
  readonly cta: Block;
}
/** 構成（2段階生成の1段目）。key は "greeting" "overview" "topic-1:premise" … "closing"。 */
export interface Outline {
  readonly title: string;
  readonly sections: ReadonlyArray<{
    readonly key: string;
    readonly points: ReadonlyArray<string>;
    readonly scene: Scene;
  }>;
}
/** 本文（2段階生成の2段目）。本編とショートを1度に書く。 */
export interface Draft {
  readonly script: Script;
  readonly short: Short;
}

/**
 * 台本のスキーマ一式。パックごとに種別を絞った共用体でできている。
 * これで encode する値は、同じパックのスキーマで decode したものに限る。
 */
export interface ScriptSchemas {
  readonly Outline: Schema.Codec<Outline>;
  readonly Draft: Schema.Codec<Draft>;
  readonly Script: Schema.Codec<Script>;
  readonly Short: Schema.Codec<Short>;
}

const pick = <K extends string, S extends Schema.Top>(
  table: Record<K, S>,
  kinds: ReadonlyArray<string>,
  what: string,
): ReadonlyArray<S> => {
  // 空の共用体は JSON Schema で {"not":{}} になり、Claude の構造化出力が 400 で拒否する。
  if (kinds.length === 0) throw new Error(`pack must enable at least one ${what} kind`);
  return kinds.map((kind) => {
    if (!Object.hasOwn(table, kind)) throw new Error(`unknown ${what} kind: ${kind}`);
    return table[kind as K];
  });
};

const build = (
  scenes: ReadonlyArray<(typeof sceneKinds)[keyof typeof sceneKinds]>,
  cues: ReadonlyArray<(typeof cueKinds)[keyof typeof cueKinds]>,
) => {
  const SceneSchema = Schema.Union(scenes);
  const CueSchema = Schema.Union(cues);
  const UtteranceSchema = Schema.Struct({
    id: Schema.String,
    text: Schema.String,
    reading: Schema.optionalKey(Schema.String),
    cues: Schema.Array(CueSchema),
  });
  const BlockSchema = Schema.Struct({
    phase: Phase,
    scene: SceneSchema,
    utterances: Schema.Array(UtteranceSchema),
  });
  const ScriptSchema = Schema.Struct({
    title: Schema.String,
    greeting: BlockSchema,
    overview: BlockSchema,
    topics: Schema.Array(
      Schema.Struct({ topicId: Schema.String, blocks: Schema.Array(BlockSchema) }),
    ),
    closing: BlockSchema,
  });
  const ShortSchema = Schema.Struct({
    title: Schema.String,
    topicId: Schema.String,
    hook: BlockSchema,
    summary: BlockSchema,
    cta: BlockSchema,
  });
  const OutlineSchema = Schema.Struct({
    title: Schema.String,
    sections: Schema.Array(
      Schema.Struct({
        key: Schema.String,
        points: Schema.Array(Schema.String),
        scene: SceneSchema,
      }),
    ),
  });
  const DraftSchema = Schema.Struct({ script: ScriptSchema, short: ShortSchema });
  return {
    Outline: OutlineSchema,
    Draft: DraftSchema,
    Script: ScriptSchema,
    Short: ShortSchema,
  };
};

// 全種別で組んだスキーマがインターフェースと食い違ったら、ここで型エラーになる（キャストなし）。
const fullSchemasDriftGuard: ScriptSchemas = build(
  Object.values(sceneKinds),
  Object.values(cueKinds),
);
void fullSchemasDriftGuard;

/**
 * パックで有効なビジュアル種別だけを許す台本のスキーマを作る（全体 spec §4.4 の原則3）。
 * LLM の構造化出力にも、受け取った値の検証にも使う。
 * 知らない種別と、scene・cue の種別が空のパックは例外（パックのテストで止める）。
 */
export const makeScriptSchemas = (visuals: {
  readonly scenes: ReadonlyArray<string>;
  readonly cues: ReadonlyArray<string>;
}): ScriptSchemas => {
  const built = build(
    pick(sceneKinds, visuals.scenes, "scene"),
    pick(cueKinds, visuals.cues, "cue"),
  );
  // 選んだ種別の共用体は Scene / Cue の部分型なので、全種別の型として扱ってよい。
  return built as unknown as ScriptSchemas;
};
