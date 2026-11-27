# LINE Function Calling Bot · TypeScript

LINE上の質問を受け取り、Geminiが計算・日時・天気などから必要なツールを選び、実行結果をもとに回答するBotです。個人開発したLINE Botの **Function Callingループ・ツール実装・LINE署名検証** を切り出した公開版で、キーワードで処理を振り分けるサンプルではありません。

## 実際に動かす

Node.js 22.18以上。まずキー不要・外部通信なしの固定レスポンスで一連の動きを確認できます。

```sh
npm ci
npm run demo
npm test
npm run typecheck
```

入力例: 「12,800円を3人で割った金額と、ロンドンの現在時刻を教えて。さらに、1人分の10%も計算して。」

```text
1回目のモデル応答  calculate + get_datetime
2回目のモデル応答  calculate（前のツール結果を使う）
3回目のモデル応答  自然文の回答
再配信              同じWebhookイベントは再処理しない
```

実際のGeminiで試す場合は、ローカルの `.env` または環境変数に自分の `GEMINI_API_KEY` を設定してください。キーはコミットしないでください。

```sh
npm run demo -- --live "12,800円を3人で割って。1人分の10%も計算して。"
```

ここで実際にGemini APIへ入力とツール結果を送信します。天気を尋ねるとOpen-Meteoにも問い合わせ、`SERPAPI_API_KEY` を任意で設定した場合はWeb検索も利用できます。個人情報を入力せず、料金・利用条件は各サービスで確認してください。どちらのモードでもLINEには実送信しません。メモはデモ中のメモリにのみ保存され、終了時に消えます。

## コードの見どころ

| 実装 | ポイント |
| --- | --- |
| [`src/agent.ts`](src/agent.ts) | Geminiのネイティブ `functionCall` を実行。1応答内の複数呼び出しと、結果を受けて別のツールを呼ぶ連続呼び出しの両方に対応。返されたmodelパートを `thoughtSignature` ごと保持し、対応するIDの `functionResponse` を返します。 |
| [`src/tools.ts`](src/tools.ts) | Zodのスキーマからツール定義を作り、実行直前にも引数を検証。計算・日時・天気・検索・メモの7ツール。予期しないツール名や引数は拒否します。 |
| [`src/line.ts`](src/line.ts) / [`src/bot.ts`](src/bot.ts) | 生のWebhook本文で署名を検証し、イベントIDで再配信を抑止。LINE形式の返信アダプターと、ネットワークを使わずに試せるハンドラーを分離。 |
| [`test/agent.test.ts`](test/agent.test.ts) | 実際のRESTリクエスト形式を固定レスポンスで検証。複数・連続呼び出し、署名の保持、引数検証、再試行上限をカバー。 |

### なぜその実装か

- **モデルが提案し、アプリが実行する。** 保存や削除は元のLINEメッセージが明示コマンドと一致する場合だけ。成功時はモデルにもう一度尋ねず、実行結果から確定の返信を返します。
- **外部障害を区別する。** 一部の一時エラーに限ってGeminiを1回再試行し、429や同じLINE返信トークンの曖昧な送信失敗は自動再試行しません。ツールラウンド・総呼び出し数・処理時間に上限があります。
- **元の本番環境に接続しない。** 本番のBot識別子・URL・OAuthクライアント設定・稼働データ・秘匿値・元のGit履歴は含めていません。個人アカウント連携とCloudflare側の本番キューは公開範囲外です。デモの再配信抑止は単一プロセス内のみで、再起動や水平分割後の重複排除は保証しません。

[Gemini Function Calling](https://ai.google.dev/gemini-api/docs/function-calling) · [LINEのWebhook署名検証](https://developers.line.biz/ja/docs/messaging-api/verify-webhook-signature/)
