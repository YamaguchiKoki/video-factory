import { HttpFailure, HttpFetch } from "@vf/domain/Content/ports";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

export interface FetchHttpOptions {
  readonly userAgent: string;
  /** テストで差し替える。既定は global の fetch。 */
  readonly fetch?: typeof fetch;
  readonly timeoutMillis?: number;
  readonly retryDelayMillis?: number;
}

const isTransientStatus = (status: number) => status === 429 || status >= 500;

/** HttpFetch の fetch 実装。一時的な失敗は1回だけリトライする。 */
export const makeFetchHttp = (options: FetchHttpOptions) => {
  const fetchImpl = options.fetch ?? fetch;
  const timeout = options.timeoutMillis ?? 20_000;
  const delay = options.retryDelayMillis ?? 1_000;

  const get = <A>(url: string, read: (response: Response) => Promise<A>) =>
    Effect.tryPromise({
      try: async () => {
        const response = await fetchImpl(url, {
          headers: { "user-agent": options.userAgent, accept: "*/*" },
          signal: AbortSignal.timeout(timeout),
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw new HttpFailure({
            url,
            status: response.status,
            transient: isTransientStatus(response.status),
            message: `HTTP ${response.status}`,
          });
        }
        return await read(response);
      },
      catch: (cause) =>
        cause instanceof HttpFailure
          ? cause
          : new HttpFailure({
              url,
              status: null,
              transient: true,
              message: cause instanceof Error ? cause.message : String(cause),
            }),
    }).pipe(
      Effect.retry({
        times: 1,
        while: (failure) => failure.transient,
        schedule: Schedule.spaced(`${delay} millis`),
      }),
    );

  return {
    getText: (url: string) => get(url, (response) => response.text()),
    getBytes: (url: string) =>
      get(url, async (response) => new Uint8Array(await response.arrayBuffer())),
  };
};

export const FetchHttp = (options: FetchHttpOptions) =>
  Layer.succeed(HttpFetch, HttpFetch.of(makeFetchHttp(options)));
