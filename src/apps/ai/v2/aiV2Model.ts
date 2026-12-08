// Keep pool loading behind the enabled, validated read path. No SDK imports.
import type { PoolClient } from 'pg';
import { acquireV2Client, beginV2, queryV2, readV2 } from './aiV2Db';
import { AiV2RequestDeadlineError } from './aiV2Service';

interface ConversationRow { id: string; title: string; created_at: Date }
interface TurnRow { id: string; conversation_id: string; prompt: string; response_text: string; created_at: Date }
export interface ContextTurn { id: string; conversationId: string; prompt: string; response: string }

export async function selectConversationContext(conversationId: string): Promise<ContextTurn[]> {
  const result = await readV2<TurnRow>(`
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
  try { client = await acquireV2Client(); }
  catch { throw new AiV2SaveError('failed'); }
  let began = false;
  let commitAttempted = false;
  let destroy = false;
  const onError = () => { destroy = true; };
  client.on('error', onError);
  try {
    if (!canStart()) throw new AiV2RequestDeadlineError();
    began = true;
    await beginV2(client);
    // No new INSERT after the deadline, including time spent acquiring a connection.
    if (!canStart()) throw new AiV2RequestDeadlineError();
    const conversation = await queryV2<ConversationRow>(client,`
      INSERT INTO public.ai_conversations (title) VALUES ($1)
      RETURNING id, title, created_at
    `, [title]);
    if (conversation.rowCount !== 1) throw new Error('Unexpected conversation row count');
    const c = conversation.rows[0];
    const turn = await queryV2<TurnRow>(client,`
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
    await queryV2(client, 'COMMIT');
    return result;
  } catch (error) {
    if (commitAttempted) { destroy = true; throw new AiV2SaveError('unknown'); }
    if (began) {
      try { await queryV2(client, 'ROLLBACK'); }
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
  const result = await readV2<ConversationRow>(`
    SELECT id, title, created_at FROM public.ai_conversations
    ORDER BY created_at DESC, id DESC
  `);
  return result.rows.map(row => ({ id: row.id, title: row.title, createdAt: row.created_at.toISOString() }));
}

export async function selectConversationHistory(conversationId: string, client?: PoolClient, safeExpiry = false) {
  // One statement: existence, lock state and turns share one MVCC snapshot.
  // Only a caller holding the SHARE guard may interpret an expired lease as idle.
  const execute = client ? (text: string, values: unknown[]) => queryV2<HistoryRow>(client, text, values) : readV2<HistoryRow>;
  const result = await execute(`
    SELECT c.id AS conversation_id,
      (c.processing_token IS NOT NULL OR c.processing_expires_at IS NOT NULL)${safeExpiry ? ' AND c.processing_expires_at>clock_timestamp()' : ''} AS processing,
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
