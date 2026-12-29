import { describe, expect, it } from "@effect/vitest";
import { ArtifactStore, memoryArtifactStore } from "@vf/adapters/ArtifactStore";
import { verifyJobToken } from "@vf/adapters/JobToken";
import { PackId, RunId } from "@vf/domain/Episode/aggregate/Episode.id";
import { Channel } from "@vf/domain/External/Channel.external";
import { Newsroom } from "@vf/domain/External/Newsroom.external";
import { Studio } from "@vf/domain/External/Studio.external";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { isUserFacing } from "alchemy/UserFacingError";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Redacted from "effect/Redacted";
import { JobSecret } from "../../src/inbound/jobs/JobSecret.ts";
import { StubStageNotAllowed, StubStages, stubsAllowedOn } from "../../src/outbound/StubStages.ts";

const SECRET = "test-secret-0123456789abcdefghijklmnop";
const args = {
  runId: RunId.make("fx-daily:2026-12-24"),
  packId: PackId.make("fx-daily"),
  window: { from: "2026-12-23T22:00:00.000Z", to: "2026-12-24T22:00:00.000Z" },
  inputs: {},
};

const TestLayer = StubStages.pipe(
  Layer.provideMerge(memoryArtifactStore()),
  Layer.provide(Layer.succeed(JobSecret, Redacted.make(SECRET))),
);

it.effect("stub はプレースホルダを runs/<runId>/ 以下に書き、その対応を返す", () =>
  Effect.gen(function* () {
    const newsroom = yield* Newsroom;
    const store = yield* ArtifactStore;
    expect(yield* newsroom.collect(args)).toEqual({
      artifacts: { "collect.items": "runs/fx-daily:2026-12-24/collect/items.json" },
    });
    expect(
      JSON.parse((yield* store.getText("runs/fx-daily:2026-12-24/collect/items.json")) ?? ""),
    ).toEqual({ stub: true, window: args.window });
    expect(yield* newsroom.write({ ...args, revision: 2, feedback: "直して" })).toEqual({
      artifacts: { "script.r2": "runs/fx-daily:2026-12-24/script/r2.json" },
    });
    const channel = yield* Channel;
    expect((yield* channel.publish(args)).videoIds).toEqual(["stub-fx-daily:2026-12-24"]);
  }).pipe(Effect.provide(TestLayer), Effect.provide(RuntimeContext.phantom)),
);

it.effect("startRender はコールバックで検証できるトークンをログに出す", () =>
  Effect.gen(function* () {
    const messages: Array<string> = [];
    const capture = Logger.layer([
      Logger.make(({ message }) => {
        messages.push(...(Array.isArray(message) ? message : [message]).map(String));
      }),
    ]);
    const studio = yield* Studio;
    yield* studio
      .startRender({ ...args, attempt: 1, job: "render", jobAttempt: 2 })
      .pipe(Effect.provide(capture));
    const line = messages.find((m) => m.startsWith("[stub render] callback token: "));
    const token = line?.slice("[stub render] callback token: ".length) ?? "";
    const claims = yield* verifyJobToken(SECRET, token, Math.floor(Date.now() / 1000));
    expect(claims).toMatchObject({ runId: args.runId, attempt: 1, job: "render", jobAttempt: 2 });
  }).pipe(Effect.provide(TestLayer), Effect.provide(RuntimeContext.phantom)),
);

describe("stubsAllowedOn", () => {
  it.each(["dev", "dev_alice"])("%s では stub を許す", (stage) => {
    expect(stubsAllowedOn(stage)).toBe(true);
  });

  it.each(["prod", "live_alice", "development", "staging"])("%s では stub を許さない", (stage) => {
    expect(stubsAllowedOn(stage)).toBe(false);
  });
});

it("dev 以外への配備を止めるエラーは、alchemy の CLI が1行で表示する", () => {
  const error = new StubStageNotAllowed({ stage: "prod" });
  expect(isUserFacing(error)).toBe(true);
  expect(error.message).toContain('stage "prod"');
});
