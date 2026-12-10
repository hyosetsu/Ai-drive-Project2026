import type { Request, Response } from 'express';
import { CHAT_MAX_PAYLOAD_BYTES } from './chatTypes';

export function sendChatError(res: Response, status: number, code: string, message: string): void {
  res.status(status).json({ success: false, error: { code, message } });
}

export function showChat(res: Response, enabled: boolean, socketPath: string): void {
  res.set('Cache-Control', 'no-store');
  res.render('chat/index', { enabled, socketPath });
}

export function showChatStatus(req: Request, res: Response, enabled: boolean): void {
  const contentLength = Number(req.headers['content-length'] ?? '0');
  if (contentLength > CHAT_MAX_PAYLOAD_BYTES) {
    res.set('Connection', 'close');
    return sendChatError(res, 413, 'REQUEST_TOO_LARGE', 'リクエストが大きすぎます');
  }

  if (contentLength > 0 || req.headers['transfer-encoding'] !== undefined) {
    res.set('Connection', 'close');
    return sendChatError(res, 400, 'INVALID_PAYLOAD', 'リクエスト本文は受け付けていません');
  }

  if (!enabled) {
    return sendChatError(res, 503, 'CHAT_DISABLED', 'チャットは現在利用できません');
  }

  res.json({ success: true, data: { enabled: true } });
}
