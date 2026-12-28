# サブプロジェクト2: コンテンツ（Collect → Select → Script）

- 日付: 2026-12-29
- ステータス: 実装済み（dev の E2E は Task 15）
- 全体設計: `docs/superpowers/specs/2026-12-28-video-factory-design.md`（以下「全体 spec」）。本書は全体 spec の §4・§5.1〜5.3 を具体化し、ずれる点を明記する。

## 1. 範囲

本物の `Newsroom`（collect / select / write）を作り、`apps/pipeline` の `StubNewsroom` と置き換える。
`Studio` と `Channel` は stub のまま残すので、dev 以外の stage への配備は止めたままにする。

| 含む | 含まない（理由） |
|---|---|
| `source-rss`、`source-html-pdf-index`（FX Wave） | レビュー UI（運用 API で足りる。ユーザー判断 2026-12-29） |
| Select（LLM の候補生成 + 決定的なスコアリング・選定） | 値動きのシグナル（§1.1） |
| Script（本編・ショート、2段階生成）+ ScriptLint | 休場日カレンダー（全体 spec §4.1 からの持ち越しを、さらに先送り） |
| Writer アダプタ（Claude API）、構造化出力の共通ヘルパー | ビジュアルの resolve・component（サブプロジェクト4。ここではスキーマだけ） |
| spike 3（investingLive RSS の取得条件） | |

### 1.1 値動きのシグナルを外す理由

2026-12-29 の確認で、dukascopy の datafeed は普通の HTTP 取得に 429 を返し、`dukascopy-node` 1.52.0 は依存に
`playwright-core` を加えていた（ブラウザ経由のアクセスを前提にしたと見られる）。制限を回避する取得はしない。
値動きのデータの提供元は、料金と利用条件を調べてから決める（遅くともチャートを作るサブプロジェクト4まで）。

本サブプロジェクトではシグナルのポートを置かない。`GenrePack` に `signals`（ソースの設定の配列）の欄だけを置き、fx-daily では空にする
（シグナルを取る plugin の形は、提供元を決めるときに決める）。
スコアリングは `signalWeight` を持つが、シグナルが無ければ寄与は0になる。ScriptLint の「数値がシグナル値と大きく
乖離しない」検査も、シグナルが無い間は行わない。

### 1.2 spike 3 の結果（2026-12-29）

UA を付けた取得で、`https://investinglive.com/feed/`、`/feed/news/`、`/feed/centralbank/`、
`https://www.zerohedge.com/fullrss2.xml` はいずれも 200・25件。`content:encoded` は無く、本文は `description`
（要約）だけ。ZeroHedge の25件は約11時間分で、24時間の対象期間を覆えない（取れた範囲で続行する）。
`?paged=2` は1ページ目と同じ内容を返す（過去へ遡れない）。FX Wave の一覧ページ
（`https://www.matsui.co.jp/fx/market/fx_wave/`）は 200 で、通貨ごとの PDF（`/assets/fx/v2/pdf/usd_1.pdf` など）へのリンクを持つ。

実装後の smoke（同日）は investingLive 50 件、ZeroHedge 25 件、FX Wave 3 件。FX Wave の一覧には USD・GBP・AUD の PDF しか無く、
EUR・JPY などは取れない。fx-daily の台本の文脈は、当面この3通貨に限られる（一覧に増えれば自動で拾う）。

## 2. パッケージ

全体 spec §7 の構成と依存の向きに従う。

| パッケージ | 中身 | 依存 |
|---|---|---|
| `packages/plugins/source-rss` | RSS 2.0 の取得・パース・正規化 | `core/domain`、`effect` |
| `packages/plugins/source-html-pdf-index` | 一覧ページから PDF の参照を取る | `core/domain`、`effect` |
| `packages/core/domain` | `NewsItem`・`Topic`・台本などのスキーマ、純粋ロジック（重複除去、スコアリング、選定、ScriptLint、台本スキーマの生成）、部品ポート（`HttpFetch`、`SourcePlugin` とその一覧の `SourcePlugins`、`Writer`）、`PackRegistry` | （変更なし） |
| `packages/core/adapters` | `FetchHttp`（HttpFetch の実装）、`ClaudeWriter`（Writer の実装）、`ContentNewsroom`（Newsroom の実装。部品ポートを組み合わせる） | `@anthropic-ai/sdk` を追加 |
| `packages/genres/fx-daily` | `sources`、`visuals`、`scoring`、`persona`（`glossary` を含む）、`script` を追加 | `core/domain` だけ（ソースは `kind` の文字列で指し、plugin の実装は `apps/pipeline` が `SourcePlugins` として与える） |
| `apps/pipeline` | `ContentNewsroom` と部品の Layer を配線し、`StubNewsroom` を外す | |

`GenrePack` には、全体 spec §4.1 のうち `sources`、`signals`、`visuals`、`fallbackVisual`、`scoring`、`persona` と、台本の規則 `script` を足す。
ソースはデータ（`{ kind, name, role, options }`）で、マニフェストはデータとして検証できる形にする。`kind` に合う `SourcePlugin` を `SourcePlugins` から引いて実行する。

