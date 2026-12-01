import { DatabaseError } from 'pg';
import { pool } from '../../../db';

// pg returns BIGINT as string. Keep IDs as strings to avoid precision loss.
interface AiHistoryRow {
  id: string;
  prompt: string;
  response_text: string;
  created_at: Date;
}

export interface AiHistoryItem {
  id: string;
  prompt: string;
  response: string;
  createdAt: string;
}

// Fixed SQL: do not interpolate request parameters into this query.
const SELECT_LATEST_HISTORY = `
  SELECT id, prompt, response_text, created_at
  FROM ai_qa_logs
  ORDER BY created_at DESC, id DESC
  LIMIT 20
`;

function toHistoryItem(row: AiHistoryRow): AiHistoryItem {
  return {
    id: row.id,
    prompt: row.prompt,
    response: row.response_text,
    createdAt: row.created_at.toISOString(),
  };
}

export async function selectLatestAiHistory(): Promise<AiHistoryItem[]> {
  const result = await pool.query<AiHistoryRow>(SELECT_LATEST_HISTORY);
  return result.rows.map(toHistoryItem);
}

export class AiSaveRejectedError extends Error {}

export async function insertAiHistory(prompt: string, response: string): Promise<AiHistoryItem> {
  // A connection error has no proven association with the INSERT statement.
  const client = await pool.connect();
  let connectionFailed = false;
  const onConnectionError = (): void => { connectionFailed = true; };
  client.on('error', onConnectionError);

  let row: AiHistoryRow;
  try {
    const result = await client.query<AiHistoryRow>(
      `INSERT INTO ai_qa_logs (prompt, response_text)
       VALUES ($1, $2)
       RETURNING id, prompt, response_text, created_at`,
      [prompt, response],
    );
    row = result.rows[0];
  } catch (error: unknown) {
    if (!connectionFailed && error instanceof DatabaseError && error.severity === 'ERROR' &&
        typeof error.code === 'string' && /^(22|23|42|P0)[A-Z0-9]{3}$/.test(error.code)) {
      throw new AiSaveRejectedError();
    }
    connectionFailed = true;
    throw error;
  } finally {
    client.removeListener('error', onConnectionError);
    client.release(connectionFailed);
  }
  return toHistoryItem(row);
}
