# video-factory 全体設計

- 日付: 2026-12-28
- ステータス: 設計承認済み（実装前）
- 前身: `YamaguchiKoki/video-factory-old`（AWS Step Functions + 対話形式ラジオ）

## 1. 目的とスコープ

ニュースを収集し、1人のナレーターが視聴者に語りかける形式の YouTube 動画を自動生成するパイプライン。
最初のジャンルは FX（主要通貨ペアのニュース + 実際の値動きチャート）だが、ファッション・美術など
全く異なるジャンルを **ジャンルパック** の追加だけで作れることを設計目標とする。

### 1.1 1回の実行で出力するもの

| 出力 | 内容 |
|---|---|
| 本編動画 | 16:9、10〜15分 |
| ショート動画 | 9:16、60秒以内。本編の切り抜きではなく専用台本から生成 |
| YouTube メタデータ | タイトル、概要欄（出典リンク付き）、固定コメント、サムネイル |
| 公開 | YouTube Data API による本編・ショートの予約投稿 |

### 1.2 番組フォーマット（全ジャンル共通・コア固定）

```
挨拶 → トピック外観 → トピック×3 [前提 → 詳細 → 深掘り] → クロージング
```

ジャンルパックはフォーマットを変更できない。語り口（persona、フェーズごとのプロンプト）のみ調整できる。

### 1.3 非スコープ

- 対話形式（複数話者）
- 単語単位の音声・映像同期（同期粒度は発話の開始。§4.4）
- FX 以外のジャンルパックの実装（構造上の対応のみ）

## 2. 技術スタック

| 項目 | 採用 | 備考 |
|---|---|---|
| ドメインモデル〜IaC | alchemy v2（Effect） | `v2.0.0-beta.88` 時点。バージョン固定し、破壊的変更への追従コストを前提とする |
| 実行基盤 | Cloudflare（Workers Paid） | Workers、Durable Objects（Domain/Saga）、R2、Containers、Cron Triggers、Static Assets |
| LLM | Claude API（Anthropic 直接） | 台本本文は上位モデル、候補生成・分類は軽量モデル。モデル名・価格は実装時に公式ドキュメントで確認 |
| TTS | Google Cloud Text-to-Speech（Chirp 3 HD、ja-JP） | 想定使用量は月約15万字で無料枠（月100万字）内。無料枠が無い最悪ケースでも 15万字 × $30/100万字 ≒ 月 $4.5。料金は実装前に公式ページで再確認 |
| レンダラ | Remotion（Cloudflare Containers 上） | Renderer ポートの1実装。Cloudflare 外の実装への差し替えを許容する |
| パッケージ管理 | pnpm（monorepo） | |
| Lint / Format | oxlint / oxfmt | |
| テスト | `@effect/vitest`、alchemy Domain の Story | |

## 3. アーキテクチャ

### 3.1 中心概念

1本の動画制作 = 1つの **`ProduceEpisode` Saga**（alchemy Domain）。

- **Episode 集約**（キー: `runId`）: 制作の状態・各ステージの成果物の R2 キー・公開済み videoId を記録する。
- **Saga**: ステージを `Activity` として順に実行する。各 Activity の結果は永続化され、中断・失敗後は最後に完了したステップの次から再開する。
- **待機**: レビューゲートと長時間ジョブの完了待ちは `DurableDeferred` + `signal` で実装する。待機中は計算資源を消費しない。
- **ExternalSystem**: 外部とのやり取り（ニュース取得、LLM、TTS、レンダリング、YouTube 等）はモデル側の言葉でポートとして宣言し、実装は Layer で与える。

### 3.2 ステージ

```
Cron Trigger（パックの schedule） / 手動起動（運用 API）
  │ RequestEpisode(runId, packId, window, settings, trigger)
  ▼
Episode 集約 ── EpisodeRequested ──▶ Policy が Saga を起動
  ▼
ProduceEpisode Saga
  1. Collect         NewsSource（role=news）で記事収集 / SignalProvider でシグナル収集
  2. Select          トピック3件をハイブリッド選定
  3. Script          本編・ショートの台本 + ビジュアル指示 + ScriptLint
  ⏸ ReviewGate       DurableDeferred（パック設定で無効化可）
  4. Voice           Narrator で音声合成（発話単位キャッシュ）
  5. ResolveVisuals  ビジュアル指示を実データに解決
  6. Render          本編・ショートのレンダリングジョブ起動 → 完了 signal を待つ
  7. Package         タイトル・概要欄・固定コメント・サムネイル
  ⏸ PublishGate      DurableDeferred（任意。既定は無効）
  8. Publish         YouTube へ予約アップロード
```

