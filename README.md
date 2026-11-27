# LINE AI Bot Portfolio | TypeScript

**LINEで「10時の空き会議室は？」と聞くと、ツールを呼び、結果から答える。** LINE Botの個人開発で扱ったWebhook・ツール連携・エラー処理を、架空の会議室データで再現したポートフォリオです。既存Botの設定・データ・Git履歴は含めていません。

An offline LINE webhook and AI tool-calling demo. It uses a deterministic stand-in for the model and fake meeting-room data. It never calls LINE, Gemini, or a real calendar.

## 30秒で試す

Node.js 22.18以上。依存パッケージ、APIキー、LINEアカウントは不要です。

```sh
npm run demo
npm test
```

```text
LINE入力（架空）: 10時の空き会議室は？
LINE返信（送信なし）: 空いている会議室: デモ会議室 A、デモ会議室 B
初回: HTTP 200
同じイベントの再配信: HTTP 200（追加返信なし）
```

空きなしも試せます: `npm run demo -- "15時の空き会議室は？"`。

## どこを見ればいいか

| ファイル | 実装 |
| --- | --- |
| [`src/bot.ts`](src/bot.ts) | 受信ボディのHMAC検証、イベントの絞り込み、重複抑止、ツール名・引数の検証 |
| [`src/demo.ts`](src/demo.ts) | 架空のツールデータとモデル・返信アダプター、同じイベントの再配信 |
| [`test/bot.test.ts`](test/bot.test.ts) | 正常系、署名不一致、同時再配信、不正な引数、依存サービス・返信アダプターの障害など |

```mermaid
flowchart LR
    E["LINEの受信イベント（ローカルで模擬）"] --> V["署名とイベントを検証"]
    V --> D["イベントIDで再配信を抑止"]
    D --> M["モデルアダプターがツールを選択"]
    M --> T["許可リストと引数を検証"]
    T --> F["架空の空き会議室を照会"]
    F --> R["結果から返信文を作成"]
    R --> O["返信をコンソールに表示"]
```

### 設計上の判断

- **モデルには実行権限を渡さない。** モデル相当の出力は未検証データとして扱い、ツール名と引数をサーバー側で検証します。
- **イベントの再配信と、返信の再送は別問題。** イベントIDを先に確保して多重実行を抑え、返信結果が不明なときは同じトークンを自動再送しません。
- **デモと本番構成を分ける。** このサンプルは同期で処理し、重複を単一プロセス内のメモリで管理します。再起動・複数インスタンス間では保持されず、exactly-onceは保証しません。本番化するなら、受信時のサイズ制限・署名検証、永続キューとイベントIDの一意制約、外部呼び出しのタイムアウト、監視を用意します。Gemini等の実モデルやLINE返信APIは差し替え点として示すだけで、このリポジトリからは利用しません。

参考: [LINEの署名検証](https://developers.line.biz/ja/docs/messaging-api/verify-webhook-signature/) · [Webhookの受信](https://developers.line.biz/ja/docs/messaging-api/receiving-messages/)
