import type { RequestHandler } from 'express';
import { sendAiV2Error } from './aiV2Error';

type PromptResult = { ok: true; prompt: string } | { ok: false; code: 'INVALID_BODY' | 'INVALID_PROMPT' };

export function validatePromptBody(body: unknown): PromptResult {
  if (body === null || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => key !== 'prompt')) return { ok: false, code: 'INVALID_BODY' };
  const value = (body as Record<string, unknown>).prompt;
  if (typeof value !== 'string') return { ok: false, code: 'INVALID_PROMPT' };
  // No NFC conversion or removal of internal whitespace/invisible characters.
  const prompt = value.replace(/^[\s\u200B]+|[\s\u200B]+$/gu, '');
  const characters = Array.from(prompt);
  if (characters.length < 1 || characters.length > 2000 || characters.some(character => {
    const code = character.codePointAt(0)!;
    return code === 0 || (code >= 0xD800 && code <= 0xDFFF);
  })) return { ok: false, code: 'INVALID_PROMPT' };
  return { ok: true, prompt };
}

export function isValidConversationId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value)
    && BigInt(value) <= 9223372036854775807n;
}

export const aiV2ValidateId: RequestHandler = (req, res, next) => {
  if (!isValidConversationId(req.params.id)) {
    sendAiV2Error(res, 400, 'INVALID_CONVERSATION_ID', req.method === 'POST' ? 'not_saved' : undefined);
    return;
  }
  res.locals.conversationId = req.params.id;
  next();
};

export const aiV2ValidatePrompt: RequestHandler = (req, res, next) => {
  const result = validatePromptBody(req.body);
  if (!result.ok) { sendAiV2Error(res, 400, result.code, 'not_saved'); return; }
  res.locals.prompt = result.prompt;
  next();
};
