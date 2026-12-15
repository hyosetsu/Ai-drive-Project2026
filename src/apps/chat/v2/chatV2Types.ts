import type { QueryResult, QueryResultRow } from 'pg';

export type ChatV2Id = string;
export type ChatV2EndReason = 'expired' | 'admin';
export type ChatV2Seat = { roomId: ChatV2Id; seatId: ChatV2Id; generation: string };
export type ChatV2Admission = ChatV2Seat & { endsAt: Date; serverNow: Date };
export type ChatV2Message = { id: string; seq: string; body: string; senderSlot: number; createdAt: Date };
export type ChatV2Snapshot = { messages: ChatV2Message[]; cursor: string; serverNow: Date };

export type ChatV2Query = <Row extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) =>
  Promise<QueryResult<Row>>;
