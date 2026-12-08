import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { sendAiV2Error } from './aiV2Error';

export const aiV2RequestContext: RequestHandler = (_req, res, next) => {
  res.locals.requestId = randomUUID();
  res.set('Cache-Control', 'no-store');
  next();
};

export const aiV2DemoGate: RequestHandler = (req, res, next) => {
  const peer = req.socket.remoteAddress;
  const allowed = process.env.NODE_ENV === 'development'
    && process.env.VERCEL_ENV === undefined
    && process.env.AI_V2_DEMO_ENABLED === 'true'
    && (peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1');
  // DEC-V2-11: local only. Preview flags, branch names and forwarded headers
  // cannot enable Preview; V1 keeps its separate gate unchanged.
  if (!allowed) {
    sendAiV2Error(res, 503, 'DEMO_DISABLED', req.method === 'POST' ? 'not_saved' : undefined);
    return;
  }
  next();
};

export const aiV2EncodingGuard: RequestHandler = (req, res, next) => {
  const encoding = req.headers['content-encoding'];
  if (encoding !== undefined && encoding.toLowerCase() !== 'identity') {
    sendAiV2Error(res, 415, 'UNSUPPORTED_CONTENT_ENCODING', req.method === 'POST' ? 'not_saved' : undefined);
    return;
  }
  next();
};

export const aiV2ContentTypeGuard: RequestHandler = (req, res, next) => {
  if (req.method === 'POST' && !req.is('application/json')) {
    sendAiV2Error(res, 400, 'INVALID_BODY', 'not_saved');
    return;
  }
  next();
};
