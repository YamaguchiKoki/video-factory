import * as Domain from "@alchemy.run/domain";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { memoryNotifier } from "../src/Production/Notifier.ts";
import { VideoFactory, VideoFactoryHandlers } from "../src/VideoFactory.model.ts";

it.effect("モデルの定義に問題がない", () =>
  Layer.build(
    VideoFactory.layer(VideoFactoryHandlers).pipe(Layer.provide(memoryNotifier().layer)),
  ).pipe(Effect.provide(Domain.InMemory), Effect.scoped),
);
