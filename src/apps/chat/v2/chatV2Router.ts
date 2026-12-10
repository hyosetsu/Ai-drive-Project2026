import { Router } from 'express';
import path from 'node:path';
import { chatV2Path, isChatV2Path, type ChatV2Config } from './chatV2Config';

export function createChatV2Router(config: ChatV2Config): Router {
  const router = Router();
  router.use((req, res, next) => {
    if (!isChatV2Path(req.url)) return next();
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    });
    if (!config.allowsRequest(req)) {
      res.status(503).json({ success: false, error: { code: 'CHAT_V2_DISABLED', message: 'チャットV2は現在利用できません' } });
      return;
    }
    const pathname = chatV2Path(req.url);
    if (req.method === 'GET' && /^\/chat\/v2\/?$/.test(pathname)) {
      res.render('chat/v2/index');
      return;
    }
    if (req.method === 'GET' && pathname === '/chat/v2/chatv2socket.js') {
      // Vercel serves public/ from its CDN before Express. Keep gated V2 assets
      // outside public/ so disabled or unlisted deployments cannot bypass us.
      res.sendFile(path.join(process.cwd(), 'assets/chat/v2/chatV2Socket.mjs'));
      return;
    }
    if (req.method === 'GET' && /^\/api\/chat\/v2\/status\/?$/.test(pathname)) {
      res.json({ success: true, data: { enabled: true } });
      return;
    }
    if (req.method === 'GET' && pathname === '/socket.io/chat-v2/socket.io.esm.min.js') {
      // serveClient is off: this gate also protects direct client bundle requests.
      res.sendFile(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.esm.min.js'));
      return;
    }
    // TASK-01 is the transport foundation. UI and business APIs follow in later tasks.
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '指定されたURLは存在しません' } });
  });
  return router;
}