長時間ジョブ（Render、コンテナ上の ResolveVisuals）は、Activity がジョブを起動して即座に返り、
Saga はジョブからの完了 signal を `DurableDeferred` で待つ。20〜40分の処理を1つの Activity でブロックしない。

- 完了 signal の値は `Succeeded(artifactKeys) | Failed(reason, transient)` で、失敗も signal で返す。
- 各ジョブには期限（Render は既定60分）を設け、期限切れは一時的失敗として扱い、ジョブを再起動する（上限あり）。
- コンテナから pipeline へのコールバックは、ジョブ起動時に発行する **ジョブ単位の署名トークン**
  （runId・ジョブ名・試行番号・有効期限を HMAC 署名）で認証する。pipeline は署名と試行番号を検証し、
  古い試行からの遅れたコールバックは無視する。

### 3.3 ポート（ExternalSystem）一覧

| ポート | 責務 | 初期実装 |
|---|---|---|
| `NewsSource` | 対象期間の記事を `NewsItem` に正規化して返す | `source-rss`、`source-html-pdf-index` |
| `SignalProvider` | 候補シグナル（対象・時刻・強度）を返す | `signal-fx-price-move` |
| `VisualResolver` | ビジュアル指示を描画用データに解決する | 各 `visual-*` プラグインの `resolve` |
| `Writer` | トピック候補生成・台本生成など LLM 呼び出し | Claude API |
| `Narrator` | 発話列を音声と長さに変換する | Google Cloud TTS |
| `Renderer` | タイムラインから mp4 を生成する | `apps/renderer`（Remotion on Containers） |
| `Thumbnailer` | 背景 + テキスト合成でサムネイルを生成する | renderer の静止画出力 |
| `Publisher` | 予約投稿・非公開化 | YouTube Data API |
| `Notifier` | レビュー待ち・失敗・公開完了の通知 | Slack（Incoming Webhook） |
| `ArtifactStore` | 成果物の保存・取得 | R2 |

**domain から見たポート:** Saga が直接呼ぶのは、ステージ単位の ExternalSystem 3つ（`Newsroom`: collect / select / write、`Studio`: narrate / resolveVisuals / startRender / package、`Channel`: publish）と、Context.Service ポートの `Notifier` だけ。上表の部品ポート（NewsSource、SignalProvider、Writer など）は、これらのアダプタの内側で組み合わせる。`ArtifactStore` もアダプタ側（`core/adapters`）のポートで、domain は R2 キーの対応（ArtifactMap）だけを扱う。失敗は `StageFailure { reason, transient }` で返し、transient ならステップ内でリトライする。

### 3.4 Cloudflare リソース

| リソース | 用途 |
|---|---|
| Worker（`apps/pipeline`） | Domain のホスト、Cron、運用 API（Cloudflare Access の背後）、ジョブのコールバック、Layer の組み立て。レビュー UI（Static Assets）はサブプロジェクト2で追加する（§5.4） |
| Durable Objects | Episode 集約・Saga run（alchemy Domain が管理） |
| R2 | 成果物（`runs/{runId}/...`）、TTS キャッシュ、市場データキャッシュ |
| Containers（`apps/renderer`） | `/render`（Remotion）、暫定の `/resolve`（Node 依存のビジュアル解決） |
| Cron Triggers | パックの schedule による起動 |
| Secrets | `JOB_TOKEN_SECRET`（ジョブのコールバック用トークンの HMAC 鍵）。`ANTHROPIC_API_KEY`（サブプロジェクト2から）。サブプロジェクト3以降で Google / YouTube OAuth リフレッシュトークン / Slack Webhook URL を追加する |
| Access | スタックが2つの Access アプリケーションを作る。Worker 全体（workers.dev とプレビュー URL）を守るもの（許可するメールアドレスは配備時の環境変数 `ACCESS_ALLOWED_EMAIL`）と、`/jobs/callback` だけを通す bypass。Worker は Access が通したリクエストに付く `ctx.access` から操作者のメールアドレスを得て、同じ `ACCESS_ALLOWED_EMAIL` と照合する（別の Access アプリケーションに通されても、許可した人しか使えない）。Zero Trust の組織（チームドメイン）はアカウントに1つで変更できないため、スタックでは管理しない |

Containers の上限（2026-12 時点）: 定義済み最大 `standard-4`（4 vCPU / 12 GiB / 20 GB）、カスタムで最大 8 vCPU / 24 GiB / 40 GB。

## 4. ジャンルパックとステージ間の契約

### 4.1 ジャンルパックのマニフェスト

