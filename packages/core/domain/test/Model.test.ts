import { it } from "@effect/vitest";
import { makeStory } from "./fixtures.ts";

it.effect("モデルの定義に問題がない（Story ランナーが構築できる）", () => makeStory().story());
