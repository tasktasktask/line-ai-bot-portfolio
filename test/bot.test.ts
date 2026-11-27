import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { createWebhook, type Reply } from '../src/bot.ts';

const fixtureSecret = 'demo-fixture-not-a-credential';
const sign = (body: string) => createHmac('sha256', fixtureSecret).update(body).digest('base64');
const event = (id = 'event-1') => ({
  type: 'message', mode: 'active', webhookEventId: id,
  source: { type: 'user' }, replyToken: 'fixture-reply',
  message: { type: 'text', text: '10時の空き会議室は？' },
});
const encode = (...events: unknown[]) => JSON.stringify({ events });
function setup(answer = async (_prompt: string): Promise<string> => 'Demo response') {
  const replies: Reply[] = [];
  const webhook = createWebhook({ secret: fixtureSecret, answer, sendReply: async (r) => { replies.push(r); } });
  return { webhook, replies, deliver: (raw: string) => webhook(raw, sign(raw)) };
}

test('a signed one-to-one text event returns the agent response', async () => {
  const { deliver, replies } = setup();
  assert.equal(await deliver(encode(event())), 200);
  assert.deepEqual(replies, [{ token: 'fixture-reply', text: 'Demo response' }]);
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

test('model errors produce a neutral response without exposing private details', async () => {
  const { deliver, replies } = setup(async () => { throw new Error('private provider detail'); });
  assert.equal(await deliver(encode(event())), 200);
  assert.match(replies[0].text, /回答できません/);
  assert.doesNotMatch(replies[0].text, /private provider detail/);
});

test('an ambiguous reply failure is propagated without automatically resending the token', async () => {
  let attempts = 0;
  const webhook = createWebhook({
    secret: fixtureSecret, answer: async () => 'Demo response',
    sendReply: async () => { attempts++; throw new Error('ambiguous reply failure'); },
  });
  const raw = encode(event());
  assert.equal(await webhook(raw, sign(raw)), 503);
  assert.equal(await webhook(raw, sign(raw)), 200);
  assert.equal(attempts, 1);
});
