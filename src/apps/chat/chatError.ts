import { ChatModelError } from './chatDb';

const messages = {
  CHAT_DISABLED: 'チャットは現在利用できません',
  INVALID_PAYLOAD: '送信形式が正しくありません',
  REQUEST_TOO_LARGE: '送信データが大きすぎます',
  VALIDATION_ERROR: '名前は改行なしで1〜30文字、コメントは1〜1,000文字で入力してください',
  NOT_JOINED: 'チャットに入室してください',
  NOT_READY: '履歴の読み込みが完了してから投稿してください',
  ROOM_FULL: '満席です（最大5人）。時間をおいて再入室してください',
  ROOM_UNAVAILABLE: 'チャットに接続できません。時間をおいて再入室してください',
  SEAT_EXPIRED: '入室の有効期限が切れました。再入室してください',
  HISTORY_UNAVAILABLE: '履歴を読み込めません。再入室してください',
  SYNC_UNAVAILABLE: '新着の受信を確認できません。再入室してください',
  RATE_LIMITED: '投稿は1秒に1件までです',
  BUSY: '処理中です。少し待ってからお試しください',
  SAVE_FAILED: '投稿を保存できませんでした',
  SAVE_UNKNOWN: '保存結果を確認できません。再送する前に履歴を確認してください',
  INTERNAL_SERVER_ERROR: 'チャットの処理に失敗しました',
} as const;

export type ChatErrorCode = keyof typeof messages;

export class ChatRequestError extends Error {
  constructor(readonly code: ChatErrorCode) {
    super(code);
  }
}

export function chatError(code: ChatErrorCode) {
  return { code, message: messages[code] };
}

export function classifyChatError(error: unknown): ChatErrorCode {
  if (error instanceof ChatRequestError) return error.code;
  if (error instanceof ChatModelError && error.code !== 'COMMIT_UNKNOWN') return error.code;
  return 'INTERNAL_SERVER_ERROR';
}
