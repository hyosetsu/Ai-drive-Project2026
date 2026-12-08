import type { ErrorRequestHandler, Response } from 'express';

type AiV2ErrorCode = 'DEMO_DISABLED' | 'UNSUPPORTED_CONTENT_ENCODING'
  | 'INVALID_BODY' | 'INVALID_PROMPT' | 'INVALID_CONVERSATION_ID'
  | 'CONVERSATION_NOT_FOUND' | 'CONVERSATIONS_UNAVAILABLE' | 'HISTORY_UNAVAILABLE'
  | 'CONTEXT_LIMIT_EXCEEDED' | 'AI_OUTPUT_LIMIT' | 'AI_UNAVAILABLE' | 'AI_TIMEOUT' | 'REQUEST_TIMEOUT' | 'SAVE_FAILED' | 'SAVE_RESULT_UNKNOWN'
  | 'CONVERSATION_BUSY' | 'CONVERSATION_STATE_UNAVAILABLE' | 'CONTEXT_UNAVAILABLE'
  | 'PAYLOAD_TOO_LARGE' | 'NOT_FOUND' | 'INTERNAL_ERROR' | 'NOT_IMPLEMENTED';

const messages: Record<AiV2ErrorCode, string> = {
  DEMO_DISABLED: 'AI機能は現在利用できません',
  UNSUPPORTED_CONTENT_ENCODING: 'この圧縮形式には対応していません',
  INVALID_BODY: 'JSON形式でpromptのみを指定してください',
  INVALID_PROMPT: '質問は保存可能な文字で1～2000文字を入力してください',
  INVALID_CONVERSATION_ID: '会話IDが不正です',
  CONVERSATION_NOT_FOUND: '会話が見つかりません',
  CONVERSATIONS_UNAVAILABLE: '会話一覧を取得できませんでした',
  HISTORY_UNAVAILABLE: '履歴を取得できませんでした',
  CONTEXT_LIMIT_EXCEEDED: '会話が入力上限を超えています。質問を短くするか新しい会話を開始してください',
  AI_OUTPUT_LIMIT: '回答が出力上限に達しました。質問を修正するか新しい会話を開始してください',
  AI_UNAVAILABLE: 'AIの回答を取得できませんでした',
  CONVERSATION_BUSY: 'この会話は処理中です。履歴を確認してください',
  CONVERSATION_STATE_UNAVAILABLE: '会話の処理状態を確認できません。しばらくして履歴を確認してください',
  CONTEXT_UNAVAILABLE: '会話の文脈を取得できませんでした',
  AI_TIMEOUT: 'AIの応答が制限時間を超えました',
  REQUEST_TIMEOUT: '処理期限を超えました',
  SAVE_FAILED: '質問と回答を保存できませんでした',
  SAVE_RESULT_UNKNOWN: '保存結果を確認できませんでした。一覧または履歴を確認してください',
  PAYLOAD_TOO_LARGE: 'リクエスト本文が大きすぎます',
  NOT_FOUND: '指定されたURLは存在しません',
  INTERNAL_ERROR: 'サーバー内部エラーが発生しました',
  NOT_IMPLEMENTED: 'この機能はまだ実装されていません',
};

export function sendAiV2Error(res: Response, status: number, code: AiV2ErrorCode, saveState?: 'not_saved' | 'unknown'): void {
  res.status(status).json({
    success: false,
    error: { code, message: messages[code], requestId: res.locals.requestId as string,
      ...(saveState === undefined ? {} : { saveState }) },
  });
}

export const aiV2FinalErrorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
  if (res.headersSent) { res.end(); return; }
  const type = typeof error === 'object' && error !== null && 'type' in error ? error.type : undefined;
  // These parser errors occur before any generation or save operation.
  const notSaved = req.method === 'POST' ? 'not_saved' : undefined;
  if (error instanceof URIError) {
    sendAiV2Error(res, 400, 'INVALID_CONVERSATION_ID', notSaved);
  } else if (type === 'entity.too.large') {
    sendAiV2Error(res, 413, 'PAYLOAD_TOO_LARGE', notSaved);
  } else if (type === 'encoding.unsupported') {
    sendAiV2Error(res, 415, 'UNSUPPORTED_CONTENT_ENCODING', notSaved);
  } else if (type === 'entity.parse.failed' || type === 'entity.verify.failed'
    || type === 'charset.unsupported' || type === 'request.size.invalid' || type === 'request.aborted') {
    sendAiV2Error(res, 400, 'INVALID_BODY', notSaved);
  } else {
    // An unknown exception does not prove the save outcome. Never echo/log it.
    sendAiV2Error(res, 500, 'INTERNAL_ERROR');
  }
};
