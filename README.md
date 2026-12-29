# video-factory

FX ニュースの解説動画を、平日ごとに自動で作る YouTube 向けパイプライン。
ニュースを集めて（Collect）、話題を選び（Select）、台本を書く（Script）。人が台本をレビューして承認したら、
音声と映像を作り（Render）、公開する（Publish）。

- 実行基盤: Cloudflare Workers / Durable Objects / R2（[alchemy](https://alchemy.run) で定義）
- 言語・ライブラリ: TypeScript、Effect 4、alchemy Domain（集約・コマンド・ポリシー・Saga）
- 台本: Claude API（構成と本文は Opus 5.6、候補の抽出は Haiku 5.5）

現状は Collect → Select → Script までが本物で、Render（Studio）と Publish（Channel）は stub。

## インフラ構成

![インフラ構成図](docs/images/architecture.jpg)

完成時の構成（設計: [docs/superpowers/specs/2026-12-28-video-factory-design.md](docs/superpowers/specs/2026-12-28-video-factory-design.md)）。

| 要素                   | 役割                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Cron Trigger           | 30 分おきに起動し、取引日ごとに 1 回 Episode を開始する                                                                      |
| PipelineWorker         | 運用 API（`/api`）、レビュー UI、ジョブのコールバック（`/jobs/callback`）、cron の受け口                                     |
| Durable Objects        | Episode の集約と、ステージを進める Saga（ProduceEpisode）をホストする                                                        |
| R2（Artifacts）        | 各ステージの成果物（`runs/{runId}/...`）、TTS のキャッシュ                                                                   |
| Containers（renderer） | Remotion で本編・ショートの mp4 とサムネイルを作り、完了をコールバックで返す                                                 |
| Cloudflare Access      | `/api` とレビュー UI を許可した 1 人だけに開ける。`/jobs/callback` は署名トークンで守る                                      |
| 外部                   | ニュース源（RSS、FX Wave の PDF）、Claude API（台本）、Google Cloud TTS（音声）、YouTube Data API（予約投稿）、Slack（通知） |

## ディレクトリ構成

```
video-factory/
├── alchemy.run.ts                 # インフラ定義（Worker・R2・Access）。dev 以外の stage への配備はここで止める
├── apps/
│   └── pipeline/                  # Cloudflare Worker（配線だけ）
│       └── src/
│           ├── PipelineWorker.ts  # 入口: 設定を読み、cron と HTTP を登録し、パイプラインを渡す
│           ├── pipeline/          # パイプライン本体の Layer（PipelineLive）とパックの登録
│           ├── start/             # Episode の起動（cron・手動）
│           ├── inbound/           # HTTP の入口（振り分け、運用 API と Access の照合、ジョブのコールバック）
│           └── outbound/          # ステージの実装の配線（ContentStages、Stub、R2）
├── packages/
│   ├── core/
│   │   ├── domain/                # ドメイン（外部に依存しない）
│   │   │   └── src/
│   │   │       ├── Episode/       # 集約・コマンド・ポリシー・Saga・ビュー
│   │   │       ├── Content/       # ニュース・話題・台本の型と純粋な処理（重複除去、選定、ScriptLint）、ポート
│   │   │       ├── External/      # ステージのポート（Newsroom・Studio・Channel）
│   │   │       ├── Pack/          # ジャンルパックの型
│   │   │       ├── Schedule/      # 開始時刻の計画
│   │   │       └── api/           # 運用 API・ジョブ API の定義
│   │   └── adapters/              # ポートの実装（ContentNewsroom、Claude、HTTP、成果物の保存）
│   ├── plugins/                   # ニュース源のプラグイン（source-rss、source-html-pdf-index）
│   └── genres/
│       └── fx-daily/              # ジャンルパック: FX デイリー（ソース・ペルソナ・台本の規則）
└── docs/
    ├── runbooks/                  # 配備と E2E の手順
    └── superpowers/               # 設計（specs）と実装計画（plans）
```

依存の向きは `apps → adapters / plugins / genres → domain` の一方向で、oxlint（`.oxlintrc.json`）で強制している。

## Episode の状態遷移

ProduceEpisode Saga は `collect → select → script → voice → resolveVisuals → render → package → publish` の順に進み、
その進捗を Episode 集約が状態として持つ。縦がコマンド（送り手）、横が現在の状態で、マスは「次の状態 / 遷移に伴う動作」。

| コマンド \\ 現在の状態            | New                             | InProgress                                            | AwaitingReview                                                                                        | AwaitingPublish                         | Failed                                                   | Published            | Rejected             |
| --------------------------------- | ------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------- | -------------------- | -------------------- |
| `RequestEpisode`（cron・手動）    | InProgress(collect) / Saga 起動 | ✗ AlreadyRequested                                    | ✗ AlreadyRequested                                                                                    | ✗ AlreadyRequested                      | ✗ AlreadyRequested                                       | ✗ AlreadyRequested   | ✗ AlreadyRequested   |
| `RecordStageCompleted`（Saga）    | —                               | InProgress(次のステージ) / 成果物を記録               | —                                                                                                     | —                                       | —                                                        | —                    | —                    |
| `SubmitForReview`（Saga）         | —                               | AwaitingReview / レビュー期限を予約                   | —                                                                                                     | —                                       | —                                                        | —                    | —                    |
| `ApproveScript`（運用者）         | ✗ NotAwaitingReview             | ✗ NotAwaitingReview                                   | InProgress(script) / Saga に承認を通知 ※1                                                             | ✗ NotAwaitingReview                     | ✗ NotAwaitingReview                                      | ✗ NotAwaitingReview  | ✗ NotAwaitingReview  |
| `RequestRevision`（運用者）       | ✗ NotAwaitingReview             | ✗ NotAwaitingReview                                   | InProgress(script, revision+1) / Saga に差し戻しを通知 ※1 ※2                                          | ✗ NotAwaitingReview                     | ✗ NotAwaitingReview                                      | ✗ NotAwaitingReview  | ✗ NotAwaitingReview  |
| `ExpireReview`（レビュー期限）    | —                               | —                                                     | onTimeout=approve: InProgress(script) / Saga に承認を通知<br>onTimeout=reject: Rejected / Saga を中断 | —                                       | —                                                        | —                    | —                    |
| `StartJob`（Saga）                | —                               | InProgress(ジョブ実行中) / ジョブ期限を予約           | —                                                                                                     | —                                       | —                                                        | —                    | —                    |
| `RecordJobResult`（コールバック） | —                               | InProgress(ジョブなし) / Saga に結果を通知 ※3         | —                                                                                                     | —                                       | —                                                        | —                    | —                    |
| `ExpireJob`（ジョブ期限）         | —                               | InProgress(ジョブなし) / Saga に一時的な失敗を通知 ※3 | —                                                                                                     | —                                       | —                                                        | —                    | —                    |
| `SubmitForPublish`（Saga）        | —                               | AwaitingPublish                                       | —                                                                                                     | —                                       | —                                                        | —                    | —                    |
| `ApprovePublish`（運用者）        | ✗ NotAwaitingPublish            | ✗ NotAwaitingPublish                                  | ✗ NotAwaitingPublish                                                                                  | InProgress(publish) / Saga に承認を通知 | ✗ NotAwaitingPublish                                     | ✗ NotAwaitingPublish | ✗ NotAwaitingPublish |
| `BeginPublish`（Saga）            | —                               | InProgress(変化なし) / 公開の許可を返す ※4            | —                                                                                                     | —                                       | —                                                        | —                    | —                    |
| `RecordPublished`（Saga）         | —                               | **Published**                                         | —                                                                                                     | —                                       | —                                                        | —                    | —                    |
| `MarkFailed`（Saga）              | —                               | Failed(ステージ)                                      | Failed(ステージ)                                                                                      | Failed(ステージ)                        | —                                                        | —                    | —                    |
| `RetryEpisode`（運用者）          | ✗ NotFailed                     | ✗ NotFailed                                           | ✗ NotFailed                                                                                           | ✗ NotFailed                             | InProgress(再開ステージ, attempt+1) / 新しい Saga を起動 | ✗ NotFailed          | ✗ NotFailed          |
| `RejectEpisode`（運用者）         | ✗ NotRequested                  | **Rejected** / Saga を中断                            | **Rejected** / Saga を中断                                                                            | **Rejected** / Saga を中断              | **Rejected**                                             | ✗ AlreadyTerminal    | ✗ AlreadyTerminal    |

- `—`: 無視する（イベントを出さず、状態もそのまま）。`✗ X`: Rejection `X` で拒否する。
- 現在の attempt・revision・jobAttempt と合わないコマンドや、再実行で重なったコマンドは、どのマスでも `—`（冪等）。
- ※1 revision が古ければ `✗ StaleRevision`。※2 `maxRevisions` を超えると `✗ RevisionLimitReached`。
- ※3 実行中のジョブと一致するときだけ。一時的な失敗なら Saga が `maxAttempts` まで起動し直す。
- ※4 公開ゲートが OFF か承認済みのときだけ許可する。却下・失敗の後は `—` になり、Saga は公開せずに終わる。
- 終状態は Published と Rejected。Failed から出られるのは `RetryEpisode` と `RejectEpisode` だけ。

## 開発

```
pnpm install
pnpm check        # fmt・lint・型検査・テスト
pnpm dev          # alchemy dev（ローカル）
```

配備と E2E の手順は [docs/runbooks/dev-e2e.md](docs/runbooks/dev-e2e.md) を参照。

## 運用

### 完全自動で投稿する

既定では、台本のレビュー（と、パックが求めれば公開の承認）を人が行う。配備時に `AUTO_PUBLISH=true` を渡すと、cron と手動の起動の両方で、レビューと公開承認のゲートを外して Episode を始める（パックの他の設定はそのまま）。未設定か `false` なら既定どおり、それ以外の値は配備の plan で設定エラーになる。

```
AUTO_PUBLISH=true JOB_TOKEN_SECRET=... ACCESS_ALLOWED_EMAIL=... ANTHROPIC_API_KEY=... pnpm run deploy --stage dev --yes
```

on か off かは Worker の起動時に debug ログ（`auto publish is on` / `off`）で出る。既定のログレベルでは表示されないので、見るときはログレベルを Debug に下げる（init は isolate ごとに走るため、info にはしない）。いまは Studio と Channel が stub なので、on にしても実際には何も投稿されない。
