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

/** 秘密鍵が使えない（短すぎる、または鍵として取り込めない）。設定の誤りなので、トークンの不正とは分ける。 */
export class InvalidJobSecret extends Schema.TaggedError<InvalidJobSecret>()("InvalidJobSecret", {
  reason: Schema.String,
}) {}

/** HMAC-SHA256 の鍵の最小長（バイト）。 */
export const MIN_SECRET_BYTES = 32;
/** HMAC-SHA256 の署名（32 バイト）の base64url の長さ。 */
const SIGNATURE_LENGTH = 43;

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
  Effect.gen(function* () {
    const bytes = encoder.encode(secret);
    if (bytes.length < MIN_SECRET_BYTES) {
      return yield* new InvalidJobSecret({
        reason: `secret must be at least ${MIN_SECRET_BYTES} bytes`,
      });
    }
    return yield* Effect.tryPromise({
      try: () =>
        crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, [
          "sign",
          "verify",
        ]),
      catch: (error) => new InvalidJobSecret({ reason: String(error) }),
    });
  });

/**
 * `base64url(claims).base64url(HMAC-SHA256)`。コンテナに渡すコールバック用のトークン。
 * 秘密鍵は {@link MIN_SECRET_BYTES} バイト以上（足りなければ InvalidJobSecret）。
 */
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
 * 署名と期限を検証して claims を返す。トークンの不正は InvalidJobToken、秘密鍵の誤りは
 * InvalidJobSecret で失敗する（defect にはしない）。`exp` の秒ちょうどから期限切れとする。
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
    // 使われないビットだけが違う別表記を受け付けない（署名の表記を1つに固定する）。
    if (signature.length !== SIGNATURE_LENGTH || toBase64Url(signatureBytes) !== signature) {
      return yield* new InvalidJobToken({ reason: "malformed" });
    }
    const key = yield* hmacKey(secret);
    const valid = yield* Effect.promise(() =>
      crypto.subtle.verify("HMAC", key, signatureBytes, encoder.encode(body)),
    );
    if (!valid) return yield* new InvalidJobToken({ reason: "bad signature" });
    const json = new TextDecoder().decode(yield* fromBase64Url(body));
    const claims = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(JobClaims))(json).pipe(
      Effect.mapError(() => new InvalidJobToken({ reason: "bad claims" })),
    );
    if (claims.exp <= nowSeconds) return yield* new InvalidJobToken({ reason: "expired" });
    return claims;
  });