```ts
GenrePack {
  id: "fx-daily",
  locale: "ja-JP",
  schedule: { timeZone: "America/New_York", time: "17:00", weekdays: [1, 2, 3, 4, 5], startAfterMinutes: 30, maxDelayMinutes: 180 },
  window: { lookbackHours: 24 },
  topicCount: 3,
  sources: [
    rss({ name: "investingLive", role: "news", urls: ["https://investinglive.com/feed/news/", "https://investinglive.com/feed/centralbank/"] }),
    rss({ name: "ZeroHedge", role: "news", urls: ["https://www.zerohedge.com/fullrss2.xml"] }),
    htmlPdfIndex({ name: "FX Wave", role: "context", url: "https://www.matsui.co.jp/fx/market/fx_wave/" }),
  ],
  signals: [ fxPriceMove({ pairs: ["EURUSD", "USDJPY", "GBPUSD", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD", "EURJPY", "GBPJPY"], spikeThreshold }) ],
  visuals: [ priceChart(), eventMarker(), headlineCard(), keyNumber() ],
  fallbackVisual: "headline-card",
  scoring: { newsWeight, signalWeight, recencyWeight, diversity },
  persona: { name, tone, glossary, phasePrompts: { premise, detail, deepDive } },
  settings: {
    review: { gate: true, timeoutMinutes: 120, onTimeout: "reject", maxRevisions: 3 },
    publishGate: false,
    render: { deadlineMinutes: 60, maxAttempts: 2 },
  },
  publish: { youtube: { channel, privacy, publishAt: "08:00 Asia/Tokyo", lateMargin: "10m" }, thumbnailStyle, descriptionTemplate },
}
```

**スケジュールの解釈**

- NY クローズ（17:00 America/New_York）は UTC で冬 22:00・夏 21:00 と変わるため、固定 UTC の cron は使わない。
  Cron Trigger は30分おきに起動し、「直近のセッション終了から `startAfterMinutes` 以上・`maxDelayMinutes` 以下」
  のときだけ `RequestEpisode` を送る。作成済みなら `AlreadyRequested` で拒否されるので、重複起動しても1つだけ作られる。
- 取引所の休場日は考慮しない（平日判定のみ。12/25 や 1/1 も作られる）。休場日カレンダーはサブプロジェクト2（コンテンツ）で扱う。
- `runId = {packId}:{取引日（NY 時間）}`。同じ取引日の Episode は1つだけ作られる（Cron の重複起動に対して冪等）。
- 対象は NY の月〜金セッション。JST では火〜土の朝に実行される。
- 想定タイムライン（冬時間）: 07:30 JST 開始 → Collect〜Script 約10分 → レビュー最大2時間 → Voice〜Render 約45分。
- 公開予約時刻 = max(`publishAt`, 完成時刻 + `lateMargin`)。予定より遅れた場合も公開はするが、Notifier で遅延を通知する。
- fx-daily の `publishAt` は 08:00 JST。夏時間は 06:30 開始で間に合う。冬時間は 07:30 開始のため、完全自動でも 08:35 前後の公開になる見込みで、この遅れは許容する（2026-12-29 決定）。

- 手動起動では取引日を指定できる。`window` と `settings` は常にパックから導き、クライアントは上書きできない（§6.2）。
- `review.onTimeout` の既定は `reject`（誤情報の自動公開を防ぐ）。`approve` も設定できる。
- `settings` は `RequestEpisode` の入力としてそのまま Episode に渡る（domain はパックのレジストリを参照しない）。
- Worker の環境変数 `AUTO_PUBLISH=true` は、起動時（cron と手動の両方）に `review.gate` と `publishGate` を `false` に上書きする（完全自動。他の設定はパックのまま）。上書きは Worker の環境からだけ行い、クライアントからは受け取らない。未設定か `false` ならパックの値を使う。

### 4.2 ソースの役割（role）

| role | 扱い | FX での例 |
|---|---|---|
| `news` | Collect の対象。トピック候補を生む | investingLive、ZeroHedge |
| `context` | 候補を生まない。Script で関連トピックの背景資料として LLM に渡す。期間は「最新号」単位 | FX Wave（日本語の週次 PDF。Claude API に PDF のまま渡す） |

### 4.3 成果物（R2: `runs/{runId}/`）

**命名規則（暫定）**: `ArtifactMap` の名前は `"<prefix>.<name>"`（例: `collect.items`、`script.r1`）とし、
R2 キーは `runs/{runId}/<prefix>/<name>.json` にする（例: `runs/fx-daily:2026-12-24/collect/items.json`）。
`<prefix>` はステージを表す短い名前で、`Stage` の値とは限らない（ResolveVisuals は `visuals`）。
サブプロジェクト1の stub（`apps/pipeline/src/outbound/StubStages.ts`）がこの規則で書く。サブプロジェクト2〜4の本物の
アダプタもこの規則に従う。キーにはまだ Episode の試行（`attempt`）を含めないので、再開（`RetryEpisode`）は
同じキーを上書きする。試行ごとに残す必要が出たら、そのとき規則を改める。下表は本物のアダプタが作る成果物で、
stub のプレースホルダの名前（`script.r1`、`visuals.resolved`、`publish.result` など）とは一致しない。

