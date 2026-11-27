export interface Note {
  id: string;
  text: string;
  created: number;
}
export interface ToolContext {
  text: string;
  eventId: string;
  signal: AbortSignal;
  valid: () => boolean;
  now: () => Date;
  fetcher: typeof fetch;
  serpapiKey?: string;
  reserveSearch: () => Promise<boolean>;
  notes: {
    save: (text: string, key: string) => { id: string };
    search: (query: string) => Note[];
    remove: (id: string) => { deleted: boolean };
  };
}
export interface Part {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: unknown; id?: string };
  functionResponse?: { name: string; id?: string; response: ToolResult };
}
export interface Content {
  role: "user" | "model";
  parts: Part[];
}
export type ToolResult =
  { ok: true; data: unknown } | { ok: false; error: string; details?: unknown };
export interface SafeEvent {
  id: string;
  type: "message" | "follow" | "unfollow" | "unsend";
  timestamp: number;
  replyToken?: string;
  text?: string;
  messageId?: string;
  unsendId?: string;
}
