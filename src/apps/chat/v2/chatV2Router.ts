import { json, Router, type Response } from 'express';
import path from 'node:path';
import { chatV2Path, isChatV2Path, type ChatV2Config } from './chatV2Config';
import { chatV2RoomErrors, runChatV2RoomRequest, type ChatV2RoomErrorCode } from './chatV2Service';

const parseRoomBody = json({ limit: '32kb', inflate: false });
const browserAssets = new Map([
  ['chatv2.js', 'chatV2.mjs'],
  ['chatv2socket.js', 'chatV2Socket.mjs'],
  ['chatv2http.js', 'chatV2Http.mjs'],
  ['chatv2state.js', 'chatV2State.mjs'],
  ['chatv2view.js', 'chatV2View.mjs'],
  ['chatv2.css', 'chatV2.css'],
]);

function roomError(res: Response, code: ChatV2RoomErrorCode) {
  const [status, message] = chatV2RoomErrors[code];
  res.status(status).json({ success: false, error: { code, message } });
}

export function createChatV2Router(config: ChatV2Config): Router {
  const router = Router();
  router.use(async (req, res, next) => {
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
    const asset = pathname.startsWith('/chat/v2/') && browserAssets.get(pathname.slice('/chat/v2/'.length));
    if (req.method === 'GET' && asset) {
      // Vercel serves public/ from its CDN before Express. Keep gated V2 assets
      // outside public/ so disabled or unlisted deployments cannot bypass us.
      res.sendFile(path.join(process.cwd(), 'assets/chat/v2', asset));
      return;
    }
    if (req.method === 'GET' && /^\/api\/chat\/v2\/status\/?$/.test(pathname)) {
      res.json({ success: true, data: { enabled: true } });
      return;
    }
    if (/^\/api\/chat\/v2\/rooms\/?$/.test(pathname) && (req.method === 'GET' || req.method === 'POST')) {
      const method = req.method;
      if (method === 'POST') {
        if (!config.allowsOrigin(req)) return roomError(res, 'ORIGIN_DENIED');
        if (!req.is('application/json')) return roomError(res, 'INVALID_INPUT');
        const parseError = await new Promise<{ type?: string } | undefined>(resolve => {
          parseRoomBody(req, res, resolve);
        });
        if (parseError) return roomError(res, parseError.type === 'entity.too.large' ? 'PAYLOAD_TOO_LARGE' : 'INVALID_INPUT');
      }
      try {
        const result = await runChatV2RoomRequest(config, method, req.body);
        if (result.code) return roomError(res, result.code);
        res.status(method === 'POST' ? 201 : 200).json({ success: true, data: result.data });
      } catch {
        roomError(res, 'INTERNAL_ERROR');
      }
      return;
    }
    if (req.method === 'GET' && pathname === '/socket.io/chat-v2/socket.io.esm.min.js') {
      // serveClient is off: this gate also protects direct client bundle requests.
      res.sendFile(path.join(path.dirname(require.resolve('socket.io/package.json')), 'client-dist/socket.io.esm.min.js'));
      return;
    }
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: '指定されたURLは存在しません' } });
  });
  return router;
}