| ステージ | 成果物 | 内容 |
|---|---|---|
| Collect | `items.json`、`signals.json`、`context.json` | 記事（id、ソース、URL、日時、本文、言語）とソース別取得状況 / シグナル（id、種別、対象、時刻、強度、payload） / context 資料の参照 |
| Select | `topics.json` | 3トピック（参照記事 id・シグナル id、対象、時間範囲、切り口、スコア内訳） |
| Script | `script.json`、`short-script.json`、`lint.json` | §4.4 / ScriptLint 結果 |
| Voice | `narration.json`（本編・ショート別）、発話ごとの音声 `tts/{hash}.wav` | 発話 id ごとの音声キー・開始位置・長さ（ms） |
| ResolveVisuals | `visuals.json` | scene・cue ごとの解決済みデータ、フォールバック記録 |
| Render | `long.mp4`、`short.mp4` | |
| Package | `metadata.json`、`thumbnail.png` | |
| Publish | `publish.json` | videoId、予約時刻 |

### 4.4 台本スキーマ

```ts
Script {
  title,
  topics: TopicRef[3],
  sections: [ Greeting, Overview, TopicSection, TopicSection, TopicSection, Closing ]
}
TopicSection { topicId, blocks: [Block<"premise">, Block<"detail">, Block<"deepDive">] }
Block        { phase, scene: Visual, utterances: Utterance[] }
Utterance    { id, text, reading?, cues: Cue[] }

Visual = パックで有効なビジュアル種別の判別共用体
  例: { kind: "price-chart", pair: "EURUSD", tf: "M5", range: { from, to } }
Cue    = パックで有効なキュー種別の判別共用体
  例: { kind: "event-marker", at: "2026-12-27T13:30Z", label: "米CPI" }
```

挨拶・外観・クロージングも `Block` と同じ形（scene + utterances）を持つ。ショート台本は
`hook → 1トピック（要約） → CTA` の固定構造で、同じ `Block` / `Utterance` 型を使う。

**原則**

1. 指示はフレームや秒で書かない。「どの発話か」と「ドメイン参照（市場時刻など）」だけを書く。秒・フレームは Voice 後に決まる。
2. 同期粒度は **発話の開始**。cue は所属する発話の開始時に出現する。台本生成時に「1発話 ≒ 1文」に区切らせる。
3. 台本スキーマはパックごとに生成する。有効なビジュアル種別のスキーマだけの共用体を LLM の構造化出力に渡す。
4. ビジュアル種別 = `schema` + `resolve` + `component` の組。`resolve` は Worker/コンテナ側、`component` は renderer 側で import する。

## 5. ステージ詳細

### 5.1 Collect（決定的処理）

- `NewsSource` は対象期間内の記事を `NewsItem` に正規化する。記事 id は正規化 URL のハッシュ。ソース横断の重複は URL と見出し類似度で除去する。
- ZeroHedge のように対象外の話題を含むソースは、Select の候補生成で関連度により除外する。
- `signal-fx-price-move` はペアごとに次の2種類を出す。
  - 期間全体の変動率
  - 急変イベント（M5 足で閾値超えの値幅。発生時刻を必ず持つ）
- 一部ソースの失敗・0件は続行し、ソース別取得状況を記録する。**全 news ソースが失敗した場合のみ** Saga を失敗させる。
- `context` ソースは最新号を取得し参照を記録する（本文の解釈は Script で行う）。

### 5.2 Select（ハイブリッド選定）

1. **候補生成（LLM）**: 記事群を「出来事」単位にクラスタリングし、関連対象と想定時刻、ニュース重要度を付与する。
2. **紐づけ（決定的）**: 候補とシグナルを対象・時刻の近さで結びつける。記事と結びつかない急変イベントは「理由不明の急変」候補として追加する。
3. **スコアリング（決定的）**: ニュース重要度 × 値動き強度 × 鮮度（重みはパック設定）。
4. **選定（決定的）**: 上位から `topicCount` 件。同一対象への偏りを避ける多様性制約を適用する。

スコア内訳は `topics.json` に保存し、レビュー時に選定理由を確認できるようにする。

### 5.3 Script（LLM + 決定的検証）

