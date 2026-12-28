import type { RuntimeContext } from "alchemy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { RunId } from "../Episode/aggregate/Episode.id.ts";

export type NoticeKind = "review-requested" | "failed" | "published" | "rejected";

export interface Notice {
  readonly runId: RunId;
  readonly kind: NoticeKind;
  readonly message: string;
}

/** 運用者への通知。失敗しても Episode は止めない（実装側で握りつぶしてログに残す）。 */
export class Notifier extends Context.Service<
  Notifier,
  { readonly notify: (notice: Notice) => Effect.Effect<void, never, RuntimeContext> }
>()("VideoFactory/Notifier") {}

/** 送った通知を配列に溜める実装（Story・テスト用）。 */
export const memoryNotifier = () => {
  const sent: Array<Notice> = [];
  return {
    sent,
    layer: Layer.succeed(Notifier, {
      notify: (notice) => Effect.sync(() => void sent.push(notice)),
    }),
  };
};
