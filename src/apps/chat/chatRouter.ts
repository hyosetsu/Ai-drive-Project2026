import { Router, type ErrorRequestHandler } from 'express';
import { sendChatError, showChat, showChatStatus } from './chatController';

export function createChatRouter(isEnabled: () => boolean, socketPath: string): Router {
  const router = Router();
  router.get('/chat', (_req, res) => showChat(res, isEnabled(), socketPath));
  router.use('/api/chat', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/api/chat/status', (req, res) => showChatStatus(req, res, isEnabled()));
  router.use('/api/chat', (_req, res) => {
    sendChatError(res, 404, 'NOT_FOUND', '指定されたURLは存在しません');
  });

  const handleError: ErrorRequestHandler = (err, req, res, next) => {
    const isChatApi = /^\/api\/chat(?:\/|$)/i.test(req.path);
    if (res.headersSent || (!isChatApi && !/^\/chat\/?$/i.test(req.path))) {
      return next(err);
    }

    console.error('chat HTTP error', { code: 'INTERNAL_SERVER_ERROR' });
    if (isChatApi) {
      return sendChatError(res, 500, 'INTERNAL_SERVER_ERROR', 'チャットの処理に失敗しました');
    }
    res.status(500).type('html').send('<!doctype html><html lang="ja"><meta charset="utf-8"><title>チャット</title><p>チャットを表示できません</p></html>');
  };
  router.use(handleError);

  return router;
}
