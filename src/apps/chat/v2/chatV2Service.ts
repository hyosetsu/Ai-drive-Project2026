import type { ChatV2Config } from './chatV2Config';
import { ChatV2DbError, insertChatV2Room, listChatV2Rooms } from './chatV2Model';
import { hashChatV2Password } from './chatV2Security';
import { parseChatV2Room } from './chatV2Validation';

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
