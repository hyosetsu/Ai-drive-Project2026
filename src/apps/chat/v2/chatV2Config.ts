import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { Pool, PoolConfig } from 'pg';

export const CHAT_V2_PATH = '/socket.io/chat-v2/';
export const CHAT_V2_NAMESPACE = '/chat/v2';
export const CHAT_V2_DATABASE = 'chat_v2_development';

function databaseOptions(value: string | undefined): PoolConfig {
  try {
    const url = new URL(value ?? '');
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username
      || !url.password || decodeURIComponent(url.pathname) !== `/${CHAT_V2_DATABASE}`) {
      throw new Error();
    }
    // Passing individual fields prevents URL parameters from overriding TLS or the target database.
    return {
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: Number(url.port || 5432),
      database: CHAT_V2_DATABASE,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      ssl: { rejectUnauthorized: true },
      enableChannelBinding: true,
      max: 1,
      connectionTimeoutMillis: 3000,
      idleTimeoutMillis: 10000,
    };
  } catch {
    throw new Error('CHAT_V2_DATABASE_URL must identify the isolated chat_v2_development database');
  }
}

export function createChatV2Config(env: NodeJS.ProcessEnv = process.env) {
  const origins = new Set<string>();
  const previewHosts = new Set((env.CHAT_V2_ALLOWED_PREVIEW_HOSTS ?? '').split(',').map(v => v.trim()).filter(Boolean));
  const deploymentHosts = new Set([env.VERCEL_URL, env.VERCEL_BRANCH_URL].filter(Boolean));
  const vercel = Boolean(env.VERCEL) || env.VERCEL_ENV !== undefined;
  const local = !vercel && (!env.NODE_ENV || ['development', 'test'].includes(env.NODE_ENV));
  for (const value of (env.CHAT_V2_ALLOWED_ORIGINS ?? '').split(',').map(v => v.trim()).filter(Boolean)) {
    try {
      const url = new URL(value);
      if (url.origin !== value || url.username || url.password) continue;
      if (local && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) origins.add(value);
      if (vercel && env.VERCEL_ENV === 'preview' && url.protocol === 'https:' && previewHosts.has(url.host)
        && deploymentHosts.has(url.host)) origins.add(value);
    } catch { /* Invalid settings never broaden access. */ }
  }
  let running = env.CHAT_V2_ENABLED === 'true' && origins.size > 0 && (local || (vercel && env.VERCEL_ENV === 'preview'));
  let pool: Pool | undefined;
  let poolClosing: Promise<void> | undefined;
  const hosts = new Set([...origins].map(origin => new URL(origin).host));
  return {
    isEnabled: () => running,
    // Preview client-IP header trust is verified separately in TASK-09.
    sourceAddress: (req: IncomingMessage) => local ? req.socket.remoteAddress : undefined,
    allowsRequest: (req: IncomingMessage) => running && typeof req.headers.host === 'string' && hosts.has(req.headers.host),
    allowsOrigin: (req: IncomingMessage) => running && typeof req.headers.origin === 'string'
      && origins.has(req.headers.origin) && typeof req.headers.host === 'string'
      && new URL(req.headers.origin).host === req.headers.host,
    sourceKey: (): Buffer => {
      if (!running) throw new Error('Chat V2 is disabled');
      const key = env.CHAT_V2_SOURCE_KEY ?? '';
      if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error('CHAT_V2_SOURCE_KEY must contain 64 hex characters');
      return Buffer.from(key, 'hex');
    },
    databasePool: (): Pool => {
      if (!running) throw new Error('Chat V2 is disabled');
      if (!pool) {
        const options = databaseOptions(env.CHAT_V2_DATABASE_URL);
        const { Pool } = require('pg') as typeof import('pg');
        pool = new Pool(options);
        pool.on('error', () => { console.error('Chat V2 idle DB connection lost'); });
      }
      return pool;
    },
    stop: (): Promise<void> => {
      running = false;
      poolClosing ??= pool?.end();
      return poolClosing ?? Promise.resolve();
    },
  };
}

export type ChatV2Config = ReturnType<typeof createChatV2Config>;

// Decode before classifying so encoded/case variants cannot reach generic static.
export function chatV2Path(raw: string): string {
  let pathname = raw.split('?')[0];
  try { pathname = decodeURIComponent(pathname); } catch { /* No matching asset can be served. */ }
  return path.posix.normalize(pathname.replace(/\\/g, '/')).toLowerCase();
}

export function isChatV2Path(raw: string): boolean {
  return /^\/(?:chat\/v2|api\/chat\/v2|socket\.io\/chat-v2)(?:\/|$)/.test(chatV2Path(raw));
}
