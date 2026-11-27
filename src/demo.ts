import { createHmac } from 'node:crypto';
import { runAgent } from './agent.ts';
import { createWebhook } from './bot.ts';
import type { Note } from './types.ts';

const fixtureSecret = 'demo-fixture-not-a-credential';
const sample = '12,800円を3人で割った金額と、ロンドンの現在時刻を教えて。さらに、1人分の10%も計算して。';
const [mode, ...words] = process.argv.slice(2);
const live = mode === '--live';
if (mode && !live) throw new Error('Use npm run demo for the fixed fixture, or --live for Gemini.');
const key = live ? process.env.GEMINI_API_KEY : 'fixture-only';
if (!key) throw new Error('Set GEMINI_API_KEY for --live. Without it, use npm run demo.');
const text = words.join(' ').trim() || sample;
const notes = new Map<string, Note>();
let requests = 0;
let modelBudget = 0;
let searchBudget = 0;
let failed = false;

const fixtureFetcher: typeof fetch = async (url, init) => {
  if (!String(url).startsWith('https://generativelanguage.googleapis.com/')) throw new Error('fixture_network_disabled');
  const request = JSON.parse(String(init?.body));
  const turn = request.contents.length;
  let parts: object[];
  if (turn === 1) {
    parts = [
      { thoughtSignature: 'opaque-fixture-signature', functionCall: { id: 'division', name: 'calculate', args: { expression: '12800/3' } } },
      { functionCall: { id: 'clock', name: 'get_datetime', args: { timezone: 'Europe/London' } } },
    ];
  } else {
    const responses = request.contents.at(-1).parts.map((p: { functionResponse: { id: string; response: { ok: boolean; data: Record<string, unknown> } } }) => p.functionResponse);
    if (responses.some((r: { response: { ok: boolean } }) => !r.response.ok)) throw new Error('fixture_tool_failed');
    if (turn === 3) {
      const share = responses.find((r: { id: string }) => r.id === 'division').response.data.value;
      parts = [{ functionCall: { id: 'tip', name: 'calculate', args: { expression: `${share}*10%` } } }];
    } else {
      const tip = responses[0].response.data.value;
      const share = request.contents[2].parts[0].functionResponse.response.data.value;
      const london = request.contents[2].parts[1].functionResponse.response.data.local;
      parts = [{ text: `1人分は約${Math.round(share).toLocaleString('ja-JP')}円、その10%は約${Math.round(tip)}円。ロンドンは${london}です（固定日時のデモ）。` }];
    }
  }
  return Response.json({ candidates: [{ content: { role: 'model', parts } }] });
};

const webhook = createWebhook({
  secret: fixtureSecret,
  async answer(prompt) {
    try {
      const result = await runAgent({
        key,
        context: {
          text: prompt, eventId: 'fixture-event', signal: new AbortController().signal,
          valid: () => true, now: live ? () => new Date() : () => new Date('2030-06-12T10:00:00Z'),
          fetcher: async (...args) => {
            if (String(args[0]).startsWith('https://generativelanguage.googleapis.com/')) requests++;
            return (live ? fetch : fixtureFetcher)(...args);
          },
          serpapiKey: live ? process.env.SERPAPI_API_KEY : undefined,
          reserveSearch: async () => ++searchBudget <= 2,
          notes: {
            save(value) {
              const id = 'local-' + (notes.size + 1);
              notes.set(id, { id, text: value, created: Date.now() });
              return { id };
            },
            search: query => [...notes.values()].filter(note => note.text.includes(query)),
            remove: id => ({ deleted: notes.delete(id) }),
          },
        },
        history: [], reserveModel: async () => ++modelBudget <= 6,
      });
      console.log('ツール実行:', result.receipts.map(({ name, result }) => `${name}:${result.ok ? 'ok' : 'error'}`).join(' → ') || 'なし');
      return result.text;
    } catch (error) {
      failed = true;
      if (error instanceof Error && /^gemini_[a-z_0-9]+$/.test(error.message)) console.error(error.message);
      throw error;
    }
  },
  async sendReply({ text }) { console.log('LINE返信相当（実送信なし）:', text); },
});
const raw = JSON.stringify({
  events: [{
    type: 'message', mode: 'active', webhookEventId: 'fixture-event', replyToken: 'fixture-reply',
    source: { type: 'user' }, message: { type: 'text', text },
  }],
});
const signature = createHmac('sha256', fixtureSecret).update(raw).digest('base64');
console.log(live ? 'Gemini API（実接続）' : 'Gemini APIレスポンスの固定fixture（通信なし）');
console.log('入力:', text);
console.log('初回:', await webhook(raw, signature), '／再配信:', await webhook(raw, signature));
console.log('Gemini呼び出し数:', requests);
if (failed) process.exitCode = 1;
