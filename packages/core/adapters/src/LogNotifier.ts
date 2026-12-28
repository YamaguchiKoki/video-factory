import { Notifier } from "@vf/domain/Production/Notifier";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** 通知をログに出すだけの実装。Discord 版はサブプロジェクト5で追加する。 */
export const LogNotifier = Layer.succeed(Notifier, {
  notify: (notice) =>
    Effect.logInfo(`[${notice.kind}] ${notice.message}`).pipe(
      Effect.annotateLogs({ runId: notice.runId }),
    ),
});