- 2段階生成: (1) 構成（トピックごとの要点、フェーズごとの scene 選択） → (2) 本文（発話・cue）。
- persona・phasePrompts・glossary・関連する context 資料を注入する。ソースは英語/日本語、台本は日本語。
- 構造化出力はスキーマ検証 + リトライの共通ヘルパーに一本化する（旧版の `finishReason` 未確認による黙った `undefined`、`$schema` ラップ事故への対策）。
- **ScriptLint**（決定的）。違反時は違反内容を添えて再生成（上限回数あり）。上限到達時は警告付きでレビューへ回す。
  - cue の `at` が対象期間内にあり、対応するシグナルまたは記事が存在する
  - scene の対象・時間足がトピックの対象と整合する
  - 本文中の数値（レート・変動幅）がシグナル値と大きく乖離しない
  - 1発話の文字数上限、フォーマット構造の充足
  - ソース本文との長い逐語一致がない（引用は短く、出典を明記。FX Wave・ZeroHedge の著作権への配慮）

### 5.4 ReviewGate

- 管理 UI（`apps/pipeline` の Static Assets）でトピック・台本・lint 結果を表示する。UI はサブプロジェクト2で作り、サブプロジェクト1では運用 API（HTTP + OpenAPI、Cloudflare Access の背後）だけを提供する。
- 操作: **承認** / **差し戻し**（コメント付き。同じ Saga 内で Script のみ再実行、Collect・Select の結果は再利用） / **却下**。
- 差し戻しのループは revision 番号付きで実装する（§6.4）。`review.maxRevisions` を超える差し戻しは `RevisionLimitReached` で拒否され、運用者が承認か却下を選ぶ（自動で却下にはしない）。
- `review.timeoutMinutes` 経過時は `review.onTimeout` に従う（既定 `reject`）。Policy が `ExpireReview { attempt, revision }` を予約し、まだその試行のその revision を待っていれば Episode が `onTimeout` に従って決める。
- ゲート無効時は即時に承認扱いで進む。

### 5.5 Voice

- `Narrator` は発話列から発話ごとの音声と長さを返す。**Worker 上で1本の WAV に結合はしない**（14分の WAV はメモリ上限に近い）。
  コア側でフェーズ境界の無音を含めた開始位置を計算して `narration.json` に記録し、renderer が発話ごとの音声を開始位置に配置する。
- 読み替え（`EURUSD` → 「ユーロドル」、`FOMC` など）はパックの glossary で行う。Chirp 3 HD での読み指定の方法（SSML・カスタム発音の対応範囲）は実装時に確認し、
  非対応ならテキスト側の置換で対応する。
- 発話単位キャッシュ: キー = hash(text, reading, voice, params)。R2 に保存し、差し戻し時は変更された発話のみ再合成する。

### 5.6 ResolveVisuals

- 台本中の全 scene・cue について各ビジュアル種別の `resolve` を呼ぶ。同一 (pair, tf, range) の取得はまとめる。
- `price-chart` は dukascopy から OHLC を取得する。取得結果は R2 にキャッシュする。
- 実行場所は暫定で `apps/renderer` の `/resolve`（spike 2 の結果で pipeline に移す）。
- 解決失敗した scene はパックの `fallbackVisual` に置換し警告を記録する。動画全体は止めない。

### 5.7 Render

- **タイムライン構築**は純粋関数（`core/domain`）。
  - 入力: 台本、音声タイミング、解決済みビジュアル、レイアウト（16:9 / 9:16）
  - 出力: フレーム単位のトラック（scene 区間、cue の出現・消滅、字幕）
- `Renderer` はタイムラインを受け取り mp4 を返す。入出力は R2 経由、完了時に Saga へ signal を送る。
- 本編とショートは同じパイプラインで、レイアウトのみ異なる。

### 5.8 Package

- 概要欄の出典リンクは `items.json` / `context.json` から機械的に生成する。
- サムネイルは「背景 + テキスト合成」の2段構成。FX では主役ペアのチャートを背景にし、画像生成モデルは必須としない。
- フォントは renderer イメージに同梱し、実行環境（コンテナ）上で登録成功を検証する（macOS での確認は本番の証拠にならない）。

### 5.9 Publish

- YouTube Data API で本編・ショートを予約投稿する。
- videoId を Episode 集約に記録し、同一 runId での二重アップロードを防ぐ（冪等）。
- アップロード後の失敗に対する補償は「非公開に戻す」。公開の直前に `BeginPublish` で Episode に確認を取るが、確認からアップロードまでの間に届いた却下は防げない。その場合もこの補償で非公開に戻す（サブプロジェクト5）。
- 固定コメントは API で固定できない可能性がある（spike 5）。できない場合は、コメントの投稿のみ自動で行い、固定は手動とする。
- 未監査の API プロジェクトからのアップロードが非公開に制限される場合（spike 5）、監査が通るまでは PublishGate を有効にし、公開操作は手動で行う。

## 6. コア骨格（サブプロジェクト1の詳細）

