# dev への配備と E2E（サブプロジェクト1・spike 4）

手動開始 → レビュー → 承認 → ジョブのコールバック → 公開までを、Cloudflare 上の dev stage で通す手順。
Newsroom（collect・select・台本）は本物（サブプロジェクト2）で、Studio と Channel は stub のまま。`<host>` は配備の出力の `url` のホスト名
（`<worker>.<account-subdomain>.workers.dev`）に読み替える。

## 前提（アカウントごとに1回）

1. alchemy のプロファイルに Cloudflare を登録する。対話形式なので、Claude Code の `!` ではなく
   普通のターミナルで実行する（`!` からだとプロンプトを出せず `failed to configure credentials` で落ちる）。

   ```
   pnpm exec alchemy profile edit --profile default --add Cloudflare
   ```

2. Cloudflare のダッシュボードで Zero Trust を有効にする（チーム名と Free プランを選ぶ）。
   チームドメインはアカウントに1つで、後から変えられないので手作業で行い、スタックでは管理しない。
   有効にしていないと、配備の plan が `access.api.error.not_enabled` で止まる。

3. `cloudflared` を入れておく（運用 API を CLI から呼ぶため）。

## 配備

配備時に渡す値は3つ（と任意の `AUTO_PUBLISH`）。いずれもファイルに書かず、シェルの環境変数で渡す。

| 変数 | 中身 |
|---|---|
| `JOB_TOKEN_SECRET` | ジョブのコールバック用トークンの HMAC 鍵（32 バイト以上）。`openssl rand -hex 32` で作る |
| `ACCESS_ALLOWED_EMAIL` | 運用 API を使ってよい人のメールアドレス。Access のポリシーに使い、Worker も同じ値と照合する |
| `ANTHROPIC_API_KEY` | Claude API のキー（Claude Console で作る）。Worker の secret として束縛される。収集・選定・台本で使う。未設定だと deploy の plan が ConfigError で止まる |
| `AUTO_PUBLISH`（任意） | `true` で完全自動（レビューと公開承認のゲートを外して起動する）。未設定か `false` なら既定どおり。それ以外の値は plan が ConfigError で止まる。**Channel が本物になった後に on にすると、台本が人の確認なしに YouTube へ出る** |

```
JOB_TOKEN_SECRET=... ACCESS_ALLOWED_EMAIL=... ANTHROPIC_API_KEY=... pnpm run deploy --stage dev        # plan を見る
JOB_TOKEN_SECRET=... ACCESS_ALLOWED_EMAIL=... ANTHROPIC_API_KEY=... pnpm run deploy --stage dev --yes  # 配備する
```

- E2E の途中で配備し直すときは、`JOB_TOKEN_SECRET` を同じ値のままにする。変えると、stub がログに出したトークンが無効になる。
- 初回の配備は、alchemy の状態ストアを作った直後に `State store request failed (DecodeError, HTTP 404)` で止まることがある。反映待ちなので、少し待ってやり直せば通る。
- 配備した dev では、weekday の cron が毎日 Claude の Opus（effort high、FX Wave の PDF 付き）を呼ぶ。費用が出るので、使わない期間は止める。
  止めるには、`apps/pipeline/src/PipelineWorker.ts` の `yield* registerCron({ autoPublish })`（中身は `apps/pipeline/src/start/cron.ts` の `Cloudflare.Workers.cron(...)`）を外して配備し直すか、`pnpm exec alchemy destroy --stage dev` で stage ごと消す。
  Anthropic の Console で、キーに使用量の上限を付けておくとよい。
- 台本の1回の write（Activity `script#n`）は、構成1回 + 本文を最大 `maxLintRetries + 1` 回（fx-daily は3回）、いずれも Opus を呼ぶ。
  各呼び出しは構造化出力の検証に失敗すると送り直す（既定で計2回まで試す）。さらに一時的な失敗なら Saga の `retryTransient` が write 全体を
  あと2回までやり直す。最悪では (1 + 3) × 2 × 3 = 24 回の Opus 呼び出しになり、費用と時間がかさむ。差し戻すたびに同じだけかかる。
  E2E では1回の write にかかった時間と費用（Console の使用量）を測り、DO のアラームで進む Saga の Activity の中で収まるか確かめて、
  下の結果の表に書く。
- Access の設定を変えた直後の数十秒は、古い設定と新しい設定が混ざった応答が返る。確認は少し待ってから行う。

## Access の構成

`alchemy.run.ts` が2つの Access アプリケーションを作る。

