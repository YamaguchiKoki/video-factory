import type { EpisodeSettings } from "@vf/domain/Episode/values/EpisodeSettings";
import type { GenrePack } from "@vf/domain/Pack/GenrePack";
import * as Config from "effect/Config";

/**
 * 完全自動で投稿するか（`AUTO_PUBLISH`）。`"true"` なら on、`"false"` か未設定なら off
 * （パックの設定のまま）。それ以外の値は設定エラーにする。Worker の初期化で読むので、
 * 誤った値は配備の時点で止まり、設定した値は Worker に束縛される。未設定なら何も束縛されず、
 * 実行時にも既定の off になる。
 */
export const AutoPublish = Config.Literals(["true", "false"], "AUTO_PUBLISH").pipe(
  Config.withDefault("false" as const),
  Config.map((value) => value === "true"),
);

/** Episode の起動（cron と手動）が Worker の環境から受け取る値。クライアントからは受け取らない。 */
export interface StartOptions {
  readonly autoPublish: boolean;
}

/**
 * 起動する Episode の設定。自動投稿が on なら、台本のレビューと公開承認のゲートを外す。
 * それ以外（タイムアウトや差し戻しの回数、レンダリング）はパックの値のまま。
 */
export const settingsFor = (pack: GenrePack, { autoPublish }: StartOptions): EpisodeSettings =>
  autoPublish
    ? {
        ...pack.settings,
        review: { ...pack.settings.review, gate: false },
        publishGate: false,
      }
    : pack.settings;