### 6.1 Episode 集約の状態

```
New → InProgress{stage} ─→ AwaitingReview{revision, candidate} ─┬→ InProgress{script…package}
          ▲                         │ RevisionRequested（revision + 1）│     → AwaitingPublish → InProgress{publish} → Published
          └─────────────────────────┘                               │
終端: Published / Rejected      Failed{stage, reason} は RetryEpisode（attempt + 1）または RejectEpisode でのみ抜けられる
```

進行中の状態（InProgress / AwaitingReview / AwaitingPublish / Failed）は共通して packId、window、settings、attempt、revision、完了済みステージ（stage と成果物）、実行中のジョブを持つ。

### 6.2 Command / Event / Rejection

システム（Saga・Policy・コールバック）が送るコマンドは拒否しない。状態や attempt / revision が合わなければ何もしない（`[]`）。ステップと Policy は少なくとも1回実行され、再実行されうるため。

| Command | 送り手 | 主な入力 | Event | Rejection |
|---|---|---|---|---|
| `RequestEpisode` | cron / Worker の手動起動ルート | runId、packId、window、settings、trigger | `EpisodeRequested` | `AlreadyRequested` |
| `RecordStageCompleted` | Saga | attempt、stage、成果物 | `StageCompleted` | なし |
| `SubmitForReview` | Saga | attempt、revision、候補 | `ScriptSubmittedForReview`（timeoutMinutes 付き） | なし |
| `ApproveScript` | 運用者 | revision、by | `ScriptApproved` | `NotAwaitingReview`、`StaleRevision` |
| `RequestRevision` | 運用者 | revision、comment、by | `RevisionRequested` | `NotAwaitingReview`、`StaleRevision`、`RevisionLimitReached` |
| `RejectEpisode` | 運用者 | reason、by | `EpisodeRejected` | `NotRequested`、`AlreadyTerminal` |
| `ExpireReview` | 予約（ReviewDeadline） | attempt、revision | `EpisodeRejected` または `ScriptApproved` | なし |
| `StartJob` | Saga | attempt、job、jobAttempt | `JobStarted`（deadlineMinutes 付き） | なし |
| `RecordJobResult` | コールバック | attempt、job、jobAttempt、result | `JobFinished` | なし（古い結果は無視） |
| `ExpireJob` | 予約（JobDeadline） | attempt、job、jobAttempt | `JobFinished`（一時的失敗） | なし |
| `SubmitForPublish` | Saga | attempt | `PublishApprovalRequested` | なし |
| `ApprovePublish` | 運用者 | by | `PublishApproved` | `NotAwaitingPublish` |
| `BeginPublish` | Saga | attempt | `PublishStarted` | なし（進行中でない、別の試行、公開が未承認なら何もしない。Saga は `PublishStarted` が出たときだけ公開する） |
| `RecordPublished` | Saga | attempt、videoIds | `EpisodePublished` | なし（公開済みなら無視） |
| `MarkFailed` | Saga の finalizer | attempt、stage、reason | `EpisodeFailed` | なし（終端や別の試行なら無視） |
| `RetryEpisode` | 運用者 | fromStage?（省略時は失敗したステージ） | `EpisodeRetried`（attempt + 1、再利用するステージ付き） | `NotFailed` |

Policy は集約の状態を読めないため、イベントに必要な値（attempt、revision、settings 由来のタイムアウト）を載せる。Policy は次の4つ: `EpisodeOrchestration`（Saga の起動・signal・却下時の interrupt）、`ReviewDeadline`、`JobDeadline`、`Notifications`。

運用 API の操作者（`by`）は、当面クライアントが送る値を使う（`ctx.access` のメールアドレスで上書きするのはサブプロジェクト2）。

`RequestEpisode` は運用 API（HTTP）に公開しない。クライアントが settings を送れると、レビューのゲートを外せてしまうため。運用者の手動起動は Worker のルート `POST /api/episodes/start`（Access の背後）で受け付ける。受け取るのは `packId` と任意の `tradingDate`（パックのタイムゾーンの暦日）だけで、Worker がパックのレジストリから window（指定した取引日、省略時は直近のセッション終了から `lookbackHours` 遡る）と settings を導き、`trigger: "manual"` で in-process に `RequestEpisode` を送る。未知のパックは 404、取引日の誤り（対象外の曜日、まだ終了していないセッション、7日より前のセッション）は 422、作成済み（`AlreadyRequested`）は 409 を返す。

### 6.3 不変条件（`Verify.aggregate` で検証）

- 公開は1 Episode につき最大1回（`EpisodePublished` は高々1件）。
- 承認・差し戻しは現在の revision に対してのみ有効。
- `Published` / `Rejected` は終端で、以後どの Command も状態を変えない。`Failed` は `RetryEpisode` または `RejectEpisode` でのみ抜けられる。
- revision 数は `review.maxRevisions` を超えない。

