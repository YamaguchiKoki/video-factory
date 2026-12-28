import { Story } from "@alchemy.run/domain/Story";
import * as Layer from "effect/Layer";
import { Episode } from "../src/Episode/aggregate/Episode.aggregate.ts";
import { PackId, RunId, sagaKeyOf } from "../src/Episode/aggregate/Episode.id.ts";
import type { EpisodeSettings } from "../src/Episode/values/EpisodeSettings.ts";
import { Channel } from "../src/External/Channel.external.ts";
import { Newsroom } from "../src/External/Newsroom.external.ts";
import { memoryNotifier } from "../src/External/Notifier.ts";
import { Studio } from "../src/External/Studio.external.ts";
import { VideoFactory, VideoFactoryHandlers } from "../src/VideoFactory.model.ts";

export const RUN = RunId.make("fx-daily:2026-12-24");
export const PACK = PackId.make("fx-daily");
export const ep = Episode.ref(RUN);
export const key = (attempt: number) => sagaKeyOf(RUN, attempt);
export const WINDOW = { from: "2026-12-23T22:00:00.000Z", to: "2026-12-24T22:00:00.000Z" };

export const settings = (
  overrides: {
    readonly gate?: boolean;
    readonly onTimeout?: "reject" | "approve";
    readonly maxRevisions?: number;
    readonly publishGate?: boolean;
    readonly maxAttempts?: number;
  } = {},
): EpisodeSettings => ({
  review: {
    gate: overrides.gate ?? true,
    timeoutMinutes: 120,
    onTimeout: overrides.onTimeout ?? "reject",
    maxRevisions: overrides.maxRevisions ?? 2,
  },
  publishGate: overrides.publishGate ?? false,
  render: { deadlineMinutes: 60, maxAttempts: overrides.maxAttempts ?? 2 },
});

/** 各ステージの成果物（stub の応答として使う）。 */
export const ART = {
  collect: { "collect.items": `runs/${RUN}/collect/items.json` },
  select: { "select.topics": `runs/${RUN}/select/topics.json` },
  script: (revision: number) => ({ "script.script": `runs/${RUN}/script/r${revision}.json` }),
  voice: { "voice.narration": `runs/${RUN}/voice/narration.json` },
  resolveVisuals: { "visuals.resolved": `runs/${RUN}/visuals/visuals.json` },
  render: { "render.long": `runs/${RUN}/render/long.mp4` },
  package: { "package.metadata": `runs/${RUN}/package/metadata.json` },
  publish: { "publish.result": `runs/${RUN}/publish/publish.json` },
} as const;

/** 新しい notifier で Story を作る（テストごとに通知を独立させる）。 */
export const makeStory = () => {
  const notifier = memoryNotifier();
  const story = Story.make(VideoFactory, {
    layer: VideoFactoryHandlers.pipe(Layer.provide(notifier.layer)),
    stub: [Newsroom, Studio, Channel],
  });
  return { story, notifier };
};
