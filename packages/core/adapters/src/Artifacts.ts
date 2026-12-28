import type { RunId } from "@vf/domain/Episode/aggregate/Episode.id";
import type { ArtifactMap } from "@vf/domain/Episode/values/Values";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ArtifactStore } from "./ArtifactStore.ts";

/** 読もうとした成果物が無い、または形が違う。前のステージの成果物が壊れているので恒久的な失敗。 */
export class MissingArtifact extends Data.TaggedError("MissingArtifact")<{
  readonly artifact: string;
  readonly message: string;
}> {}

/** 成果物の名前から R2 キーを作る（全体 spec §4.3）。`collect.items` → `runs/{runId}/collect/items.json`。 */
export const artifactKey = (runId: RunId, name: string): string =>
  `runs/${runId}/${name.replace(".", "/")}.json`;

/** JSON を書き、成果物の対応 `{ [name]: key }` を返す。 */
export const putJson = <S extends Schema.Codec<unknown, unknown>>(
  store: ArtifactStore["Service"],
  runId: RunId,
  name: string,
  schema: S,
  value: S["Type"],
) =>
  Effect.gen(function* () {
    const encoded = yield* Schema.encodeEffect(schema)(value).pipe(Effect.orDie);
    const key = artifactKey(runId, name);
    yield* store.putText(key, JSON.stringify(encoded), "application/json");
    return { [name]: key } as ArtifactMap;
  });

/** これまでの成果物（inputs）から名前で JSON を読み、スキーマで検証する。 */
export const getJson = <S extends Schema.Codec<unknown, unknown>>(
  store: ArtifactStore["Service"],
  inputs: ArtifactMap,
  name: string,
  schema: S,
) =>
  Effect.gen(function* () {
    const key = inputs[name];
    if (key === undefined) {
      return yield* new MissingArtifact({
        artifact: name,
        message: `artifact ${name} is not in the inputs`,
      });
    }
    const text = yield* store.getText(key);
    if (text === null) {
      return yield* new MissingArtifact({
        artifact: name,
        message: `artifact ${name} (${key}) was not found`,
      });
    }
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(text).pipe(
      Effect.mapError(
        (error) =>
          new MissingArtifact({
            artifact: name,
            message: `artifact ${name} is malformed: ${error}`,
          }),
      ),
    );
  });