## 3. 型（`core/domain`）

```ts
NewsItem   { id, source, url, publishedAt, title, summary, language: "en" | "ja" }
SourceStatus { source, ok: boolean, count, error?: string }
ContextRef { source, subject, label, url }       // FX Wave の PDF（通貨ごと。subject は通貨）
Topic      { id, title, subjects: string[], itemIds: string[], timeRange: { from, to },
             angle, score: { news, signal, recency, total } }
```

- `NewsItem.id` は、正規化した URL（スキーム・ホストを小文字に、末尾のスラッシュ・クエリの追跡パラメータ・フラグメントを除く）の SHA-256 の先頭16桁（hex）。
- 台本（`Script`）は全体 spec §4.4 のとおり。`Visual` と `Cue` の判別共用体は、パックの `visuals` から作る。
  サブプロジェクト2で置くビジュアル種別のスキーマは次の4つ（resolve・component はサブプロジェクト4）。

| 種別 | 形 |
|---|---|
| `price-chart`（scene） | `{ kind, pair, tf: "M5" \| "M15" \| "H1", range: { from, to } }` |
| `headline-card`（scene） | `{ kind, itemId, headline }` |
| `key-number`（scene） | `{ kind, label, value, unit? }` |
| `event-marker`（cue） | `{ kind, at, label, itemId? }` |

## 4. ステージ

### 4.1 Collect（LLM なし）

1. パックの `role: "news"` のソースを並行で取得し、対象期間（`window`、`from <= t < to` の半開区間）内の記事を `NewsItem` にする。
2. 重複を除く: 同じ id、または見出しの類似度（正規化したトークンの Jaccard 係数）が閾値以上のものは、先に公開された1件を残す。
3. `role: "context"` のソースは最新号の参照（`ContextRef`）を記録する。本文は取らない（Script で PDF を取得して渡す）。
4. ソースごとの取得状況を `SourceStatus` に記録する。失敗・0件のソースがあっても続ける。
   news ソースが1つも成功しないか、対象期間内の記事が（重複除去の後で）0件なら `StageFailure` にする（Select の候補が無いため）。
   news ソースがすべて一時的な失敗（5xx・タイムアウト・429 など）なら `transient: true` にして Saga のリトライに任せる。
   それ以外（恒久的な失敗が1つでもある、plugin が無い、成功したが期間内の記事が無い）は、やり直しても変わらないので `transient: false`。
   context ソースの失敗は status に記録するだけで、ステージは失敗させない。
5. 成果物: `collect.items`（`items` と `statuses`）、`collect.context`。

HTTP の取得には `User-Agent: video-factory/<version>` を付ける（個人を特定できる情報は入れない）。5xx・タイムアウト・429 はソース内で
有限回リトライし、それでも失敗したらそのソースの失敗として記録する。

### 4.2 Select

1. **候補生成（`claude-haiku-5-5`）**: 記事の一覧（id・ソース・時刻・見出し・要約）を渡し、「出来事」単位の候補を返させる。
   各候補は `{ title, subjects（関連通貨。パックの対象リストの中から）, itemIds, newsImportance（0〜1）, angle }`。
   返った itemIds が入力に無い、subjects が対象外、などはスキーマと後段の検査で落とす。
2. **スコアリング（決定的）**: `total = newsWeight × newsImportance + signalWeight × signal + recencyWeight × recency`。
   `recency` は候補の最新記事の時刻を対象期間の中で 0〜1 に写した値。`signal` は当面0。
3. **選定（決定的）**: `total` の降順に、同じ subject を共有する候補が `scoring.maxPerSubject` を超えないように `topicCount` 件選ぶ。
   それで `topicCount` に満たなければ、外した候補から `total` の降順に補う（多様性は好みであって、選べない理由にしない。
   fx-daily は `topicCount` 3、`maxPerSubject` 2 なので、USD の話題ばかりの日でも3件選べる）。選んだトピックは `total` の降順に並べる。
   候補そのものが `topicCount` に満たなければ `StageFailure { transient: false }`。
4. 成果物: `select.topics`（選んだ `Topic[]` と、選ばなかった候補とそのスコア）。

### 4.3 Script

1. **構成（`claude-opus-5-6`）**: トピックごとの要点と、各ブロック（挨拶・概観・各トピックの前提/詳細/深掘り・クロージング）の scene を決める。
2. **本文（`claude-opus-5-6`）**: 構成に沿って発話（1発話 ≒ 1文）と cue を書く。ショート台本（hook → 1トピック → CTA）も同じ呼び出しの流れで作る。
3. 入力: persona（name、tone、phasePrompts）、glossary、トピックと参照記事、関連する FX Wave の PDF（トピックの subjects に
   含まれる通貨のもの、最大3件。base64 の `document` ブロックで渡す）、差し戻しのコメント（`feedback`）。
   差し戻しの書き直し（`feedback` があり revision が2以上）では、前の revision の台本（`script.r{n-1}` と `script.short-r{n-1}`）も
   「前回の台本」として本文に添える。Saga は承認前の台本を `inputs` に入れないので、同じ run の成果物のキー（名前から決まる）から読む。
   読めなければ警告を残して、前の台本なしで書く。
