import type { IncomingMessage } from 'node:http';
import path from 'node:path';

export const CHAT_V2_PATH = '/socket.io/chat-v2/';
export const CHAT_V2_NAMESPACE = '/chat/v2';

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
  const hosts = new Set([...origins].map(origin => new URL(origin).host));
  return {
    isEnabled: () => running,
    allowsRequest: (req: IncomingMessage) => running && typeof req.headers.host === 'string' && hosts.has(req.headers.host),
    allowsOrigin: (req: IncomingMessage) => running && typeof req.headers.origin === 'string'
      && origins.has(req.headers.origin) && typeof req.headers.host === 'string'
      && new URL(req.headers.origin).host === req.headers.host,
    stop: () => { running = false; },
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
