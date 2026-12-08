import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';

export type AuditOperation = 'ai.entry' | 'ai.countTokens' | 'ai.generateContent' | 'db.acquire' | 'db.query';
interface Scope { run: string; request: string; sequence: number; failed: boolean; counts: Record<AuditOperation, number> }
export interface AuditEvent { event: string; run: string; request: string; boot: string; sha: string; environment: string; sequence: number; kind: string; counts: Record<AuditOperation, number> }
const context = new AsyncLocalStorage<Scope>();
const boot = randomUUID();
let pool: import('pg').Pool | undefined;
const zero = (): Scope['counts'] => ({ 'ai.entry': 0, 'ai.countTokens': 0, 'ai.generateContent': 0, 'db.acquire': 0, 'db.query': 0 });
export class AuditUnavailable extends Error { constructor() { super('Measurement unavailable'); } }
export async function persistAuditEvent(event: AuditEvent) {
  const url = process.env.AI_V2_AUDIT_DATABASE_URL;
  if (!url || new URL(url).pathname !== '/ai_v2_audit') throw new AuditUnavailable();
  if (!pool) { const { Pool } = require('pg') as typeof import('pg'); pool = new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 3000, query_timeout: 3000, statement_timeout: 2500 }); pool.on('error', () => {}); }
  // Independent database; this path deliberately does not call the V2 DB wrapper.
  await pool.query('INSERT INTO public.measurement_events(event_id,run_id,request_id,boot_id,sha,environment,sequence,kind,counts) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [event.event,event.run,event.request,event.boot,event.sha,event.environment,event.sequence,event.kind,event.counts]);
}
type Sink = (event: AuditEvent) => Promise<void>;
async function write(s: Scope, kind: string, sink: Sink) {
  try { await sink({ event: randomUUID(), run: s.run, request: s.request, boot,
    sha: process.env.VERCEL_GIT_COMMIT_SHA ?? 'local', environment: process.env.VERCEL_ENV ?? 'local',
    sequence: ++s.sequence, kind, counts: { ...s.counts } }); }
  catch { s.failed = true; throw new AuditUnavailable(); }
}
const sinks = new AsyncLocalStorage<Sink>();
export async function auditOperation(operation: AuditOperation): Promise<void> {
  const s = context.getStore(); if (!s) return;
  if (s.failed) throw new AuditUnavailable();
  s.counts[operation]++;
  await write(s, operation, sinks.getStore() ?? persistAuditEvent);
}
// Exposed for an isolated real-operation harness; no product endpoint accepts a sink.
export async function measured<T>(run: string, request: string, sink: Sink, work: () => Promise<T>): Promise<T> {
  const s: Scope = { run, request, sequence: 0, failed: false, counts: zero() };
  return sinks.run(sink, () => context.run(s, async () => {
    await write(s, 'accepted', sink);
    try { return await work(); }
    finally { await write(s, s.failed ? 'invalid' : 'finished', sink); }
  }));
}
export const aiV2AuditContext: RequestHandler = (req, res, next) => {
  const run = req.get('x-ai-v2-audit-run');
  if (!run) { next(); return; }
  const secret = process.env.AI_V2_AUDIT_TOKEN;
  const supplied = req.get('x-ai-v2-audit-token') ?? '';
  if (!secret || Buffer.byteLength(supplied) !== Buffer.byteLength(secret) || !timingSafeEqual(Buffer.from(secret), Buffer.from(supplied))
    || !/^[a-zA-Z0-9-]{1,100}$/.test(run)) { res.status(403).json({ error: 'MEASUREMENT_FORBIDDEN' }); return; }
  const request = res.locals.requestId as string;
  const s: Scope = { run, request, sequence: 0, failed: false, counts: zero() };
  context.run(s, () => {
    write(s, 'accepted', persistAuditEvent).then(() => {
      const end = res.end.bind(res);
      let ending = false;
      res.end = ((...args: unknown[]) => {
        if (ending) return res;
        ending = true;
        // Await durable final receipt before allowing the client to count this request.
        void write(s, s.failed ? 'invalid' : 'finished', persistAuditEvent).then(() => { (end as Function)(...args); }, () => {
          res.statusCode = 503; res.removeHeader('Content-Length'); res.removeHeader('ETag');
          res.setHeader('Content-Type', 'application/json');
          end(JSON.stringify({ error: 'MEASUREMENT_UNAVAILABLE' }));
        });
        return res;
      }) as typeof res.end;
      res.set('X-AI-V2-Audit-Request', request);
      next();
    }, () => { res.status(503).json({ error: 'MEASUREMENT_UNAVAILABLE' }); });
  });
};
