import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "@effect/vitest";
import type { ClaudeRequest } from "../../src/Claude/ClaudeClient.ts";
import { classifyError, toContentBlock, toParams } from "../../src/Claude/ClaudeClientLive.ts";

const headers = new Headers();

/** stream の途中の error イベントで SDK が投げる、status の無い APIError。 */
const midStream = (type: "overloaded_error" | "api_error" | "invalid_request_error") =>
  new Anthropic.APIError(undefined, { type: "error", error: { type } }, undefined, headers, type);

describe("classifyError", () => {
  it("レート制限・サーバーエラー・接続エラー・タイムアウトは一時的", () => {
    expect(
      classifyError(new Anthropic.RateLimitError(429, undefined, "slow", headers)).transient,
    ).toBe(true);
    expect(
      classifyError(new Anthropic.InternalServerError(529, undefined, "overloaded", headers))
        .transient,
    ).toBe(true);
    expect(classifyError(new Anthropic.APIConnectionError({ message: "reset" })).transient).toBe(
      true,
    );
    expect(classifyError(new Anthropic.APIConnectionTimeoutError()).transient).toBe(true);
    expect(
      classifyError(new Anthropic.APIError(502, undefined, "bad gateway", headers)).transient,
    ).toBe(true);
  });

  it("stream の途中の error イベント（status なし）は error.type で分ける", () => {
    expect(classifyError(midStream("overloaded_error")).transient).toBe(true);
    expect(classifyError(midStream("api_error")).transient).toBe(true);
    expect(classifyError(midStream("invalid_request_error")).transient).toBe(false);
  });

  it("認証・権限・リクエストの誤り（クレジット不足を含む）は恒久的", () => {
    expect(
      classifyError(new Anthropic.AuthenticationError(401, undefined, "bad key", headers))
        .transient,
    ).toBe(false);
    expect(
      classifyError(new Anthropic.PermissionDeniedError(403, undefined, "no", headers)).transient,
    ).toBe(false);
    expect(
      classifyError(
        new Anthropic.BadRequestError(400, undefined, "credit balance is too low", headers),
      ).transient,
    ).toBe(false);
  });

  it("SDK 以外の例外は恒久的として扱い、メッセージを残す", () => {
    expect(classifyError(new TypeError("boom"))).toMatchObject({
      transient: false,
      message: "boom",
    });
  });
});

describe("toContentBlock", () => {
  it("テキストは text ブロックにする", () => {
    expect(toContentBlock({ type: "text", text: "q" })).toEqual({ type: "text", text: "q" });
  });

  it("PDF は base64 の document ブロックにする", () => {
    expect(toContentBlock({ type: "pdf", base64: "AAA=", title: "Wave USD" })).toEqual({
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: "AAA=" },
      title: "Wave USD",
    });
  });

  it("cache の付いた PDF には cache_control を付ける", () => {
    expect(
      toContentBlock({ type: "pdf", base64: "AAA=", title: "Wave USD", cache: true }),
    ).toMatchObject({ type: "document", cache_control: { type: "ephemeral" } });
  });
});

describe("toParams", () => {
  const request: ClaudeRequest = {
    model: "claude-opus-5-6",
    system: "persona",
    parts: [{ type: "text", text: "q" }],
    schema: { type: "object" },
    effort: "high",
    maxTokens: 2000,
    fallback: true,
  };

  it("構造化出力・思考・prompt caching の指定を組み立てる", () => {
    expect(toParams(request)).toMatchObject({
      model: "claude-opus-5-6",
      max_tokens: 2000,
      thinking: { type: "adaptive" },
      output_config: {
        effort: "high",
        format: { type: "json_schema", schema: { type: "object" } },
      },
      system: [{ type: "text", text: "persona", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: [{ type: "text", text: "q" }] }],
    });
  });

  it("fallback が true のときだけサーバー側の代替を頼む", () => {
    expect(toParams(request)).toMatchObject({
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
    const haiku = toParams({ ...request, model: "claude-haiku-5-5", fallback: false });
    expect(haiku).not.toHaveProperty("betas");
    expect(haiku).not.toHaveProperty("fallbacks");
  });
});
