import { createInterface } from 'node:readline/promises';
import { CHAT_V2_DATABASE, createChatV2Config } from '../src/apps/chat/v2/chatV2Config';
import { chatV2SeatFailure, inspectChatV2Room, manageChatV2Room } from '../src/apps/chat/v2/chatV2Service';
import { isChatV2RoomId } from '../src/apps/chat/v2/chatV2Validation';

async function main() {
  const [action, roomId, ...extra] = process.argv.slice(2);
  if ((action !== 'end' && action !== 'delete') || !isChatV2RoomId(roomId) || extra.length) {
    throw new Error('使い方: chat-v2-admin.ts <end|delete> <roomId>');
  }
  if (process.env.VERCEL || process.env.VERCEL_ENV !== undefined || process.env.NODE_ENV === 'production') {
    throw new Error('管理CLIはローカル検証環境専用です');
  }
  const credentials = process.env.CHAT_V2_ADMIN_DATABASE_URL;
  let url: URL | undefined;
  try { if (credentials) url = new URL(credentials); } catch { /* Never print connection details. */ }
  if (!url || !['postgresql:', 'postgres:'].includes(url.protocol) || !url.username || !url.password
    || url.hostname !== process.env.CHAT_V2_ADMIN_DB_HOST || url.hostname.includes('-pooler')
    || url.pathname !== `/${CHAT_V2_DATABASE}`) {
    throw new Error('隔離DBの管理用接続先と直接接続ホストを確認してください');
  }
  const config = createChatV2Config({
    NODE_ENV: 'development', CHAT_V2_ENABLED: 'true', CHAT_V2_ALLOWED_ORIGINS: 'http://127.0.0.1:3000',
    CHAT_V2_DATABASE_URL: credentials,
  });
  try {
    const target = await inspectChatV2Room(config, roomId, CHAT_V2_DATABASE);
    console.log(JSON.stringify({ database: target.database, roomId, name: target.name, open: target.open }));
    if (action === 'delete') {
      if (target.open) throw new Error('開催中のルームは削除できません');
      const terminal = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const confirmation = `delete ${target.database}/${roomId}`;
        const input = await terminal.question(`削除するには「${confirmation}」と入力してください。\n`);
        if (input !== confirmation) throw new Error('削除を中止しました');
      } finally {
        terminal.close();
      }
    }
    const result = await manageChatV2Room(config, roomId, CHAT_V2_DATABASE, action);
    if (result.code) throw new Error('開催中のルームは削除できません');
    console.log(JSON.stringify(result));
  } finally {
    await config.stop();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error && !('code' in error) ? error.message : chatV2SeatFailure(error);
  console.error(message);
  process.exitCode = 1;
});