- **PipelineAccess**: Worker 全体（workers.dev とバージョンのプレビュー URL）を守る。許可は `ACCESS_ALLOWED_EMAIL` だけ。
- **JobCallbackBypass**: `<host>/jobs/callback` だけ Access を通さない（ジョブ単位の署名トークンで守る）。パス単位のアプリケーションは Worker 単位のものより先に評価される。

Worker は、Access が通したリクエストに付く `ctx.access` から操作者のメールアドレスを得て、`ACCESS_ALLOWED_EMAIL` と照合する。`ctx.access` が無い、メールアドレスが無い（サービストークン）、または一致しなければ 401 を返す。同じアカウントの別の Access アプリケーションがこの Worker を通しても、許可した人以外は運用 API を使えない。

### 確認した応答

| リクエスト（未ログイン） | 応答 |
|---|---|
| `GET /`、`GET /api/*`、`POST /api/*`（`/API/x`、`//api/x` も） | 302（`https://<team>.cloudflareaccess.com` のログインへ） |
| `GET /jobs/callback` | 405（Worker に届く） |
| `POST /jobs/callback`（本文が空） | 400（Worker に届く） |

## ローカル（`alchemy dev`）

Access アプリケーションは配備のときだけ作る。ローカルの Worker にはクラウド側の ID も公開 URL も無いため。
ローカルでは Worker の `dev.access` が `dev@localhost` のログインを模すので、運用 API を普通の curl で呼べる。
Worker は許可したメールアドレスと照合するので、`ACCESS_ALLOWED_EMAIL` を `dev@localhost` にする。
stage は既定（`dev_$USER`）のまま動かす。配備済みの stage（`--stage dev`）で動かすと、その stage の Access と Worker が
ローカル用に置き換えられる。

ダミーの値でも起動はするが、Episode を開始すると選定で失敗する。

```
JOB_TOKEN_SECRET=... ACCESS_ALLOWED_EMAIL=dev@localhost ANTHROPIC_API_KEY=... pnpm exec alchemy dev
curl -X POST http://localhost:<port>/api/episodes/start -H 'content-type: application/json' -d '{"packId":"fx-daily"}'
```

## ソースの確認（smoke テスト）

配備の前に、実際のソースを読めるかを確かめる。鍵は要らない（Claude は呼ばない）。件数だけを出し、記事の本文は出さない。

```
VF_SMOKE=1 pnpm --filter @vf/pipeline exec vitest run test/smoke/sources.test.ts
```

fx-daily の3ソース（investingLive、ZeroHedge、FX Wave）を、`FetchHttp` と本物の `sourcePlugins` で読み、ソースごとの件数を出す。
どれかが失敗すれば落ちる。`VF_SMOKE` が無いときはスキップされるので、`pnpm check` には影響しない。
2026-12-29 の結果は investingLive 50 件、ZeroHedge 25 件、FX Wave 3 件。

FX Wave は、現状 USD・GBP・AUD の PDF しか一覧に無い。EUR・JPY など、ほかの通貨の資料は台本の文脈に入らない。

## E2E

運用 API は、普通のターミナルで一度ログインしてから `cloudflared access curl` で呼ぶ。

```
cloudflared access login https://<host>
```

1. **手動で開始する。**

   ```
   cloudflared access curl https://<host>/api/episodes/start -X POST \
     -H 'content-type: application/json' -d '{"packId":"fx-daily"}'
   # => {"runId":"fx-daily:<取引日>"}
   ```

2. **レビュー待ちになるのを確かめる。** runId の `:` は `%3A` にする。

   ```
   cloudflared access curl https://<host>/api/EpisodeStatus/fx-daily%3A<取引日>
   # => "status":"awaiting-review","revision":1,"completedStages":["collect","select"]
   ```

   `candidate` に `script.r1`・`script.short-r1`・`script.lint-r1` がある。

   **台本を確かめる。** 運用 API で成果物を読む（R2 に置いた JSON がそのまま返る）。名前は
   `<段階>.<名前>` で、`runs/<runId>/<段階>/<名前>.json` のキーを指す。runId の `:` は `%3A` にする。

   ```
   cloudflared access curl "https://<host>/api/runs/fx-daily%3A<取引日>/artifacts/script.r1"
   cloudflared access curl "https://<host>/api/runs/fx-daily%3A<取引日>/artifacts/script.lint-r1"
   cloudflared access curl "https://<host>/api/runs/fx-daily%3A<取引日>/artifacts/collect.items"
   ```

   `collect.items` の `statuses` で、ソースごとの取得状況を確かめる。無い成果物は 404（`ArtifactNotFound`）、
   形の違う runId や名前は 400。

