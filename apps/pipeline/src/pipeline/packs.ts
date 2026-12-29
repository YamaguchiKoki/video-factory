import type { GenrePack } from "@vf/domain/Pack/GenrePack";
import { PackRegistry } from "@vf/domain/Pack/PackRegistry";
import { fxDaily } from "@vf/genre-fx-daily/fxDaily";
import * as Layer from "effect/Layer";

/** 有効なジャンルパック。追加はここに1行足す。 */
export const packs: ReadonlyArray<GenrePack> = [fxDaily];

/** id でパックを引く。無ければ undefined。 */
export const findPack = (packId: string): GenrePack | undefined =>
  packs.find((pack) => pack.id === packId);

export const PackRegistryLive = Layer.succeed(PackRegistry, PackRegistry.of({ find: findPack }));
