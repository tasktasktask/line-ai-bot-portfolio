import { createHmac, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";
export function verifySignature(
  raw: Uint8Array,
  signature: string | null,
  secret: string,
): boolean {
  if (!secret || !signature || !/^[A-Za-z0-9+/]{43}=$/.test(signature))
    return false;
  const expected = createHmac("sha256", secret).update(raw).digest(),
    actual = Buffer.from(signature, "base64");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
export const conversationKey = (user: string, secret: string) =>
  createHmac("sha256", secret).update(user).digest("hex");
export function plainText(text: string): string {
  const urls: string[] = [];
  return text
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1（$2）")
    .replace(
      /https?:\/\/[^\s<>）]+/g,
      (url) => `\uE000${urls.push(url) - 1}\uE001`,
    )
    .replace(/^\s*```[^\n]*\n?/gm, "")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/\*{1,3}([^*\n]+)\*{1,3}/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*(?:>|[-+*])\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/\uE000(\d+)\uE001/g, (_, n: string) => urls[Number(n)])
    .trim();
}
export interface LineMessage {
  type: "text";
  text: string;
  quickReply?: {
    items: {
      type: "action";
      action: { type: "message"; label: string; text: string };
    }[];
  };
}
export function messages(text: string): LineMessage[] {
  const clean = plainText(text) || "回答を取得できませんでした。";
  const chars = Array.from(clean),
    out: LineMessage[] = [];
  for (let i = 0; i < chars.length && out.length < 5; i += 1800)
    out.push({ type: "text", text: chars.slice(i, i + 1800).join("") });
  if (chars.length > 9000) out[4].text += "\n（回答を省略しました）";
  out.at(-1)!.quickReply = {
    items: ["計算して", "今は何時？", "メモ一覧"].map(
      (label) => ({
        type: "action",
        action: { type: "message", label, text: label },
      }),
    ),
  };
  return out;
}
export async function replyLine(
  token: string,
  replyToken: string,
  text: string,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const response = await fetcher("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ replyToken, messages: messages(text) }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error("line_http_" + response.status);
}
