import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { acquireV2Client, beginV2, queryV2, rollbackV2, V2_DB_LIMITS } from './aiV2Db';
import { AiV2SaveError, selectConversationHistory } from './aiV2Model';
import { AiV2RequestDeadlineError } from './aiV2Service';

export class AiV2ConversationNotFoundError extends Error {}
export class AiV2ConversationBusyError extends Error {}
export class AiV2StateUnavailableError extends Error {}
export interface ConversationLease { conversationId: string; token: string }

async function stateTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  let client: PoolClient;
  try { client = await acquireV2Client(); } catch { throw new AiV2StateUnavailableError(); }
  let destroy = false;
  const onError = () => { destroy = true; };
  client.on('error', onError);
  try {
    await beginV2(client);
    const result = await work(client);
    await queryV2(client, 'COMMIT');
    return result;
  } catch (error) {
    if (!await rollbackV2(client)) { destroy = true; throw new AiV2StateUnavailableError(); }
    if (error instanceof AiV2ConversationNotFoundError || error instanceof AiV2ConversationBusyError || error instanceof AiV2RequestDeadlineError) throw error;
    throw new AiV2StateUnavailableError();
  } finally { client.removeListener('error', onError); client.release(destroy); }
}

export async function acquireConversationLease(conversationId: string, remainingMs: () => number): Promise<ConversationLease> {
  const token = randomUUID();
  return stateTransaction(async client => {
    const row = await queryV2(client, 'SELECT id FROM public.ai_conversations WHERE id=$1 FOR UPDATE', [conversationId]);
    if (row.rowCount === 0) throw new AiV2ConversationNotFoundError();
    const remaining = remainingMs() - V2_DB_LIMITS.leaseMarginMs;
    if (remaining <= 0) throw new AiV2RequestDeadlineError();
    const acquired = await queryV2(client, `UPDATE public.ai_conversations SET processing_token=$2,
      processing_expires_at=clock_timestamp()+($3::double precision*interval '1 millisecond')
      WHERE id=$1 AND (processing_token IS NULL OR processing_expires_at<=clock_timestamp()) RETURNING id`, [conversationId,token,remaining]);
    if (acquired.rowCount !== 1) throw new AiV2ConversationBusyError();
    return { conversationId, token };
  });
}

export async function releaseConversationLease(lease: ConversationLease): Promise<void> {
  await stateTransaction(async client => {
    // A stale process can never clear the new owner's token.
    await queryV2(client, `UPDATE public.ai_conversations SET processing_token=NULL,processing_expires_at=NULL
      WHERE id=$1 AND processing_token=$2`, [lease.conversationId,lease.token]);
  });
}

export async function readSafeConversationHistory(conversationId: string) {
  return stateTransaction(async client => {
    // Wait for an in-flight save before taking a fresh READ COMMITTED snapshot.
    // No INSERT/UPDATE/DELETE; SHARE serializes with ownership changes and saves.
    const row = await queryV2(client, 'SELECT id FROM public.ai_conversations WHERE id=$1 FOR SHARE', [conversationId]);
    if (row.rowCount === 0) return null;
    return selectConversationHistory(conversationId, client, true);
  });
}

export async function saveAdditionalTurn(lease: ConversationLease, prompt: string, response: string, canStart: () => boolean) {
  if (!canStart()) throw new AiV2RequestDeadlineError();
  let client: PoolClient;
  try { client = await acquireV2Client(); } catch { throw new AiV2SaveError('failed'); }
  let commitAttempted = false;
  let destroy = false;
  const onError = () => { destroy = true; };
  client.on('error', onError);
  try {
    if (!canStart()) throw new AiV2RequestDeadlineError();
    await beginV2(client);
    await queryV2(client, 'SELECT id FROM public.ai_conversations WHERE id=$1 FOR UPDATE', [lease.conversationId]);
    const owned = await queryV2(client, `SELECT id FROM public.ai_conversations WHERE id=$1 AND processing_token=$2
      AND processing_expires_at>clock_timestamp()`, [lease.conversationId,lease.token]);
    if (owned.rowCount !== 1 || !canStart()) throw new AiV2RequestDeadlineError();
    const inserted = await queryV2(client, `INSERT INTO public.ai_conversation_turns(conversation_id,prompt,response_text)
      SELECT id,$3,$4 FROM public.ai_conversations WHERE id=$1 AND processing_token=$2 AND processing_expires_at>clock_timestamp()
      RETURNING id,conversation_id,prompt,response_text,created_at`, [lease.conversationId,lease.token,prompt,response]);
    if (inserted.rowCount !== 1) throw new AiV2RequestDeadlineError();
    const released = await queryV2(client, `UPDATE public.ai_conversations SET processing_token=NULL,processing_expires_at=NULL
      WHERE id=$1 AND processing_token=$2 RETURNING id`, [lease.conversationId,lease.token]);
    if (released.rowCount !== 1) throw new Error('Ownership changed');
    const row = inserted.rows[0];
    const item = { id: row.id as string, conversationId: row.conversation_id as string, prompt: row.prompt as string,
      response: row.response_text as string, createdAt: (row.created_at as Date).toISOString() };
    commitAttempted = true;
    await queryV2(client, 'COMMIT');
    return item;
  } catch (error) {
    if (commitAttempted) { destroy = true; throw new AiV2SaveError('unknown'); }
    if (!await rollbackV2(client)) { destroy = true; throw new AiV2SaveError('unknown'); }
    if (error instanceof AiV2RequestDeadlineError) throw error;
    throw new AiV2SaveError('failed');
  } finally { client.removeListener('error', onError); client.release(destroy); }
}
