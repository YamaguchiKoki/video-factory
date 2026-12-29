import * as Schema from "effect/Schema";
import { Window } from "../Episode/values/Values.ts";

/**
 * ビジュアル種別のスキーマ（spec §3）。描画用データへの解決（resolve）と描画（component）は
 * サブプロジェクト4で、種別ごとのプラグインに置く。ここは台本に書く指示の形だけ。
 */
export const PriceChart = Schema.Struct({
  kind: Schema.Literal("price-chart"),
  pair: Schema.String,
  tf: Schema.Literals(["M5", "M15", "H1"]),
  range: Window,
});
export const HeadlineCard = Schema.Struct({
  kind: Schema.Literal("headline-card"),
  itemId: Schema.String,
  headline: Schema.String,
});
export const KeyNumber = Schema.Struct({
  kind: Schema.Literal("key-number"),
  label: Schema.String,
  value: Schema.String,
  unit: Schema.optionalKey(Schema.String),
});
export const EventMarker = Schema.Struct({
  kind: Schema.Literal("event-marker"),
  at: Schema.String,
  label: Schema.String,
  itemId: Schema.optionalKey(Schema.String),
});

export type PriceChart = typeof PriceChart.Type;
export type HeadlineCard = typeof HeadlineCard.Type;
export type KeyNumber = typeof KeyNumber.Type;
export type EventMarker = typeof EventMarker.Type;

/** scene（ブロック全体の映像）になれる種別。 */
export const sceneKinds = {
  "price-chart": PriceChart,
  "headline-card": HeadlineCard,
  "key-number": KeyNumber,
} as const;
/** cue（発話の開始時に出す重ね表示）になれる種別。 */
export const cueKinds = { "event-marker": EventMarker } as const;

export type Scene = PriceChart | HeadlineCard | KeyNumber;
export type Cue = EventMarker;
