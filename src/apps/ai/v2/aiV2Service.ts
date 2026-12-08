import { auditOperation } from './aiV2Audit';
import { isValidConversationId, validatePromptBody } from './aiV2Validation';
import type { ContextTurn } from './aiV2Model';

export interface AiV2Content {
  role: 'user' | 'model';
  parts: { text: string }[];
}
export type AiV2Generator = (contents: AiV2Content[], options: { signal: AbortSignal; timeoutMs: number }) => Promise<string>;

export class AiV2GenerationError extends Error {
  constructor(public readonly kind: 'unavailable' | 'timeout') { super(kind); }
}
export class AiV2RequestDeadlineError extends Error {}
export class AiV2ContextError extends Error {
  constructor(public readonly kind: 'invalid' | 'unavailable') { super(kind); }
}
export type AiV2ContextLoader = (conversationId: string) => Promise<ContextTurn[]>;

const loadSavedContext: AiV2ContextLoader = conversationId => {
  const model = require('./aiV2Model') as typeof import('./aiV2Model');
  return model.selectConversationContext(conversationId);
};

export async function additionalContents(conversationId: string, prompt: string, load: AiV2ContextLoader = loadSavedContext): Promise<AiV2Content[]> {
  const validated = validatePromptBody({ prompt });
  if (!isValidConversationId(conversationId) || !validated.ok) throw new AiV2ContextError('invalid');
  let turns: ContextTurn[];
  try { turns = await load(conversationId); }
  catch { throw new AiV2ContextError('unavailable'); }
  // A scoped loader must return at most five chronological, complete saved turns.
  // Reject violations rather than mixing conversations or silently dropping history.
  if (!Array.isArray(turns) || turns.length > 5 || turns.some(turn => !turn
    || turn.conversationId !== conversationId || !isValidConversationId(turn.id)
    || !isPersistableAnswer(turn.prompt) || !isPersistableAnswer(turn.response))) {
    throw new AiV2ContextError('unavailable');
  }
  const contents: AiV2Content[] = [];
  for (const turn of turns) {
    contents.push({ role: 'user', parts: [{ text: turn.prompt }] });
    contents.push({ role: 'model', parts: [{ text: turn.response }] });
  }
  return [...contents, ...initialContents(validated.prompt)];
}

// Internal preparation/generation seam for TASK-V2-07: caller must acquire the
// conversation lock and manage deadlines before using it. The POST controller also uses additionalContents under the database lease.
export async function generateAdditionalAnswer(conversationId: string, prompt: string,
  options: Parameters<AiV2Generator>[1], dependencies: { load?: AiV2ContextLoader; generate?: AiV2Generator } = {}): Promise<string> {
  if (options.signal.aborted) throw new AiV2GenerationError('timeout');
  const contents = await additionalContents(conversationId, prompt, dependencies.load);
  if (options.signal.aborted) throw new AiV2GenerationError('timeout');
  return (dependencies.generate ?? generateAiV2Answer)(contents, options);
}

// Provider loading occurs only after gate and input/context validation.
export const generateAiV2Answer: AiV2Generator = async (contents, options) => {
  await auditOperation('ai.entry');
  const { createGeminiV2Generator } = await import('./aiV2Gemini');
  return createGeminiV2Generator()(contents, options);
};

export function initialContents(prompt: string): AiV2Content[] {
  return [{ role: 'user', parts: [{ text: prompt }] }];
}

export function conversationTitle(prompt: string): string {
  return Array.from(prompt.replace(/\s+/gu, ' ')).slice(0, 40).join('');
}

export function isPersistableAnswer(answer: unknown): answer is string {
  return typeof answer === 'string' && answer.trim().length > 0
    && Array.from(answer).every(character => {
      const code = character.codePointAt(0)!;
      return code !== 0 && (code < 0xD800 || code > 0xDFFF);
    });
}
