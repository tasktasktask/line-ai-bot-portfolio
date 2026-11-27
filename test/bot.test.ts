import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { createWebhook, type Reply, type ToolModel } from '../src/bot.ts';

const fixtureSecret = 'demo-fixture-not-a-credential';
const sign = (body: string) => createHmac('sha256', fixtureSecret).update(body).digest('base64');
const event = (id = 'event-1') => ({
  type: 'message', mode: 'active', webhookEventId: id,
  source: { type: 'user' }, replyToken: 'fixture-reply',
  message: { type: 'text', text: '10時の空き会議室は？' },
});
const encode = (...events: unknown[]) => JSON.stringify({ events });
const normalModel: ToolModel = {
  async decide() { return { kind: 'tool', name: 'find_room', args: { hour: 10 } }; },
  async respond(_prompt, result) { return result.ok ? result.rooms[0] ?? '空きなし' : '取得できませんでした'; },
};

function setup(model = normalModel, findRoom = async (_hour: number): Promise<string[]> => ['Demo Room A']) {
  const replies: Reply[] = [];
  const webhook = createWebhook({ secret: fixtureSecret, model, findRoom, sendReply: async (r) => { replies.push(r); } });
  return { webhook, replies, deliver: (raw: string) => webhook(raw, sign(raw)) };
}

test('a signed one-to-one text event returns the result of the room lookup', async () => {
  const { deliver, replies } = setup();
  assert.equal(await deliver(encode(event())), 200);
  assert.deepEqual(replies, [{ token: 'fixture-reply', text: 'Demo Room A' }]);
});

test('a signature is validated against the exact raw bytes', async () => {
  const { webhook, replies } = setup();
  const raw = encode(event());
  assert.equal(await webhook(raw + ' ', sign(raw)), 401);
  assert.equal(await webhook(raw, 'not-base64'), 401);
  assert.equal(await webhook(raw, null), 401);
  assert.deepEqual(replies, []);
});

test('the same event is processed only once, including a concurrent redelivery', async () => {
  const { deliver, replies } = setup();
  await Promise.all([deliver(encode(event())), deliver(encode(event()))]);
  await deliver(encode(event()));
  assert.equal(replies.length, 1);
});

test('a verification webhook and unsupported events are acknowledged without replying', async () => {
  const { deliver, replies } = setup();
  assert.equal(await deliver(encode()), 200);
  assert.equal(await deliver(encode({ ...event(), source: { type: 'group' } })), 200);
  assert.equal(await deliver(encode({ ...event(), mode: 'standby' })), 200);
  assert.equal(replies.length, 0);
});

test('signed malformed or oversized messages are rejected', async () => {
  const { deliver } = setup();
  assert.equal(await deliver('{bad json'), 400);
  assert.equal(await deliver('{}'), 400);
  assert.equal(await deliver('x'.repeat(70_000)), 413);
});

test('unknown tool names and invalid arguments never invoke the dependency', async () => {
  let calls = 0;
  for (const args of [
    { name: 'not_allowed', args: { hour: 10 } },
    { name: 'find_room', args: { hour: 26 } },
    { name: 'find_room', args: { hour: '10' } },
    { name: 'find_room', args: { hour: 10, extra: true } },
  ]) {
    const model: ToolModel = { ...normalModel, async decide() { return { kind: 'tool', ...args }; } };
    const { deliver, replies } = setup(model, async () => { calls++; return []; });
    assert.equal(await deliver(encode(event())), 200);
    assert.match(replies[0].text, /対応できません/);
  }
  assert.equal(calls, 0);
});

test('a tool outage returns a neutral response without exposing the internal error', async () => {
  const { deliver, replies } = setup(normalModel, async () => { throw new Error('internal fixture'); });
  assert.equal(await deliver(encode(event())), 200);
  assert.match(replies[0].text, /取得できません/);
  assert.doesNotMatch(replies[0].text, /internal fixture/);
});

test('an ambiguous reply failure is propagated without automatically resending the token', async () => {
  let attempts = 0;
  const webhook = createWebhook({
    secret: fixtureSecret, model: normalModel, findRoom: async () => ['Demo Room A'],
    sendReply: async () => { attempts++; throw new Error('ambiguous reply failure'); },
  });
  const raw = encode(event());
  assert.equal(await webhook(raw, sign(raw)), 503);
  assert.equal(await webhook(raw, sign(raw)), 200);
  assert.equal(attempts, 1);
});
