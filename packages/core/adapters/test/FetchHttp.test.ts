import { describe, expect, it } from "@effect/vitest";
import { HttpFetch } from "@vf/domain/Content/ports";
import * as Effect from "effect/Effect";
import { makeFetchHttp } from "../src/FetchHttp.ts";

const respond = (...responses: Array<Response | Error>) => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next === undefined) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { calls, fetchImpl };
};

describe("makeFetchHttp", () => {
  it.effect("User-Agent を付けて本文を返す", () =>
    Effect.gen(function* () {
      const { calls, fetchImpl } = respond(new Response("hello"));
      const http = makeFetchHttp({ userAgent: "vf-test", fetch: fetchImpl, retryDelayMillis: 0 });
      expect(yield* http.getText("https://example.com")).toBe("hello");
      expect(new Headers(calls[0]?.init?.headers).get("user-agent")).toBe("vf-test");
    }),
  );

  it.effect("5xx は1回だけリトライする", () =>
    Effect.gen(function* () {
      const { calls, fetchImpl } = respond(new Response("", { status: 503 }), new Response("ok"));
      const http = makeFetchHttp({ userAgent: "u", fetch: fetchImpl, retryDelayMillis: 0 });
      expect(yield* http.getText("https://example.com")).toBe("ok");
      expect(calls).toHaveLength(2);
    }),
  );

  it.effect("404 は恒久的な失敗（リトライしない）", () =>
    Effect.gen(function* () {
      const { calls, fetchImpl } = respond(new Response("", { status: 404 }));
      const http = makeFetchHttp({ userAgent: "u", fetch: fetchImpl, retryDelayMillis: 0 });
      const failure = yield* http.getText("https://example.com/x").pipe(Effect.flip);
      expect(failure).toMatchObject({ status: 404, transient: false });
      expect(calls).toHaveLength(1);
    }),
  );

  it.effect("429 と接続エラーは一時的な失敗", () =>
    Effect.gen(function* () {
      const { calls, fetchImpl } = respond(
        new Response("", { status: 429 }),
        new TypeError("reset"),
      );
      const http = makeFetchHttp({ userAgent: "u", fetch: fetchImpl, retryDelayMillis: 0 });
      const failure = yield* http.getText("https://example.com").pipe(Effect.flip);
      expect(failure).toMatchObject({ status: null, transient: true });
      expect(calls).toHaveLength(2);
    }),
  );

  it.effect("タイムアウトは一時的な失敗", () =>
    Effect.gen(function* () {
      const fetchImpl = ((_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        })) as typeof fetch;
      const http = makeFetchHttp({
        userAgent: "u",
        fetch: fetchImpl,
        timeoutMillis: 10,
        retryDelayMillis: 0,
      });
      const failure = yield* http.getText("https://example.com").pipe(Effect.flip);
      expect(failure).toMatchObject({ status: null, transient: true });
    }),
  );

  it.effect("getBytes も非 2xx は失敗する", () =>
    Effect.gen(function* () {
      const { fetchImpl } = respond(new Response("", { status: 404 }));
      const http = makeFetchHttp({ userAgent: "u", fetch: fetchImpl, retryDelayMillis: 0 });
      const failure = yield* http.getBytes("https://example.com/a.pdf").pipe(Effect.flip);
      expect(failure).toMatchObject({ status: 404, transient: false });
    }),
  );

  it.effect("getBytes はバイト列を返す", () =>
    Effect.gen(function* () {
      const { fetchImpl } = respond(new Response(new Uint8Array([1, 2, 3])));
      const http = makeFetchHttp({ userAgent: "u", fetch: fetchImpl, retryDelayMillis: 0 });
      expect([...(yield* http.getBytes("https://example.com/a.pdf"))]).toEqual([1, 2, 3]);
    }),
  );

  it("HttpFetch のサービスとして使える", () => {
    const http = makeFetchHttp({ userAgent: "u" });
    expect(HttpFetch.of(http).getText).toBeTypeOf("function");
  });
});
