import type { ChatV2Config } from './chatV2Config';
import { ChatV2DbError, ChatV2SeatError, insertChatV2Room, joinChatV2Seat, listChatV2Rooms, readChatV2JoinHash, resumeChatV2Seat, saveChatV2Message } from './chatV2Model';
import { hashChatV2Password, hashChatV2Source, hashChatV2Token, verifyChatV2Password } from './chatV2Security';
import { parseChatV2Admission, parseChatV2Message, parseChatV2Room } from './chatV2Validation';
import type { ChatV2Seat } from './chatV2Types';
export { inspectChatV2Room, manageChatV2Room } from './chatV2Model';

export const chatV2RoomErrors = {
  INVALID_INPUT: [400, 'ルーム名・パスワード・維持時間を確認してください'],
  PAYLOAD_TOO_LARGE: [413, '入力データが大きすぎます'],
  ORIGIN_DENIED: [403, 'この接続元からは作成できません'],
  ROOM_LIMIT: [409, '開催中のルームは5部屋までです'],
  ROOM_NAME_EXISTS: [409, '開催中の同名ルームがあります'],
  DB_UNAVAILABLE: [503, '現在ルーム情報を取得・保存できません'],
  BUSY: [503, '混み合っています。時間をおいてお試しください'],
  RESULT_UNKNOWN: [503, '作成結果を確認できません。ルーム一覧を再取得してください'],
  INTERNAL_ERROR: [500, 'ルーム処理に失敗しました'],
} as const;

export type ChatV2RoomErrorCode = keyof typeof chatV2RoomErrors;

export async function runChatV2RoomRequest(config: ChatV2Config, method: 'GET' | 'POST', body?: unknown) {
  if (method === 'GET') {
    try { return { data: await listChatV2Rooms(config) }; }
    catch { return { code: 'DB_UNAVAILABLE' } as const; }
  }

  const input = parseChatV2Room(body);
  if (!input) return { code: 'INVALID_INPUT' } as const;
  const hash = await hashChatV2Password(input.password);
  if (!hash) return { code: 'BUSY' } as const;
  try {
    return await insertChatV2Room(config, input.name, hash, input.durationMinutes);
  } catch (error) {
    if (error instanceof ChatV2DbError && error.code === 'COMMIT_UNKNOWN') return { code: 'RESULT_UNKNOWN' } as const;
    return { code: 'DB_UNAVAILABLE' } as const;
  }
}

export const chatV2SeatMessages = {
  INVALID_INPUT: '入力内容を確認してください',
  ROOM_NOT_FOUND: 'ルームが見つかりません',
  ROOM_ENDED: 'ルームは終了しました',
  ROOM_FULL: 'ルームは満席です',
  RATE_LIMITED: '試行回数の上限に達しました。時間をおいてお試しください',
  PASSWORD_MISMATCH: 'パスワードが一致しません',
  ALREADY_JOINED: '入室済みです。接続が切れた場合は復帰してください',
  SEAT_INVALID: '入室資格が無効です',
  STALE_CONNECTION: '新しい接続で入室資格が使用されています',
  NOT_JOINED: '入室してください',
  CHAT_V2_DISABLED: 'チャットV2は現在利用できません',
  BUSY: '混み合っています。時間をおいてお試しください',
  DB_UNAVAILABLE: '現在入室情報を確認できません',
  RESULT_UNKNOWN: '操作結果を確認できません。入室資格を使って確認してください',
} as const;

export type ChatV2SeatCode = keyof typeof chatV2SeatMessages;

export function chatV2SeatFailure(error: unknown): ChatV2SeatCode {
  if (error instanceof ChatV2SeatError) return error.code;
  if (error instanceof ChatV2DbError && error.code === 'COMMIT_UNKNOWN') return 'RESULT_UNKNOWN';
  return 'DB_UNAVAILABLE';
}

export async function admitChatV2Seat(config: ChatV2Config, action: 'join' | 'resume', payload: unknown, address?: string) {
  const input = parseChatV2Admission(payload, action);
  if (!input) return { code: 'INVALID_INPUT' } as const;
  const token = hashChatV2Token(input.token);
  if (input.password === undefined) return { seat: await resumeChatV2Seat(config, input.roomId, token) };
  const source = hashChatV2Source(config.sourceKey(), address);
  const hash = await readChatV2JoinHash(config, input.roomId, source);
  const matches = await verifyChatV2Password(input.password, hash);
  if (matches === null) return { code: 'BUSY' } as const;
  const seat = await joinChatV2Seat(config, input.roomId, token, source, hash, matches);
  return seat ? { seat } : { code: 'PASSWORD_MISMATCH' } as const;
}

export async function postChatV2Message(config: ChatV2Config, seat: ChatV2Seat, payload: unknown) {
  const body = parseChatV2Message(payload);
  if (!body) return { code: 'INVALID_INPUT' } as const;
  return { message: await saveChatV2Message(config, seat, body) };
}
