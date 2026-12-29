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

## Episode の状態遷移

ProduceEpisode Saga は `collect → select → script → voice → resolveVisuals → render → package → publish` の順に進み、
その進捗を Episode 集約が状態として持つ。状態は Episode だけが変え、Saga・運用者・期限（Policy）はコマンドを送る。

| 現在                          | コマンド（送り手）                                     | 次                                          | 補足                                                              |
| ----------------------------- | ------------------------------------------------------ | ------------------------------------------- | ----------------------------------------------------------------- |
| New                           | `RequestEpisode`（cron・手動）                         | InProgress（collect）                       | Saga を起動する                                                   |
| InProgress                    | `RecordStageCompleted`（Saga）                         | InProgress（次のステージ）                  | 成果物を `completed` に記録する                                   |
| InProgress（script）          | `SubmitForReview`（Saga）                              | AwaitingReview                              | レビューゲートが ON のとき。期限を予約する                        |
| AwaitingReview                | `ApproveScript`（運用者）                              | InProgress（script）                        | Saga に承認を伝え、voice へ進む                                   |
| AwaitingReview                | `RequestRevision`（運用者）                            | InProgress（script、revision + 1）          | Saga が書き直す。上限は `maxRevisions`                            |
| AwaitingReview                | `ExpireReview`（期限）                                 | InProgress（script）または Rejected         | `onTimeout` が approve か reject か                               |
| InProgress（render）          | `StartJob`（Saga）                                     | InProgress（ジョブ実行中）                  | 期限を予約する                                                    |
| InProgress（render）          | `RecordJobResult`（コールバック）・`ExpireJob`（期限） | InProgress                                  | 結果を Saga に伝える。一時的な失敗は `maxAttempts` まで起動し直す |
| InProgress（publish）         | `SubmitForPublish`（Saga）                             | AwaitingPublish                             | 公開ゲートが ON のとき                                            |
| AwaitingPublish               | `ApprovePublish`（運用者）                             | InProgress（publish）                       |                                                                   |
| InProgress（publish）         | `BeginPublish` → `RecordPublished`（Saga）             | **Published**                               | 公開の直前に、却下されていないかを確かめる                        |
| InProgress・Awaiting\*        | `MarkFailed`（Saga）                                   | Failed（ステージ）                          | 一時的な失敗のリトライを使い切ったとき                            |
| Failed                        | `RetryEpisode`（運用者）                               | InProgress（再開するステージ）、attempt + 1 | 新しい Saga を起動し、それより前の成果物を使い回す                |
| New・Published・Rejected 以外 | `RejectEpisode`（運用者）                              | **Rejected**                                | Saga を中断する                                                   |

- 終状態は Published と Rejected。Failed から出られるのは `RetryEpisode` と `RejectEpisode` だけ。
- 古い attempt・revision・jobAttempt のコマンドや、再実行で重複したコマンドは、何もせずに無視する（冪等）。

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

## 開発

```
pnpm install
pnpm check        # fmt・lint・型検査・テスト
pnpm dev          # alchemy dev（ローカル）
```

配備と E2E の手順は [docs/runbooks/dev-e2e.md](docs/runbooks/dev-e2e.md) を参照。