既知の制約: alchemy の Verify は `Schema.Record`（index signature を持つ schema）を作れない値として扱う。
`ArtifactMap` を運ぶコマンド（`RecordStageCompleted`、`SubmitForReview`、`RecordJobResult` の成功）を含む列は探索で実コードに再生されず、
`AwaitingReview` 以降のレビューのループは探索に入らない。上の規則はコマンドごとの証明で `checked` に留まり、
レビューのループは Review / Idempotency の Story で担保する。テストはこの種類の未検証だけを既知として許す。

### 6.4 Saga の試行と再開

- Saga のキーは `{runId}#{attempt}`。`RetryEpisode` は attempt を増やし、新しい Saga run を起動する。
- 新しい run の各ステージは、まず Episode に `StageCompleted` が記録されているかを確認し、記録済み（かつ `fromStage` より前）なら成果物キーを再利用してスキップする。
- Script とレビューのループでは、Activity 名と Deferred 名に revision 番号を付ける（`script#1`、`review#1`、`script#2` …）。
  これにより、完了済み Activity の結果を返すだけになってしまう問題を避け、同じ Saga run 内で再生成できる。
- 長時間ジョブの Deferred も試行番号付き（`render#{n}`）とし、古い試行の signal を受け付けない。

### 6.5 ジャンルパックの読み込み

- ジャンルパックは `apps/pipeline` が静的に import し、`packId` をキーにしたレジストリに登録する（実行時の動的ロードはしない）。
- マニフェストはスキーマ（`GenrePack`。タイムゾーンは Intl.DateTimeFormat が受け付けるものに限る）で検証し、テスト（`apps/pipeline/test/pipeline/packs.test.ts`）で全パックの検証と id の一意性を確かめる。マニフェストが参照するプラグインの Layer が揃っていない場合は型エラーにする。
- パックに有効なビジュアル種別から、台本スキーマ（判別共用体）をパックごとに生成する。

## 7. リポジトリ構成

```
apps/                         デプロイ単位（組み立てのみ。ロジックを持たない）
  pipeline/                   Worker：Domain ホスト、Cron、運用 API、レビュー UI（サブプロジェクト2）、Layer の組み立て
  renderer/                   コンテナ：/render（Remotion）、暫定 /resolve
                              ローカルの Remotion Studio とフィクスチャ
packages/
  core/
    domain/                   Episode、Saga、ポート、番組フォーマット、
                              純粋ロジック（スコアリング、紐づけ、ScriptLint、タイムライン構築）
    adapters/                 ジャンル非依存の Layer：Claude、Google TTS、YouTube、R2、Slack
  plugins/                    ジャンル横断で再利用する部品（部品ごとに1パッケージ）
    source-rss/
    source-html-pdf-index/
    signal-fx-price-move/
    visual-price-chart/       exports: ./resolve, ./component
    visual-event-marker/
    visual-headline-card/
    visual-key-number/
  genres/
    fx-daily/                 マニフェスト、persona、glossary
alchemy.run.ts                スタック定義（stage: dev / prod。stub を配線している間は dev 以外への配備を止める）
```

**依存の向き**: `apps → genres → plugins → core/domain`、`apps → core/adapters → core/domain`。
`core/domain` はワークスペースの他のパッケージ（adapters・apps・genres・plugins）にも、Cloudflare 固有の実装（`@alchemy.run/cloudflare`）にも依存しない（依存してよいのは `effect`・`alchemy`・`@alchemy.run/domain`）。パッケージの依存宣言と oxlint の import 制限（`.oxlintrc.json` の `no-restricted-imports`。サブパスや相対パスの import も対象）で機械的に強制する。genres は adapters・apps・`@alchemy.run/cloudflare` に、adapters と plugins は apps・genres に依存しない。

## 8. エラー処理

- ポートごとに型付きエラーを宣言し、**一時的失敗**（レート制限、5xx、タイムアウト）と **恒久的失敗**（認証、スキーマ違反、残高・クレジット不足）を区別する。リトライは一時的失敗のみ、Activity 単位で上限を設ける。
- 外部サービスの課金・クレジット切れが別種のエラー（例: TypeError）として表面化する既知の事例があるため、アダプタでエラーを分類し恒久的失敗として扱う。
- **劣化して続行**: 一部ソースの失敗、ビジュアル解決失敗（フォールバック）、ScriptLint 警告。いずれも記録する。
- それ以外の失敗は Episode を `Failed(stage, reason)` にし、Notifier で通知する。成果物が残るため、`RetryEpisode` で該当ステージから再開できる（§6.4）。

