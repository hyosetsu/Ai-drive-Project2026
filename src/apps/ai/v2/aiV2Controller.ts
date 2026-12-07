import type { RequestHandler } from 'express';
import { sendAiV2Error } from './aiV2Error';
import { selectConversations, selectConversationHistory, insertInitialConversation, AiV2SaveError } from './aiV2Model';
import { generateAiV2Answer, initialContents, conversationTitle, isPersistableAnswer,
  AiV2GenerationError, AiV2RequestDeadlineError } from './aiV2Service';
import type { AiV2Generator } from './aiV2Service';

export interface InitialConversationDependencies {
  generate: AiV2Generator;
  save: typeof insertInitialConversation;
  now: () => number;
  aiTimeoutMs: number;
  requestTimeoutMs: number;
}

export function createInitialConversationHandler(overrides: Partial<InitialConversationDependencies> = {}): RequestHandler {
  const dependencies: InitialConversationDependencies = { generate: generateAiV2Answer, save: insertInitialConversation,
    now: () => performance.now(), aiTimeoutMs: 30_000, requestTimeoutMs: 60_000, ...overrides };
  return async (_req, res) => {
    const started = dependencies.now();
    const canStart = () => dependencies.now() - started < dependencies.requestTimeoutMs;
    const prompt = res.locals.prompt as string;
    let result;
    let saveAttempted = false;
    try {
      if (!canStart()) throw new AiV2RequestDeadlineError();
      const abort = new AbortController();
      const timeoutMs = Math.min(dependencies.aiTimeoutMs, dependencies.requestTimeoutMs - (dependencies.now() - started));
      if (timeoutMs <= 0) throw new AiV2RequestDeadlineError();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let answer: string;
      try {
        answer = await Promise.race([
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => { reject(new AiV2GenerationError('timeout')); abort.abort(); }, timeoutMs);
          }),
          dependencies.generate(initialContents(prompt), { signal: abort.signal, timeoutMs }),
        ]);
      } finally { clearTimeout(timer); }
      if (!isPersistableAnswer(answer)) throw new AiV2GenerationError('unavailable');
      if (!canStart()) throw new AiV2RequestDeadlineError();
      saveAttempted = true;
      result = await dependencies.save(prompt, answer.trim(), conversationTitle(prompt), canStart);
    } catch (error) {
      if (error instanceof AiV2SaveError) {
        sendAiV2Error(res, 503, error.kind === 'unknown' ? 'SAVE_RESULT_UNKNOWN' : 'SAVE_FAILED', error.kind === 'unknown' ? 'unknown' : 'not_saved');
      } else if (error instanceof AiV2RequestDeadlineError) {
        sendAiV2Error(res, 504, 'REQUEST_TIMEOUT', 'not_saved');
      } else if (error instanceof AiV2GenerationError && error.kind === 'timeout') {
        sendAiV2Error(res, 504, 'AI_TIMEOUT', 'not_saved');
      } else if (saveAttempted) {
        sendAiV2Error(res, 503, 'SAVE_RESULT_UNKNOWN', 'unknown');
      } else {
        sendAiV2Error(res, 503, 'AI_UNAVAILABLE', 'not_saved');
      }
      return;
    }
    // Kept outside the failure classification: a lost success response never undoes a save.
    res.status(201).json({ success: true, ...result });
  };
}

export const aiV2ListConversations: RequestHandler = async (_req, res) => {
  try {
    const items = await selectConversations();
    res.status(200).json({ success: true, items });
  } catch {
    sendAiV2Error(res, 503, 'CONVERSATIONS_UNAVAILABLE');
  }
};

export const aiV2ListTurns: RequestHandler = async (_req, res) => {
  try {
    const history = await selectConversationHistory(res.locals.conversationId as string);
    if (history === null) { sendAiV2Error(res, 404, 'CONVERSATION_NOT_FOUND'); return; }
    res.status(200).json({ success: true, ...history });
  } catch {
    sendAiV2Error(res, 503, 'HISTORY_UNAVAILABLE');
  }
};

// Additional-turn POST remains unfinished until TASK-V2-07.
export const aiV2NotImplemented: RequestHandler = (req, res) => {
  sendAiV2Error(res, 501, 'NOT_IMPLEMENTED', req.method === 'POST' ? 'not_saved' : undefined);
};
