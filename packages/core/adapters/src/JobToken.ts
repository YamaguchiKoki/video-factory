import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const JobClaims = Schema.Struct({
  runId: Schema.String,
  attempt: Schema.Int,
  job: Schema.String,
  jobAttempt: Schema.Int,
  /** 有効期限（UNIX 秒）。 */
  exp: Schema.Int,
});
export type JobClaims = typeof JobClaims.Type;

export class InvalidJobToken extends Schema.TaggedError<InvalidJobToken>()("InvalidJobToken", {
  reason: Schema.Literals(["malformed", "bad signature", "bad claims", "expired"]),
}) {}

const encoder = new TextEncoder();

const toBase64Url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

/** base64url を復号する。base64url でない文字があれば InvalidJobToken（malformed）で失敗する。 */
const fromBase64Url = (text: string) =>
  Effect.try({
    try: () => {
      if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("not base64url");
      const padded = text.replaceAll("-", "+").replaceAll("_", "/");
      return Uint8Array.from(atob(padded + "=".repeat((4 - (padded.length % 4)) % 4)), (c) =>
        c.charCodeAt(0),
      );
    },
    catch: () => new InvalidJobToken({ reason: "malformed" }),
  });

const hmacKey = (secret: string) =>
  Effect.promise(() =>
    crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"],
    ),
  );

/** `base64url(claims).base64url(HMAC-SHA256)`。コンテナに渡すコールバック用のトークン。 */
export const signJobToken = (secret: string, claims: JobClaims) =>
  Effect.gen(function* () {
    const body = toBase64Url(encoder.encode(JSON.stringify(claims)));
    const key = yield* hmacKey(secret);
    const signature = yield* Effect.promise(() =>
      crypto.subtle.sign("HMAC", key, encoder.encode(body)),
    );
    return `${body}.${toBase64Url(new Uint8Array(signature))}`;
  });

/**
 * 署名と期限を検証して claims を返す。失敗はすべて InvalidJobToken（defect にはしない）。
 * `nowSeconds` はテストのために引数で受け取る。
 */
export const verifyJobToken = (secret: string, token: string, nowSeconds: number) =>
  Effect.gen(function* () {
    const parts = token.split(".");
    const [body, signature] = parts;
    if (parts.length !== 2 || !body || !signature) {
      return yield* new InvalidJobToken({ reason: "malformed" });
    }
    const signatureBytes = yield* fromBase64Url(signature);
    const key = yield* hmacKey(secret);
    const valid = yield* Effect.promise(() =>
      crypto.subtle.verify("HMAC", key, signatureBytes, encoder.encode(body)),
    );
    if (!valid) return yield* new InvalidJobToken({ reason: "bad signature" });
    const json = new TextDecoder().decode(yield* fromBase64Url(body));
    const claims = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(JobClaims))(json).pipe(
      Effect.mapError(() => new InvalidJobToken({ reason: "bad claims" })),
    );
    if (claims.exp < nowSeconds) return yield* new InvalidJobToken({ reason: "expired" });
    return claims;
  });
