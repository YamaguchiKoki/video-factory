import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Episode } from "./Episode/Episode.aggregate.ts";

export class VideoFactory extends Domain.Model("VideoFactory", {
  aggregates: [Episode],
}) {}

export const VideoFactoryHandlers = Layer.empty;
