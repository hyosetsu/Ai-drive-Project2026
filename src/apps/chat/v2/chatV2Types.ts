import type { QueryResult, QueryResultRow } from 'pg';

export type ChatV2Id = string;

export type ChatV2Query = <Row extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]) =>
  Promise<QueryResult<Row>>;
