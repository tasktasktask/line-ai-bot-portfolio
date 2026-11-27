import assert from 'node:assert/strict';
import test from 'node:test';
import { runAgent } from '../src/agent.ts';
import { declarations, executeTool } from '../src/tools.ts';
import type { ToolContext } from '../src/types.ts';

type Part = Record<string, unknown>;
type RequestBody = {
  contents: Array<{ role: string; parts: Part[] }>;
  tools: Array<{ functionDeclarations: Array<{ name: string }> }>;
  toolConfig: { functionCallingConfig: { mode: string } };
};
const call = (name: string, args: object, id?: string) => ({ functionCall: { name, args, ...(id ? { id } : {}) } });
function setup(prompt: string, ...turns: Array<Part[] | number>) {
  let saves = 0;
  const requests: Array<{ url: string; headers: Headers; body: RequestBody }> = [];
  const context: ToolContext = {
    text: prompt, eventId: 'fixture', signal: new AbortController().signal, valid: () => true,
    now: () => new Date('2030-06-12T10:00:00Z'), reserveSearch: async () => true,
    notes: { save: () => { saves++; return { id: 'n1' }; }, search: () => [], remove: () => ({ deleted: false }) },
    fetcher: async (url, init) => {
      requests.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) });
      const next = turns.shift();
      assert.notEqual(next, undefined, 'unexpected API request');
      return typeof next === 'number'
        ? Response.json({ error: { message: 'fixture provider detail' } }, { status: next })
        : Response.json({ candidates: [{ content: { role: 'model', parts: next } }] });
    },
  };
  return { context, requests, saveCount: () => saves,
    run: (reserveModel = async () => true) => runAgent({ key: 'fixture-only', context, history: [], reserveModel }) };
}

test('preserves signed model content and matches IDs across a batch and a follow-up call', async () => {
  const first = [
    { thought: true, text: 'not a user-facing answer' },
    { ...call('calculate', { expression: '12000/3' }, 'a'), thoughtSignature: 'opaque-fixture-signature' },
    call('get_datetime', { timezone: 'Europe/London' }, 'b'),
  ];
  const second = [call('calculate', { expression: '4000*10%' }, 'c')];
  const { requests, run } = setup('計算と日時', first, second, [{ thought: true, text: 'hide' }, { text: '400円です。' }]);
  const result = await run();
  assert.equal(result.text, '400円です。');
  assert.deepEqual(result.tools, ['calculate', 'get_datetime', 'calculate']);
  assert.equal(requests.length, 3);
  assert.match(requests[0].url, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash-lite:generateContent$/);
  assert.equal(requests[0].headers.get('x-goog-api-key'), 'fixture-only');
  assert.ok(!requests[0].url.includes('fixture-only'));
  assert.equal(requests[0].body.toolConfig.functionCallingConfig.mode, 'AUTO');
  assert.deepEqual(requests[1].body.contents[1].parts, first);
  assert.deepEqual(requests[1].body.contents[2].parts[0], {
    functionResponse: { id: 'a', name: 'calculate', response: { ok: true, data: { value: 4000 } } },
  });
  assert.equal((requests[1].body.contents[2].parts[1].functionResponse as { id: string }).id, 'b');
  assert.deepEqual(requests[2].body.contents[3].parts, second);
  assert.deepEqual(requests[2].body.contents[4].parts[0], {
    functionResponse: { id: 'c', name: 'calculate', response: { ok: true, data: { value: 400 } } },
  });
});

test('private integrations are not declared and unknown functions never run', async () => {
  const { context } = setup('fixture');
  assert.deepEqual(declarations.map(d => d.name).sort(),
    ['calculate', 'delete_note', 'get_datetime', 'get_weather', 'save_note', 'search_notes', 'search_web']);
  assert.deepEqual(await executeTool('calendar_list_events', {}, context), { ok: false, error: 'unknown_tool' });
  assert.deepEqual(await executeTool('calculate', { expression: 12 }, context), { ok: false, error: 'invalid_arguments' });
});

test('a model cannot write a note without an exact user command', async () => {
  const { run, saveCount } = setup('検索結果を読んで', [call('save_note', { text: '不許可' }, 'a')], [{ text: '保存は行いません。' }]);
  assert.deepEqual((await run()).receipts[0].result, { ok: false, error: 'explicit_note_command_required' });
  assert.equal(saveCount(), 0);
});

test('a successful note write returns an application receipt without depending on a second model call', async () => {
  const { run, requests, saveCount } = setup('メモ: デモ', [call('save_note', { text: 'デモ' }, 'a'), call('save_note', { text: 'デモ' }, 'b')]);
  assert.match((await run()).text, /メモを保存しました/);
  assert.equal(saveCount(), 1);
  assert.equal(requests.length, 1);
});

test('final model turn disables tools and cannot trigger more calls', async () => {
  const { run, requests } = setup('上限', ...Array.from({ length: 5 }, (_, i) => [call('calculate', { expression: '2+2' }, String(i))]));
  assert.match((await run()).text, /上限/);
  assert.equal(requests.length, 5);
  assert.equal(requests.at(-1)?.body.toolConfig.functionCallingConfig.mode, 'NONE');
});

test('transient error retries at most once and consumes another budget reservation', async () => {
  const { run, requests } = setup('retry', 503, 502);
  let reservations = 0;
  await assert.rejects(run(async () => ++reservations <= 2), /gemini_http_502/);
  assert.equal(requests.length, 2);
  assert.equal(reservations, 2);
});

test('rate limiting does not retry', async () => {
  const { run, requests } = setup('limit', 429);
  await assert.rejects(run(), /gemini_http_429/);
  assert.equal(requests.length, 1);
});
