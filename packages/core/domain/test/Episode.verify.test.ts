import * as Verify from "@alchemy.run/domain/Verify";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Episode } from "../src/Episode/aggregate/Episode.aggregate.ts";

const RULES = [
  "RevisionWithinLimit",
  "PublishedStaysPublished",
  "RejectedStaysRejected",
  "FailedLeavesOnlyByRetryOrReject",
];

// 既知の未検証: alchemy の prover は index signature を持つ schema（Schema.Record）を
// Opaque として扱い（@alchemy.run/symbolic Symbolic.ts:646）、explorer は作れない入力を
// 「実コードとの不一致」として数える（Explore/internal/Search.ts:242）。ArtifactMap は
// Schema.Record なので、それを運ぶコマンド（RecordStageCompleted.artifacts、
// SubmitForReview.candidate、RecordJobResult.result.artifacts）を含む列は実コードで再生されず、
// AwaitingReview 以降のレビューのループは探索に入らない。そこは Review / Idempotency の
// Story と、Verify のコマンドごとの証明で担保する。
// ここで許すのはこの種類の未検証だけ。別の種類の undone や本当の不一致が出れば失敗し、
// Verify が素で通るようになればそのまま通る。
const KNOWN_UNDONE = /^the real code disagrees with what the explorer read in \d+ sequences$/;
const KNOWN_DISAGREEMENT =
  /^the prover cannot build \d+\.command\.(artifacts|candidate|result\.artifacts) \(command\)$/;

it.effect(
  "Episode は §6.3 の規則を守る",
  () =>
    Effect.gen(function* () {
      const report = yield* Verify.aggregate(Episode).pipe(
        Effect.catchTag("NotVerified", (error) => Effect.succeed(error.report)),
      );
      const standing = Object.fromEntries(report.rules.map((rule) => [rule.name, rule.standing]));
      expect(Object.keys(standing).toSorted()).toEqual(RULES.toSorted());
      for (const name of RULES) expect(["proved", "checked"]).toContain(standing[name]);
      for (const entry of report.undone) expect(entry).toMatch(KNOWN_UNDONE);
      for (const reason of report.explored.disagreements)
        expect(reason).toMatch(KNOWN_DISAGREEMENT);
    }).pipe(Effect.provide(NodeServices.layer)),
  120_000,
);
