import { AiV2BudgetError } from './aiV2Gemini';
import type { RequestHandler } from 'express';
import { sendAiV2Error } from './aiV2Error';
import { selectConversations, insertInitialConversation, AiV2SaveError } from './aiV2Model';
import { generateAiV2Answer, initialContents, conversationTitle, isPersistableAnswer,
  AiV2GenerationError, AiV2RequestDeadlineError } from './aiV2Service';
import type { AiV2Generator } from './aiV2Service';
import { additionalContents, AiV2ContextError } from './aiV2Service';
import { acquireConversationLease, releaseConversationLease, saveAdditionalTurn, readSafeConversationHistory,
  AiV2ConversationNotFoundError, AiV2ConversationBusyError, AiV2StateUnavailableError } from './aiV2Lock';
import type { ConversationLease } from './aiV2Lock';
import { V2_DB_LIMITS } from './aiV2Db';

export interface AdditionalConversationDependencies {
  generate: AiV2Generator;
  load: Parameters<typeof additionalContents>[2];
  acquire: typeof acquireConversationLease;
  release: typeof releaseConversationLease;
  save: typeof saveAdditionalTurn;
  now: () => number;
  aiTimeoutMs: number;
  requestTimeoutMs: number;
}

export function createAdditionalConversationHandler(overrides: Partial<AdditionalConversationDependencies> = {}): RequestHandler {
  const d: AdditionalConversationDependencies = { generate: generateAiV2Answer, load: undefined, acquire: acquireConversationLease,
    release: releaseConversationLease, save: saveAdditionalTurn, now: () => performance.now(), aiTimeoutMs: 30_000, requestTimeoutMs: 60_000, ...overrides };
  return async (_req, res) => {
    const started = d.now();
    const remaining = () => d.requestTimeoutMs - (d.now() - started);
    const canStart = () => remaining() > 0;
    const id = res.locals.conversationId as string;
    const prompt = res.locals.prompt as string;
    let lease: ConversationLease | undefined;
    let saveAttempted = false;
    let item;
    try {
      if (!canStart()) throw new AiV2RequestDeadlineError();
      lease = await d.acquire(id, remaining);
      if (!canStart()) throw new AiV2RequestDeadlineError();
      const contents = await additionalContents(id, prompt, d.load);
      const available = remaining() - V2_DB_LIMITS.leaseMarginMs;
      if (available <= 0) throw new AiV2RequestDeadlineError();
      const timeoutMs = Math.min(d.aiTimeoutMs, available);
      const abort = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let answer: string;
      try {
        answer = await Promise.race([
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => { reject(available <= d.aiTimeoutMs ? new AiV2RequestDeadlineError() : new AiV2GenerationError('timeout')); abort.abort(); }, timeoutMs);
          }), d.generate(contents, { signal: abort.signal, timeoutMs }),
        ]);
      } finally { clearTimeout(timer); }
      if (!isPersistableAnswer(answer)) throw new AiV2GenerationError('unavailable');
      if (!canStart()) throw new AiV2RequestDeadlineError();
      saveAttempted = true;
      item = await d.save(lease, prompt, answer.trim(), canStart);
    } catch (caught) {
      let error = caught;
      const unknownSave = saveAttempted && (!(error instanceof AiV2SaveError) && !(error instanceof AiV2RequestDeadlineError)
        || error instanceof AiV2SaveError && error.kind === 'unknown');
      if (lease && !unknownSave) {
        try { await d.release(lease); } catch { error = new AiV2StateUnavailableError(); }
      }
      if (unknownSave) sendAiV2Error(res, 503, 'SAVE_RESULT_UNKNOWN', 'unknown');
      else if (error instanceof AiV2StateUnavailableError) sendAiV2Error(res, 503, 'CONVERSATION_STATE_UNAVAILABLE', 'unknown');
      else if (error instanceof AiV2ConversationNotFoundError) sendAiV2Error(res, 404, 'CONVERSATION_NOT_FOUND', 'not_saved');
      else if (error instanceof AiV2ConversationBusyError) sendAiV2Error(res, 409, 'CONVERSATION_BUSY', 'not_saved');
      else if (error instanceof AiV2SaveError) sendAiV2Error(res, 503, 'SAVE_FAILED', 'not_saved');
      else if (error instanceof AiV2RequestDeadlineError) sendAiV2Error(res, 504, 'REQUEST_TIMEOUT', 'not_saved');
      else if (error instanceof AiV2BudgetError) sendAiV2Error(res, error.kind === 'input' ? 422 : 503, error.kind === 'input' ? 'CONTEXT_LIMIT_EXCEEDED' : 'AI_OUTPUT_LIMIT', 'not_saved');
      else if (error instanceof AiV2ContextError) sendAiV2Error(res, 503, 'CONTEXT_UNAVAILABLE', 'not_saved');
      else if (error instanceof AiV2GenerationError && error.kind === 'timeout') sendAiV2Error(res, 504, 'AI_TIMEOUT', 'not_saved');
      else sendAiV2Error(res, 503, 'AI_UNAVAILABLE', 'not_saved');
      return;
    }
    res.status(201).json({ success: true, item });
  };
}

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
      if (error instanceof AiV2BudgetError) {
        sendAiV2Error(res, error.kind === 'input' ? 422 : 503, error.kind === 'input' ? 'CONTEXT_LIMIT_EXCEEDED' : 'AI_OUTPUT_LIMIT', 'not_saved');
      } else if (error instanceof AiV2SaveError) {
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
    const history = await readSafeConversationHistory(res.locals.conversationId as string);
    if (history === null) { sendAiV2Error(res, 404, 'CONVERSATION_NOT_FOUND'); return; }
    res.status(200).json({ success: true, ...history });
  } catch {
    sendAiV2Error(res, 503, 'HISTORY_UNAVAILABLE');
  }
};
