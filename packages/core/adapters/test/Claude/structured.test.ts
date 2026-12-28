import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { toBase64 } from "../../src/Claude/base64.ts";
import {
  ClaudeCallError,
  ClaudeClient,
  type ClaudeRequest,
  type ClaudeResponse,
} from "../../src/Claude/ClaudeClient.ts";
import { generateStructured } from "../../src/Claude/structured.ts";

const Answer = Schema.Struct({ value: Schema.Int });
const request = {
  model: "claude-opus-5-6",
  system: "s",
  parts: [{ type: "text" as const, text: "q" }],
  effort: "low" as const,
  maxTokens: 1000,
  fallback: false,
};

const client = (...replies: Array<ClaudeResponse | ClaudeCallError>) => {
  const seen: Array<ClaudeRequest> = [];
  const layer = ClaudeClient.of({
    generate: (req) => {
      seen.push(req);
      const reply = replies.shift();
      if (reply === undefined) return Effect.die("no more replies");
      return reply instanceof ClaudeCallError ? Effect.fail(reply) : Effect.succeed(reply);
    },
  });
  return { seen, layer };
};

const run = <A, E>(effect: Effect.Effect<A, E, ClaudeClient>, layer: ClaudeClient["Service"]) =>
  effect.pipe(Effect.provideService(ClaudeClient, layer));

describe("generateStructured", () => {
  it.effect("end_turn の JSON をスキーマで検証して返し、JSON Schema を渡す", () =>
    Effect.gen(function* () {
      const { seen, layer } = client({ stopReason: "end_turn", text: '{"value":3}' });
      expect(yield* run(generateStructured(Answer, request), layer)).toEqual({ value: 3 });
      expect(seen[0]?.schema).toMatchObject({ type: "object", additionalProperties: false });
      expect(seen[0]?.fallback).toBe(false);
    }),
  );

  it.effect("schema_enforcement_failed と検証の失敗は送り直す", () =>
    Effect.gen(function* () {
      const { seen, layer } = client(
        { stopReason: "schema_enforcement_failed", text: "" },
        { stopReason: "end_turn", text: '{"value":"x"}' },
        { stopReason: "end_turn", text: '{"value":3}' },
      );
      expect(yield* run(generateStructured(Answer, request, { attempts: 3 }), layer)).toEqual({
        value: 3,
      });
      expect(seen).toHaveLength(3);
    }),
  );

  it.effect("送り直しても得られなければ恒久的な失敗", () =>
    Effect.gen(function* () {
      const { seen, layer } = client(
        { stopReason: "end_turn", text: "not json" },
        { stopReason: "schema_enforcement_failed", text: "" },
      );
      const failure = yield* run(generateStructured(Answer, request, { attempts: 2 }), layer).pipe(
        Effect.flip,
      );
      expect(failure).toMatchObject({ _tag: "WriterFailure", transient: false });
      expect(failure.reason).toContain("2 attempts");
      expect(seen).toHaveLength(2);
    }),
  );

  it.effect("検証の失敗の詳細は理由の中で切り詰める", () =>
    Effect.gen(function* () {
      // 検証の失敗の詳細には期待した値が入るので、長いリテラルで詳細を長くする
      const Long = Schema.Struct({ value: Schema.Literal("a".repeat(5000)) });
      const { layer } = client({ stopReason: "end_turn", text: '{"value":"b"}' });
      const failure = yield* run(generateStructured(Long, request, { attempts: 1 }), layer).pipe(
        Effect.flip,
      );
      expect(failure.reason).toContain("did not match the schema");
      expect(failure.reason.length).toBeLessThan(2200);
    }),
  );

  it.effect("JSON が文字列に包まれていたら成功にしない（$schema ラップ事故）", () =>
    Effect.gen(function* () {
      const wrapped = JSON.stringify(JSON.stringify({ $schema: "x", value: 3 }));
      const { layer } = client({ stopReason: "end_turn", text: wrapped });
      const failure = yield* run(generateStructured(Answer, request, { attempts: 1 }), layer).pipe(
        Effect.flip,
      );
      expect(failure).toMatchObject({ _tag: "WriterFailure", transient: false });
      expect(failure.reason).toContain("string");
    }),
  );

  it.effect("max_tokens と refusal は恒久的な失敗（送り直さない）", () =>
    Effect.gen(function* () {
      for (const stopReason of ["max_tokens", "refusal"]) {
        const { seen, layer } = client({ stopReason, text: '{"value":' });
        const failure = yield* run(
          generateStructured(Answer, request, { attempts: 3 }),
          layer,
        ).pipe(Effect.flip);
        expect(failure.transient).toBe(false);
        expect(failure.reason).toContain(stopReason);
        expect(seen).toHaveLength(1);
      }
    }),
  );

  it.effect("end_turn 以外は本文が正しい JSON でも成功にしない", () =>
    Effect.gen(function* () {
      const { layer } = client({ stopReason: "max_tokens", text: '{"value":3}' });
      const failure = yield* run(generateStructured(Answer, request), layer).pipe(Effect.flip);
      expect(failure.reason).toContain("max_tokens");
    }),
  );

  it.effect("呼び出しの失敗は transient を引き継ぐ", () =>
    Effect.gen(function* () {
      const { layer } = client(new ClaudeCallError({ message: "overloaded", transient: true }));
      const failure = yield* run(generateStructured(Answer, request), layer).pipe(Effect.flip);
      expect(failure).toMatchObject({ reason: "overloaded", transient: true });
    }),
  );
});

describe("toBase64", () => {
  it("短い例を正しく変換する", () => {
    expect(toBase64(new Uint8Array([77, 97, 110]))).toBe("TWFu");
    expect(toBase64(new Uint8Array([0, 255, 1, 2]))).toBe("AP8BAg==");
    expect(toBase64(new Uint8Array([]))).toBe("");
  });

  it("区切りをまたいでも正しく変換する", () => {
    const bytes = new Uint8Array(0x8000 * 2 + 3).map((_, i) => i % 256);
    const decoded = Uint8Array.from(atob(toBase64(bytes)), (c) => c.charCodeAt(0));
    expect(decoded).toEqual(bytes);
  });
});
