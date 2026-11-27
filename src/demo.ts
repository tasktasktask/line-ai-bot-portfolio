import { createHmac } from 'node:crypto';
import { createWebhook, type ToolModel } from './bot.ts';

const fixtureSecret = 'demo-fixture-not-a-credential';
const offlineModel: ToolModel = {
  async decide(prompt) {
    const hour = prompt.match(/(\d{1,2})時/)?.[1];
    return hour
      ? { kind: 'tool', name: 'find_room', args: { hour: Number(hour) } }
      : { kind: 'text', text: '「10時の空き会議室は？」のように時間を指定してください。' };
  },
  async respond(_prompt, result) {
    if (!result.ok) return '会議室情報を取得できませんでした。';
    return result.rooms.length ? `空いている会議室: ${result.rooms.join('、')}` : '空き会議室はありません。';
  },
};

const webhook = createWebhook({
  secret: fixtureSecret,
  model: offlineModel,
  findRoom: async (hour) => hour === 10 ? ['デモ会議室 A', 'デモ会議室 B'] : [],
  sendReply: async ({ text }) => { console.log(`LINE返信（送信なし）: ${text}`); },
});
const prompt = process.argv.slice(2).join(' ') || '10時の空き会議室は？';
const raw = JSON.stringify({ events: [{
  type: 'message', mode: 'active', webhookEventId: 'local-fixture-event',
  replyToken: 'local-fixture-reply', source: { type: 'user' },
  message: { type: 'text', text: prompt },
}] });
const signature = createHmac('sha256', fixtureSecret).update(raw).digest('base64');

console.log(`LINE入力（架空）: ${prompt}`);
console.log(`初回: HTTP ${await webhook(raw, signature)}`);
console.log(`同じイベントの再配信: HTTP ${await webhook(raw, signature)}（追加返信なし）`);