## 9. ローカル開発

- `apps/renderer` で Remotion Studio を起動し、`fixtures/` の成果物一式（`script.json`、`narration.json`、発話音声、`visuals.json`）を読み込む。
- 実 run の成果物を R2 から `fixtures/` に取得するコマンドを用意する。
- タイムライン構築は純粋関数のため、Studio の表示と本番レンダリングは一致する。
- ビジュアル種別ごとに単体コンポジションを用意し、部品単独で調整できるようにする。
- 市場データ・TTS はキャッシュ経由で、ネットワークなしで再描画できる。

## 10. テスト

| 層 | 対象 | 方法 |
|---|---|---|
| Story | Saga 全体：ゲート ON/OFF、差し戻し→再生成、レビュータイムアウト、全ソース失敗、ビジュアルのフォールバック、Publish の冪等性 | 全ポートを Story で応答し、メモリ上で実行 |
| 純粋ロジック | スコアリング、紐づけ、重複除去、ScriptLint、タイムライン構築 | 単体テスト + プロパティベーステスト（例：cue は必ず所属発話の区間内に出現する） |
| プラグイン契約 | RSS・FX Wave HTML のパース、dukascopy の正規化 | 記録したフィクスチャ |
| ビジュアル | 種別ごとのコンポジション | Remotion Studio で目視、必要に応じ静止フレームのスナップショット |
| 実環境 | dev stage で1日分の run | 手動 E2E（spike 確認を兼ねる） |

## 11. 事前検証（spike）

実装計画の最初に行う。結果により該当箇所の設計を更新する。

1. **Containers 上の Remotion レンダリング**: 15分・1080p の所要時間と安定性。1ジョブの最大実行時間はドキュメントに記載がないため実測する。不可なら Renderer を Cloudflare 外の実装に差し替える。
2. **`dukascopy-node` の workerd 動作**: 動作すれば `/resolve` を `apps/pipeline` に移す。
   - **結果（2026-12-29）**: dukascopy の datafeed は普通の取得に 429 を返す。値動きのデータの提供元は未定（サブプロジェクト2の spec §1.1）。
3. **investingLive RSS の取得条件**: ルートの `/feed` は 403。カテゴリ別フィード（`/feed/news/` 等）と UA の条件を確認する。
   - **結果（2026-12-29）**: 取得できた。詳細はサブプロジェクト2の spec §1.2。
4. **alchemy v2 beta の組み合わせ**: Domain（集約 + Saga + DurableDeferred）、R2、Cron、Access を1スタックで動かせること（サブプロジェクト1で実施。ジョブのコールバックは手動で送って確かめる）。Containers の起動とコールバックはサブプロジェクト4で確かめる。
   - **結果（2026-12-29）**: dev で、手動開始 → レビュー待ち → 承認 → ジョブのコールバック → 公開まで通った（手順と結果は `docs/runbooks/dev-e2e.md`）。Access は、パス単位（`/api`）でも Worker 単位でも workers.dev で効き、パス単位の bypass が Worker 単位の保護より優先されることを確かめた。R2 の成果物の目視と、cron による自動開始は未確認。
5. **YouTube Data API の制約**: 未監査プロジェクトからのアップロードの公開範囲制限と監査手続き、API でのコメント固定の可否、カスタムサムネイルの要件（チャンネルの確認状態）を公式ドキュメントで確認する。

### 11.1 未決事項（ユーザー確認）

- 3ソース（investingLive、ZeroHedge、FX Wave）の利用規約上、要約・解説動画への利用が許容されるか。robots.txt は確認済み（FX Wave の一覧ページは許可範囲）だが、規約本文は未確認。

## 12. サブプロジェクト分割

本 spec は全体アーキテクチャ・各境界の契約と、サブプロジェクト1（コア骨格、§6）の詳細を確定する。
サブプロジェクト1は本 spec から直接実装計画を作る。2以降は、それぞれ spec → 計画 → 実装を回す。

1. **コア骨格**（本 spec §6）: monorepo、`core/domain`（Episode、Saga、ポート、スキーマ）、成果物ストア、レビューゲート、ジャンルパック読み込み、spike 4
2. **コンテンツ**: Collect → Select → Script（`source-*`、`signal-fx-price-move`、ScriptLint、Writer アダプタ）、レビュー UI、spike 3
3. **音声**: Narrator アダプタ、キャッシュ、タイミング確定
4. **映像**: ResolveVisuals、`visual-*`、タイムライン構築、`apps/renderer`、ショート、spike 1・2、spike 4 の Containers 部分
5. **配信**: Package（メタデータ、サムネイル）、Publisher、Notifier（Slack）、spike 5。PublishGate の仕組み自体はサブプロジェクト1で作る
