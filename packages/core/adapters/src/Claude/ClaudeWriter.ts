import type { ContextRef } from "@vf/domain/Content/NewsItem";
import { HttpFetch } from "@vf/domain/Content/ports";
import { makeScriptSchemas } from "@vf/domain/Content/Script";
import { CandidateDrafts } from "@vf/domain/Content/Topic";
import { Writer } from "@vf/domain/Content/Writer";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { toBase64 } from "./base64.ts";
import { ClaudeClient, type ClaudePart } from "./ClaudeClient.ts";
import { candidateSystem, candidateUser, draftUser, outlineUser, scriptSystem } from "./prompts.ts";
import { generateStructured } from "./structured.ts";

/** モデルの割り当て（全体 spec §2: 本文は上位、分類は軽量）。 */
export const MODELS = { writer: "claude-opus-5-6", classifier: "claude-haiku-5-5" } as const;

/** 同じ URL の PDF を取り直さない時間。構成・本文・その送り直しで同じバイト列を使う。 */
const PDF_TTL_MILLIS = 30 * 60 * 1000;
/** Claude が受け付ける PDF の大きさの上限。 */
const PDF_MAX_BYTES = 20 * 1024 * 1024;
const PDF_MAGIC = [37, 80, 68, 70]; // "%PDF"

/** PDF として送ってよいか。だめなら理由を返す。 */
const pdfProblem = (bytes: Uint8Array): string | null => {
  if (!PDF_MAGIC.every((byte, index) => bytes[index] === byte)) return "not a PDF";
  if (bytes.length > PDF_MAX_BYTES) return `too large (${bytes.length} bytes)`;
  return null;
};

/**
 * Writer の Claude 実装。context 資料の PDF はここで取得する（取れない・PDF でないものは渡さずに続ける）。
 * 取得した PDF は URL ごとに一定時間持ち、最後の PDF に cache を付けて system と PDF を共通の前置きにする。
 */
export const ClaudeWriter = Layer.effect(
  Writer,
  Effect.gen(function* () {
    const claude = yield* ClaudeClient;
    const http = yield* HttpFetch;
    const provide = Effect.provideService(ClaudeClient, claude);
    const fetchedPdfs = new Map<string, { readonly fetchedAt: number; readonly base64: string }>();

    const pdfOf = (context: ContextRef): Effect.Effect<string | null> =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const cached = fetchedPdfs.get(context.url);
        if (cached !== undefined && now - cached.fetchedAt < PDF_TTL_MILLIS) return cached.base64;
        const bytes = yield* http.getBytes(context.url);
        const problem = pdfProblem(bytes);
        if (problem !== null) {
          yield* Effect.logWarning(`context ${context.label} (${context.url}) skipped: ${problem}`);
          return null;
        }
        const base64 = toBase64(bytes);
        // 期限切れを捨ててから入れる（長く生きる isolate で増え続けないように）。
        for (const [url, entry] of fetchedPdfs) {
          if (now - entry.fetchedAt >= PDF_TTL_MILLIS) fetchedPdfs.delete(url);
        }
        fetchedPdfs.set(context.url, { fetchedAt: now, base64 });
        return base64;
      }).pipe(
        Effect.catch((failure) =>
          Effect.logWarning(
            `context ${context.label} (${context.url}) skipped: ${failure.message}`,
          ).pipe(Effect.as(null)),
        ),
      );

    const pdfParts = (contexts: ReadonlyArray<ContextRef>) =>
      Effect.forEach(contexts, (context) =>
        pdfOf(context).pipe(
          Effect.map((base64): Array<ClaudePart> =>
            base64 === null ? [] : [{ type: "pdf", base64, title: context.label }],
          ),
        ),
      ).pipe(
        Effect.map((nested) => {
          const parts = nested.flat();
          const last = parts.length - 1;
          return parts.map((part, index) => (index === last ? { ...part, cache: true } : part));
        }),
      );

    return Writer.of({
      proposeCandidates: ({ pack, items }) =>
        generateStructured(CandidateDrafts, {
          model: MODELS.classifier,
          system: candidateSystem(pack),
          parts: [{ type: "text", text: candidateUser(pack, items) }],
          effort: "low",
          maxTokens: 16_000,
          fallback: false,
        }).pipe(
          Effect.map((result) => result.candidates),
          provide,
        ),
      writeOutline: (brief) =>
        Effect.gen(function* () {
          const pdfs = yield* pdfParts(brief.contexts);
          return yield* generateStructured(makeScriptSchemas(brief.pack.visuals).Outline, {
            model: MODELS.writer,
            system: scriptSystem(brief.pack),
            parts: [...pdfs, { type: "text", text: outlineUser(brief, pdfs.length) }],
            effort: "high",
            maxTokens: 32_000,
            fallback: true,
          });
        }).pipe(provide),
      writeDraft: (brief, outline, violations, previous) =>
        Effect.gen(function* () {
          const pdfs = yield* pdfParts(brief.contexts);
          return yield* generateStructured(makeScriptSchemas(brief.pack.visuals).Draft, {
            model: MODELS.writer,
            system: scriptSystem(brief.pack),
            parts: [
              ...pdfs,
              { type: "text", text: draftUser(brief, pdfs.length, outline, violations, previous) },
            ],
            effort: "high",
            maxTokens: 64_000,
            fallback: true,
          });
        }).pipe(provide),
    });
  }),
);
