import { MIN_SECRET_BYTES } from "@vf/adapters/JobToken";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

/**
 * ジョブのコールバック用トークンの秘密鍵。短すぎる値は設定エラーにする
 * （Worker の初期化で読むので、配備の時点で失敗する）。値はエラーに含めない。
 */
export const JobTokenSecret = Config.Redacted("JOB_TOKEN_SECRET").pipe(
  Config.mapEffect((secret) =>
    new TextEncoder().encode(Redacted.value(secret)).length >= MIN_SECRET_BYTES
      ? Effect.succeed(secret)
      : Effect.fail(
          new Config.ConfigError(
            new ConfigProvider.SourceError({
              message: `JOB_TOKEN_SECRET must be at least ${MIN_SECRET_BYTES} bytes`,
            }),
          ),
        ),
  ),
);

/** {@link JobTokenSecret} を1度だけ読み、署名（stub のレンダラ）と検証（コールバック）で共有する。 */
export class JobSecret extends Context.Service<JobSecret, Redacted.Redacted<string>>()(
  "VideoFactory/JobSecret",
) {}

export const JobSecretLive = Layer.effect(
  JobSecret,
  Effect.gen(function* () {
    return yield* JobTokenSecret;
  }),
);