4. **ScriptLint（決定的）**。違反があれば、違反の一覧と違反した台本を「前回の台本」として添えて本文を再生成する
   （パックの `script.maxLintRetries` 回まで。fx-daily は2）。上限に達したら違反を警告として `script.lint-r{n}` に残し、レビューへ回す。
   - 構成: セクションの並びと数、各ブロックの `phase` がブロックの名前と同じ、各トピックが3ブロック（premise → detail → deepDive）、ショートの構成
   - 1発話の文字数が `script.maxUtteranceChars`（fx-daily は80）以下、発話の id が台本内で一意
   - cue の `at` と price-chart の `range.from` が対象期間内（`from <= t < to`。収集と同じ半開区間）、`range.to` は対象期間の終了ちょうどまで許し、
     `range.from < range.to`。`itemId` が参照記事に含まれる
   - scene の `pair` がトピックの subjects に含まれる
   - ソースの見出し・要約と、`script.minVerbatimChars`（fx-daily は20）文字以上の逐語一致が無い
5. 成果物: `script.r{n}`（本編）、`script.short-r{n}`（ショート）、`script.lint-r{n}`（lint 結果）。`n` は revision で、
   差し戻しの前後を比べられるよう上書きしない（R2 キーは `runs/{runId}/script/r{n}.json` など）。Episode の `candidate` にはその revision の3つを載せる。

## 5. Writer（Claude API）

- SDK は `@anthropic-ai/sdk`（Workers の fetch で動く）。資格情報は Worker の secret `ANTHROPIC_API_KEY`（配備時に環境変数で渡す。リポジトリに置かない）。
- モデル: 本文 `claude-opus-5-6`、候補生成 `claude-haiku-5-5`（全体 spec §2 の「本文は上位、分類は軽量」）。
  Opus 5.6 は30日のデータ保持が必要（ゼロデータ保持の組織では使えない）。
- 呼び出しは1つの共通ヘルパー `generateStructured(schema, request)` に集める。
  - 構造化出力（`output_config.format` に Effect Schema から作った JSON Schema）を使い、受け取った値をさらに Effect Schema で検証する。
  - `stop_reason` を必ず見る。`end_turn` 以外（`max_tokens`、`refusal`、`schema_enforcement_failed`）は型付きのエラーにする。
    `schema_enforcement_failed` と検証の失敗は、有限回だけ送り直す。値が無いのに成功扱いにしない（旧版の `finishReason` 未確認の事故）。
  - 返った JSON が文字列として包まれている（`$schema` を含む文字列など）場合も検証で失敗にする（旧版の `$schema` ラップ事故）。
  - 拒否時の代替は server-side fallback（`betas: ["server-side-fallback-2026-07-01"]`、`fallbacks: "default"`）。
  - 思考は adaptive、`effort` は本文 `high`、候補生成 `low` から始める。長い出力はストリーミングで受け、最終メッセージを組み立てる。
  - persona・glossary・形式の説明は system の先頭に固定し、prompt caching が効く並びにする。
- エラーの分類: 429・5xx・接続エラー・タイムアウトは一時的（`StageFailure { transient: true }`）。認証・権限・クレジット不足・
  リクエストの誤り（400）・拒否は恒久的。SDK の型付きの例外クラスで分け、メッセージの文字列では分けない。

## 6. テスト

| 対象 | 方法 |
|---|---|
| RSS・FX Wave のパース | 実際のフィード・一覧ページの構造をまねた架空のフィクスチャ（RSS は `source-rss/test/fixtures/`、FX Wave の一覧はテスト内の HTML 文字列。リポジトリは公開なので第三者の記事本文を置かない） |
| 重複除去・スコアリング・選定・ScriptLint・台本スキーマ生成 | 単体テスト。ScriptLint は違反ごとのケースを持つ |
| Writer の共通ヘルパー | SDK を差し替えた偽のクライアントで、各 `stop_reason`・検証失敗・文字列包み・例外の分類を確かめる |
| ContentNewsroom | 部品ポートを Layer で差し替え、成果物の書き出しと全ソース失敗（一時的・恒久的）・候補不足・前回の台本の受け渡しを確かめる |
| Saga | 既存の Story はそのまま通る（Newsroom の契約は変えない） |
| 実環境 | dev で1回: 本物の記事と Claude で台本ができ、`awaiting-review` になるまで（`ANTHROPIC_API_KEY` が要る） |

テストでは本物の API とネットワークを呼ばない。

## 7. 全体 spec との差分

- 値動きのシグナルを外す（§1.1）。全体 spec §5.1 の `signal-fx-price-move` と §5.3 の数値の検査は保留。
- レビュー UI を作らない（全体 spec §5.4）。
- 台本の成果物名に revision を含める（§4.3 の 5）。
- 休場日カレンダーは扱わない。
- 選定の多様性（`maxPerSubject`）は上限ではなく好みとして扱い、足りなければ外した候補から補う（§4.2 の 3）。