3. **台本を承認する。** Domain の Api は本文を `input` で包む。

   ```
   cloudflared access curl https://<host>/api/ApproveScript -X POST \
     -H 'content-type: application/json' \
     -d '{"input":{"runId":"fx-daily:<取引日>","revision":1,"by":"op"}}'
   ```

   状態は `in-progress` になり、`completedStages` に script・voice・resolveVisuals が加わる（描画ジョブの完了待ち）。

4. **ログからコールバック用のトークンを取り出す。** stub の描画は、トークンを
   `[stub render] callback token: ...` としてログに出す（dev 専用。サブプロジェクト4で消す）。
   トークンは結果を記録できる資格情報なので、画面に出さずにファイルへ移す。

   ```
   JOB_TOKEN_SECRET=... ACCESS_ALLOWED_EMAIL=... \
     pnpm exec alchemy logs --stage dev --no-input --since 30m -r PipelineWorker > logs.txt
   ```

5. **コールバックを送る。** Access を通らない経路なので、普通の curl で送る。

   ```
   curl -X POST https://<host>/jobs/callback -H 'content-type: application/json' \
     -d '{"token":"<トークン>","result":{"_tag":"Succeeded","artifacts":{"render.long":"runs/fx-daily:<取引日>/render/long.mp4"}}}'
   # => ok
   ```

6. **公開済みになるのを確かめる。**

   ```
   # => "status":"published","completedStages":[...,"render","package","publish"],"videoIds":["stub-fx-daily:<取引日>"]
   ```

7. **R2 に成果物ができているのを確かめる。** ダッシュボードの R2 で、Artifacts のバケットの
   `runs/fx-daily:<取引日>/` に、collect・select・script・voice・visuals・package・publish の JSON があること。

8. **cron による自動開始を確かめる。** NY のセッション終了（17:00 America/New_York）の30分後以降、
   次の cron（30分おき）で `fx-daily:<その取引日>` が作られ、レビュー待ちになること。

## 結果（2026-12-29、dev）

| 手順 | 結果 |
|---|---|
| 1. 手動開始 | 200。`fx-daily:2026-12-25`（直近の終了済みセッション。休場日は考慮しないので 12/25 も対象） |
| 2. レビュー待ち | `awaiting-review`、revision 1、collect・select 完了 |
| 3. 承認 | 200。voice・resolveVisuals まで進み、描画の完了待ち |
| 4. トークン | ログから1件取り出せた |
| 5. コールバック | 偽のトークンは 401。本物は `ok`。同じ本文をもう一度送っても `ok` で、状態は変わらない（冪等） |
| 6. 公開 | `published`、全ステージ完了、videoIds は stub の値 |
| 7. R2 | 未確認（ダッシュボードで確認する） |
| 8. cron | 未確認（次のセッション終了後に確認する） |

## 結果（サブプロジェクト2、dev）

2026-12-29 に `fx-daily:2026-12-24` で実施（直近の `fx-daily:2026-12-28` は、配備し直す前の stub の Worker で cron が開始し、レビュー期限で却下済みだった）。

| 手順 | 結果 |
|---|---|
| smoke テスト | investingLive 50、ZeroHedge 25、FX Wave 3 |
| plan | PipelineWorker の更新1件。`ANTHROPIC_API_KEY` が secret として追加され、`AUTO_PUBLISH` は無し |
| 1〜2. 開始・台本 | 04:59:46 UTC に開始、05:01:50 にレビュー待ち（collect・select は 45 秒以内）。期間内の記事 14 件、トピック 3 件（JPY / JPY・USD / EUR）、本編 3,291 字 |
| 台本の確認 | 成果物 API で `script.r1`・`script.lint-r1`・`collect.items` などを読んだ。lint は1回目で違反 0。全ブロックに scene、cue は 6 個、時刻とペアは期間内 |
| write の所要時間・費用 | 1回の write は約2分。DO の Activity に十分収まる。費用は Console の使用量で確認する |
| 差し戻し | 05:24:40 に「topic-2 の深掘りを短く、個別銘柄を外す」で差し戻し、05:26:16 に r2。変わったのは topic-2 の deepDive だけ（9 発話 → 5 発話）で、他のブロックは r1 と同じ。lint は違反 0 |
| 承認〜公開 | r2 を承認し、stub の描画のコールバックを送って `published`（全ステージ完了） |
| cron | `fx-daily:2026-12-28` が cron で自動開始されたことを確認（サブプロジェクト1の未確認項目） |
