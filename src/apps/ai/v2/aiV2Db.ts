import { auditOperation } from './aiV2Audit';
import type { Pool, PoolClient, QueryResultRow, QueryResult, QueryConfig } from 'pg';

export const V2_DB_LIMITS = { connectionMs: 3000, statementMs: 3000, lockMs: 1000, driverMs: 4000, idleTransactionMs: 5000, leaseMarginMs: 250 } as const;

export function getV2Pool(): Pool { return (require('../../../../db') as { pool: Pool }).pool; }

export async function acquireV2Client(): Promise<PoolClient> {
  await auditOperation('db.acquire');
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { settled = true; reject(new Error('V2 connection wait exceeded')); }, V2_DB_LIMITS.connectionMs);
    Promise.resolve().then(() => getV2Pool().connect()).then(client => {
      if (settled) { try { client.release(); } catch { /* already unusable */ } return; }
      settled = true; clearTimeout(timer); resolve(client);
    }, () => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error('V2 connection unavailable')); } });
  });
}

export async function queryV2<T extends QueryResultRow = QueryResultRow>(client: PoolClient, text: string, values: unknown[] = []): Promise<QueryResult<T>> {
  const config: QueryConfig & { query_timeout: number } = { text, values, query_timeout: V2_DB_LIMITS.driverMs };
  await auditOperation('db.query');
  return client.query<T>(config);
}

export async function beginV2(client: PoolClient, readOnly = false) {
  await queryV2(client, readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
  await queryV2(client, `SELECT set_config('statement_timeout',$1,true), set_config('lock_timeout',$2,true),
    set_config('idle_in_transaction_session_timeout',$3,true)`,
  [String(V2_DB_LIMITS.statementMs), String(V2_DB_LIMITS.lockMs), String(V2_DB_LIMITS.idleTransactionMs)]);
}

export async function rollbackV2(client: PoolClient): Promise<boolean> {
  try { await queryV2(client, 'ROLLBACK'); return true; } catch { return false; }
}

export async function readV2<T extends QueryResultRow>(text: string, values: unknown[] = []) {
  const client = await acquireV2Client();
  let destroy = false;
  const onError = () => { destroy = true; };
  client.on('error', onError);
  try {
    await beginV2(client, true);
    const result = await queryV2<T>(client, text, values);
    await queryV2(client, 'COMMIT');
    return result;
  } catch {
    destroy = true;
    await rollbackV2(client);
    throw new Error('V2 read unavailable');
  } finally { client.removeListener('error', onError); client.release(destroy); }
}
