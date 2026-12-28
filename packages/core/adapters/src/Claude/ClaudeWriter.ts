import type { ContextRef } from "@vf/domain/Content/NewsItem";
import { HttpFetch } from "@vf/domain/Content/ports";
import { makeScriptSchemas } from "@vf/domain/Content/Script";
import { CandidateDrafts } from "@vf/domain/Content/Topic";
import { Writer } from "@vf/domain/Content/Writer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { toBase64 } from "./base64.ts";
import { ClaudeClient, type ClaudePart } from "./ClaudeClient.ts";
import { candidateSystem, candidateUser, draftUser, outlineUser, scriptSystem } from "./prompts.ts";
import { generateStructured } from "./structured.ts";

/** モデルの割り当て（全体 spec §2: 本文は上位、分類は軽量）。 */
export const MODELS = { writer: "claude-opus-5-6", classifier: "claude-haiku-5-5" } as const;

/** Writer の Claude 実装。context 資料の PDF はここで取得する（取れなければ渡さずに続ける）。 */
export const ClaudeWriter = Layer.effect(
  Writer,
  Effect.gen(function* () {
    const claude = yield* ClaudeClient;
    const http = yield* HttpFetch;
    const provide = Effect.provideService(ClaudeClient, claude);

    const pdfParts = (contexts: ReadonlyArray<ContextRef>) =>
      Effect.forEach(contexts, (context) =>
        http.getBytes(context.url).pipe(
          Effect.map((bytes): Array<ClaudePart> => [
            { type: "pdf", base64: toBase64(bytes), title: context.label },
          ]),
          Effect.catch((failure) =>
            Effect.logWarning(`context ${context.label} skipped: ${failure.message}`).pipe(
              Effect.as([] as Array<ClaudePart>),
            ),
          ),
        ),
      ).pipe(Effect.map((parts) => parts.flat()));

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
            parts: [...pdfs, { type: "text", text: outlineUser(brief) }],
            effort: "high",
            maxTokens: 32_000,
            fallback: true,
          });
        }).pipe(provide),
      writeDraft: (brief, outline, violations) =>
        Effect.gen(function* () {
          const pdfs = yield* pdfParts(brief.contexts);
          return yield* generateStructured(makeScriptSchemas(brief.pack.visuals).Draft, {
            model: MODELS.writer,
            system: scriptSystem(brief.pack),
            parts: [...pdfs, { type: "text", text: draftUser(brief, outline, violations) }],
            effort: "high",
            maxTokens: 64_000,
            fallback: true,
          });
        }).pipe(provide),
    });
  }),
);
