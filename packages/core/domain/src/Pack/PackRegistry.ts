import * as Context from "effect/Context";
import type { GenrePack } from "./GenrePack.ts";

/** packId からパックを引く。パックの一覧は apps/pipeline が持つ（domain はレジストリを参照しない）。 */
export class PackRegistry extends Context.Service<
  PackRegistry,
  { readonly find: (packId: string) => GenrePack | undefined }
>()("VideoFactory/PackRegistry") {}
