import { verifySignature, plainText } from './line.ts';

export type Reply = { token: string; text: string };
type Dependencies = {
  secret: string;
  answer(prompt: string): Promise<string>;
  sendReply(reply: Reply): Promise<void>;
};
type Status = 200 | 400 | 401 | 413 | 503;

const limits = { bodyBytes: 64 * 1024, batch: 50, remembered: 1_000, retentionMs: 15 * 60_000 };
const fallback = 'ただいま回答できません。しばらくしてからお試しください。';
const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;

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

/** Verifies the original UTF-8 request and accepts only supported LINE events. */
export function createWebhook(dep: Dependencies) {
  if (!dep.secret) throw new Error('A signature secret is required.');
  const seen = new Map<string, number>();
  return async (body: string | Buffer, signature: string | null): Promise<Status> => {
    if (Buffer.byteLength(body, 'utf8') > limits.bodyBytes) return 413;
    if (!verifySignature(typeof body === 'string' ? Buffer.from(body) : body, signature, dep.secret)) return 401;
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
        let text = fallback;
        try { text = plainText(await dep.answer(event.prompt)).slice(0, 2_000) || fallback; }
        catch { /* A model error is not a reply delivery error. */ }
        await dep.sendReply({ token: event.token, text });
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
