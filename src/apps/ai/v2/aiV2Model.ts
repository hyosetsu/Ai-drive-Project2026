// Keep pool loading behind the enabled, validated read path. No SDK imports.
import type { Pool } from 'pg';
import { AiV2RequestDeadlineError } from './aiV2Service';

function getPool(): Pool {
  // The application is CommonJS. Reuse its one cached pool in tsx and dist.
  return (require('../../../../db') as { pool: Pool }).pool;
}
interface ConversationRow { id: string; title: string; created_at: Date }
interface TurnRow { id: string; conversation_id: string; prompt: string; response_text: string; created_at: Date }
export interface ContextTurn { id: string; conversationId: string; prompt: string; response: string }

export async function selectConversationContext(conversationId: string): Promise<ContextTurn[]> {
  const result = await getPool().query<TurnRow>(`
    SELECT id, conversation_id, prompt, response_text, created_at
    FROM public.ai_conversation_turns
    WHERE conversation_id = $1
    ORDER BY created_at DESC, id DESC LIMIT 5
  `, [conversationId]);
  // Reverse the DB order, never re-sort dates after losing timestamp precision.
  return [...result.rows].reverse().map(row => ({
    id: row.id, conversationId: row.conversation_id, prompt: row.prompt, response: row.response_text,
  }));
}

export class AiV2SaveError extends Error {
  constructor(public readonly kind: 'failed' | 'unknown') { super(kind); }
}

export async function insertInitialConversation(prompt: string, response: string, title: string, canStart: () => boolean) {
  if (!canStart()) throw new AiV2RequestDeadlineError();
  let client;
  try { client = await getPool().connect(); }
  catch { throw new AiV2SaveError('failed'); }
  let began = false;
  let commitAttempted = false;
  let destroy = false;
  const onError = () => { destroy = true; };
  client.on('error', onError);
  try {
    if (!canStart()) throw new AiV2RequestDeadlineError();
    began = true;
    await client.query('BEGIN');
    // No new INSERT after the deadline, including time spent acquiring a connection.
    if (!canStart()) throw new AiV2RequestDeadlineError();
    const conversation = await client.query<ConversationRow>(`
      INSERT INTO public.ai_conversations (title) VALUES ($1)
      RETURNING id, title, created_at
    `, [title]);
    if (conversation.rowCount !== 1) throw new Error('Unexpected conversation row count');
    const c = conversation.rows[0];
    const turn = await client.query<TurnRow>(`
      INSERT INTO public.ai_conversation_turns (conversation_id, prompt, response_text)
      VALUES ($1, $2, $3) RETURNING id, conversation_id, prompt, response_text, created_at
    `, [c.id, prompt, response]);
    if (turn.rowCount !== 1) throw new Error('Unexpected turn row count');
    const t = turn.rows[0];
    const result = {
      conversation: { id: c.id, title: c.title, createdAt: c.created_at.toISOString() },
      item: { id: t.id, conversationId: t.conversation_id, prompt: t.prompt, response: t.response_text, createdAt: t.created_at.toISOString() },
    };
    // Once persistence starts in time, atomic completion beyond the deadline is allowed.
    commitAttempted = true;
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (commitAttempted) { destroy = true; throw new AiV2SaveError('unknown'); }
    if (began) {
      try { await client.query('ROLLBACK'); }
      catch { destroy = true; throw new AiV2SaveError('unknown'); }
    }
    if (error instanceof AiV2RequestDeadlineError) throw error;
    throw new AiV2SaveError('failed');
  } finally {
    client.removeListener('error', onError);
    client.release(destroy);
  }
}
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
