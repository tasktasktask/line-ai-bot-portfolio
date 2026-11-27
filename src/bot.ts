import { createHmac, timingSafeEqual } from 'node:crypto';

export type Reply = { token: string; text: string };
type ToolResult = { ok: true; rooms: string[] } | { ok: false; reason: 'unavailable' };
export type ToolModel = {
  decide(prompt: string): Promise<unknown>;
  respond(prompt: string, result: ToolResult): Promise<string>;
};
type Dependencies = {
  secret: string;
  model: ToolModel;
  findRoom(hour: number): Promise<string[]>;
  sendReply(reply: Reply): Promise<void>;
};
type Status = 200 | 400 | 401 | 413 | 503;

const limits = { bodyBytes: 64 * 1024, batch: 50, remembered: 1_000, retentionMs: 15 * 60_000 };
const fallback = 'ただいま回答できません。しばらくしてからお試しください。';
const unsupported = 'その操作には対応できません。';
const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;

function sameSignature(body: string | Buffer, signature: string | null, secret: string): boolean {
  if (!signature || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'base64'));
}

function parseEvent(value: unknown) {
  const event = asRecord(value);
  if (!event || event.type !== 'message' || event.mode !== 'active' || asRecord(event.source)?.type !== 'user') return;
  const message = asRecord(event.message);
  const { webhookEventId: id, replyToken: token } = event;
  if (message?.type !== 'text' || typeof message.text !== 'string' ||
      !message.text.trim() || message.text.length > 2_000 ||
      typeof id !== 'string' || !id || id.length > 128 ||
      typeof token !== 'string' || !token || token.length > 256) return;
  return { id, token, prompt: message.text };
}

async function answer(prompt: string, dep: Dependencies): Promise<string> {
  try {
    const choice = asRecord(await dep.model.decide(prompt));
    if (choice?.kind === 'text' && typeof choice.text === 'string') return choice.text.trim().slice(0, 2_000) || fallback;
    const args = asRecord(choice?.args);
    const hour = args?.hour;
    if (choice?.kind !== 'tool' || choice.name !== 'find_room' || !args ||
        Object.keys(args).length !== 1 || typeof hour !== 'number' ||
        !Number.isInteger(hour) || hour < 0 || hour > 23) return unsupported;

    let result: ToolResult;
    try {
      result = { ok: true, rooms: await dep.findRoom(hour) };
    } catch {
      result = { ok: false, reason: 'unavailable' };
    }
    return (await dep.model.respond(prompt, result)).trim().slice(0, 2_000) || fallback;
  } catch {
    return fallback;
  }
}

/** Verifies the original UTF-8 request and accepts only supported LINE events. */
export function createWebhook(dep: Dependencies) {
  if (!dep.secret) throw new Error('A signature secret is required.');
  const seen = new Map<string, number>();
  return async (body: string | Buffer, signature: string | null): Promise<Status> => {
    if (Buffer.byteLength(body, 'utf8') > limits.bodyBytes) return 413;
    if (!sameSignature(body, signature, dep.secret)) return 401;
    let eventList: unknown;
    try { eventList = asRecord(JSON.parse(typeof body === 'string' ? body : body.toString('utf8')))?.events; } catch { return 400; }
    if (!Array.isArray(eventList) || eventList.length > limits.batch) return 400;
    for (const [id, expiry] of seen) if (expiry <= Date.now()) seen.delete(id);

    let deliveryFailed = false;
    for (const value of eventList) {
      const event = parseEvent(value);
      if (!event || seen.has(event.id)) continue;
      if (seen.size >= limits.remembered) return 503;
      // Reserve before awaiting to suppress concurrent redelivery.
      seen.set(event.id, Infinity);
      try {
        await dep.sendReply({ token: event.token, text: await answer(event.prompt, dep) });
      } catch {
        // Do not reuse a token after an ambiguous delivery failure.
        deliveryFailed = true;
      } finally {
        seen.set(event.id, Date.now() + limits.retentionMs);
      }
    }
    return deliveryFailed ? 503 : 200;
  };
}
