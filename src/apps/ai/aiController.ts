import { RequestHandler } from 'express';
import { AiHistoryItem, AiSaveRejectedError, insertAiHistory, selectLatestAiHistory } from './aiModel';
import { sendAiError } from './aiError';
import { AiGenerationError, generateAiAnswer } from './aiService';

const historyConnectionCodes = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE']);
// pg and pg-pool also report these disconnects without a SQLSTATE or errno.
const pgDisconnectMessages = new Set([
  'Connection terminated',
  'Connection terminated unexpectedly',
  'Connection terminated due to connection timeout',
]);

export const listAiHistory: RequestHandler = async (_req, res) => {
  let items: AiHistoryItem[];
  try {
    items = await selectLatestAiHistory();
  } catch (err: unknown) {
    const code = typeof err === 'object' && err !== null && 'code' in err
      ? err.code : undefined;
    const unavailable = (typeof code === 'string' &&
      (historyConnectionCodes.has(code) || /^(?:08|53|57)[A-Z0-9]{3}$/.test(code))) ||
      (err instanceof Error && pgDisconnectMessages.has(err.message));
    sendAiError(
      res,
      unavailable ? 503 : 500,
      'HISTORY_UNAVAILABLE',
      '履歴を取得できませんでした',
    );
    return;
  }
  res.status(200).json({ success: true, items });
};

// Real AI is also restricted to local development until Preview's protection
// method is verified; never grant access just by setting AI_DEMO_ENABLED.
function isLocalAiRequest(remoteAddress: string | undefined): boolean {
  return process.env.NODE_ENV === 'development'
    && process.env.VERCEL_ENV === undefined
    && process.env.AI_DEMO_ENABLED === 'true'
    && (remoteAddress === '127.0.0.1'
      || remoteAddress === '::1'
      || remoteAddress === '::ffff:127.0.0.1');
}

export const askAi: RequestHandler = async (req, res) => {
  if (!isLocalAiRequest(req.socket.remoteAddress)) {
    sendAiError(res, 503, 'DEMO_DISABLED', 'AI機能は現在利用できません');
    return;
  }

  const body: unknown = req.body;
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    sendAiError(res, 400, 'INVALID_BODY', 'JSONオブジェクトを指定してください');
    return;
  }
  const questionValue: unknown = (body as Record<string, unknown>).question;
  if (typeof questionValue !== 'string') {
    sendAiError(res, 400, 'INVALID_BODY', 'questionは文字列で指定してください');
    return;
  }

  const question = questionValue.trim();
  const length = Array.from(question).length;
  if (length < 1 || length > 2000 || question.includes('\u0000')) {
    sendAiError(res, 422, 'VALIDATION_ERROR', 'questionは1〜2000文字で指定してください');
    return;
  }

  // Only after successful validation: one Gemini request, then one DB INSERT.
  let answer: string;
  try {
    answer = (await generateAiAnswer(question)).trim();
    if (!answer) {
      sendAiError(res, 502, 'AI_UNAVAILABLE', 'AIの回答を取得できませんでした');
      return;
    }
  } catch (err: unknown) {
    if (err instanceof AiGenerationError && err.kind === 'timeout') {
      sendAiError(res, 504, 'AI_TIMEOUT', 'AIの応答が制限時間を超えました');
    } else {
      sendAiError(res, 502, 'AI_UNAVAILABLE', 'AIの回答を取得できませんでした');
    }
    return; // failed Gemini request must never reach INSERT
  }

  let data: AiHistoryItem;
  try {
    data = await insertAiHistory(question, answer);
  } catch (err: unknown) {
    if (err instanceof AiSaveRejectedError) {
      sendAiError(res, 500, 'SAVE_FAILED', '回答を保存できませんでした');
    } else {
      sendAiError(res, 503, 'SAVE_RESULT_UNKNOWN', '保存結果を確認できませんでした。再送前に履歴をご確認ください');
    }
    return;
  }
  res.status(201).json({ success: true, data });
};
