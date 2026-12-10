import { ChatRequestError } from './chatError';
import { CHAT_MAX_PAYLOAD_BYTES } from './chatTypes';

const invalidText = /[\u0000\uD800-\uDFFF]/u;
const visibleContent = /[^\s\u200B\u200C\u200D\u2060\uFEFF]/u;
const nameLineBreak = /[\n\r\v\f\u0085\u2028\u2029]/u;

function normalizeText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string' || invalidText.test(value)) return;

  const text = value.trim();
  if (visibleContent.test(text) && Array.from(text).length <= maxLength) return text;
}

export function normalizeChatMessage(userName: unknown, comment: unknown) {
  const name = normalizeText(userName, 30);
  const body = normalizeText(comment, 1000);
  if (name === undefined || body === undefined || nameLineBreak.test(name)) return;

  return { userName: name, comment: body };
}
const generationFormat = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function readChatPayload<Key extends string>(raw: unknown, keys: readonly Key[]): Record<Key, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new ChatRequestError('INVALID_PAYLOAD');
  const prototype: unknown = Object.getPrototypeOf(raw);
  const payload = raw as Record<Key, unknown>;
  if ((prototype !== Object.prototype && prototype !== null) || Object.keys(raw).length !== keys.length
    || !keys.every(key => Object.hasOwn(payload, key))) throw new ChatRequestError('INVALID_PAYLOAD');

  if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > CHAT_MAX_PAYLOAD_BYTES) {
    throw new ChatRequestError('REQUEST_TOO_LARGE');
  }
  return payload;
}

export function readGeneration(value: unknown): string {
  if (typeof value !== 'string' || !generationFormat.test(value)) throw new ChatRequestError('INVALID_PAYLOAD');
  return value;
}
