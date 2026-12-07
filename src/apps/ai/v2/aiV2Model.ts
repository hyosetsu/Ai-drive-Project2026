// Keep pool loading behind the enabled, validated read path. No SDK imports.
import type { Pool } from 'pg';

function getPool(): Pool {
  // The application is CommonJS. Reuse its one cached pool in tsx and dist.
  return (require('../../../../db') as { pool: Pool }).pool;
}
interface ConversationRow { id: string; title: string; created_at: Date }
interface HistoryRow {
  conversation_id: string;
  processing: boolean;
  id: string | null;
  prompt: string | null;
  response_text: string | null;
  created_at: Date | null;
}

export async function selectConversations() {
  const pool = getPool();
  const result = await pool.query<ConversationRow>(`
    SELECT id, title, created_at FROM public.ai_conversations
    ORDER BY created_at DESC, id DESC
  `);
  return result.rows.map(row => ({ id: row.id, title: row.title, createdAt: row.created_at.toISOString() }));
}

export async function selectConversationHistory(conversationId: string) {
  const pool = getPool();
  // One statement: existence, lock state and turns share one MVCC snapshot.
  // Even an expired token stays busy until TASK-V2-07 implements safe recovery.
  const result = await pool.query<HistoryRow>(`
    SELECT c.id AS conversation_id,
      (c.processing_token IS NOT NULL OR c.processing_expires_at IS NOT NULL) AS processing,
      t.id, t.prompt, t.response_text, t.created_at
    FROM public.ai_conversations c
    LEFT JOIN LATERAL (
      SELECT id, prompt, response_text, created_at
      FROM public.ai_conversation_turns
      WHERE conversation_id = c.id
      ORDER BY created_at DESC, id DESC LIMIT 20
    ) t ON TRUE
    WHERE c.id = $1
    ORDER BY t.created_at DESC, t.id DESC
  `, [conversationId]);
  if (result.rows.length === 0) return null;
  return {
    conversationId: result.rows[0].conversation_id,
    processing: result.rows[0].processing,
    items: result.rows.filter(row => row.id !== null).map(row => ({
      id: row.id!, conversationId: row.conversation_id,
      prompt: row.prompt!, response: row.response_text!, createdAt: row.created_at!.toISOString(),
    })),
  };
}
