import 'dotenv/config';
import { createServer } from 'node:http';
import express, { Request, Response } from 'express';
import path from 'path';
import { aiV2Router } from './src/apps/ai/v2/aiV2Router';
import { createChatRouter } from './src/apps/chat/chatRouter';
import { attachChat } from './src/apps/chat/chatService';
import { createChatV2Config } from './src/apps/chat/v2/chatV2Config';
import { createChatV2Router } from './src/apps/chat/v2/chatV2Router';
import { attachChatV2 } from './src/apps/chat/v2/chatV2Socket';

// A stopped V2 deployment needs neither DB configuration nor legacy app modules.
// Data routes still use the same shared pool and routers when requested.
const getPool = () => (require('./db') as typeof import('./db')).pool;

const app = express(); // Expressアプリケーションを作成
const port = Number(process.env.PORT ?? '3000');
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Invalid PORT');
}

let chatEnabled = process.env.CHAT_ENABLED === 'true';
const isChatEnabled = () => chatEnabled;
const chatV2Config = createChatV2Config();

// AI APIは既存の本文解析・静的配信より前に登録する。
app.use('/api/ai/v2', aiV2Router);
app.use('/api/ai', (req, res, next) => {
  const { aiRouter } = require('./src/apps/ai/aiRouter') as typeof import('./src/apps/ai/aiRouter');
  aiRouter(req, res, next);
});

// V2 documents and assets must bypass the cacheable generic static handler.
app.use('/ai/v2', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.get(['/ai/v2', '/ai/v2/', '/ai/v2/index.html'], (_req: Request, res: Response): void => {
  res.sendFile(path.join(process.cwd(), 'public', 'ai', 'v2', 'index.html'));
});

// TASK-06: /ai と /ai/ は静的HTMLを明示的に配信する。
// APIゲートより後、express.static より前に登録し、既存ルートに影響させない。
app.get(['/ai', '/ai/'], (_req: Request, res: Response): void => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(path.join(process.cwd(), 'public', 'ai', 'index.html'));
});

// ------------------------------
// Expressの基本設定
// ------------------------------
app.set('view engine', 'ejs'); // テンプレートエンジンにEJSを設定
app.set('views', path.join(process.cwd(), 'views')); // EJSファイルを保存するフォルダーを指定
app.use(createChatV2Router(chatV2Config));
app.use(createChatRouter(isChatEnabled));
app.use(express.urlencoded({ extended: true })); // フォームから送信されたデータを受け取れるようにする
app.use(express.static(path.join(process.cwd(), 'public'))); // CSSや画像などの静的ファイルを公開する

// ------------------------------
// ルーティング
// ------------------------------

// 「/」にアクセスされたときの処理
app.get('/', (req: Request, res: Response): void => {
  res.render('index');
});

app.get('/api/db-check', async (_req, res) => {
  try {
    const result = await getPool().query('SELECT 1 AS connection_test');
    res.json({
      status: 'ok',
      database: result.rows[0].connection_test === 1 ? 'connected' : 'error',
    });
  } catch (error) {
    console.error('DB接続確認に失敗しました', error);
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

type Product = { id: number; name: string; price: number };

// 商品一覧表示
app.get('/db-sample', async (_req, res) => {
  try {
    const result = await getPool().query<Product>(
      'SELECT id, name, price FROM products ORDER BY id'
    );
    res.render('db-sample', { products: result.rows });
  } catch (error) {
    console.error('商品一覧の取得に失敗しました', error);
    res.status(503).send('商品一覧を表示できません');
  }
});

// ------------------------------
// 新規登録機能の追加
// ------------------------------

// 1. 新規登録フォーム画面の表示
app.get('/db-sample/new', (_req, res) => {
  res.render('db-new.ejs');
});

// 2. 新規登録データの受け取りとデータベースへの保存
app.post('/db-sample', async (req, res) => {
  const { name, price } = req.body;
  try {
    // 1. 現在の最大のidを取得し、次のID（最大値 + 1）を計算する
    const maxIdResult = await getPool().query('SELECT MAX(id) as max_id FROM products');
    // テーブルが空（データが0件）の場合は 0 になるため、+1 して 1 からスタートする
    const newId = (maxIdResult.rows[0].max_id || 0) + 1;

    // 2. 採番したidを含めてデータベースに挿入する
    await getPool().query(
      'INSERT INTO products (id, name, price) VALUES ($1, $2, $3)',
      [newId, name, price]
    );
   
    res.redirect('/db-sample'); // 登録後は一覧画面へリダイレクト
  } catch (error) {
    console.error('商品の登録に失敗しました', error);
    res.status(500).send('商品の登録に失敗しました');
  }
});

// ------------------------------
// 削除機能の追加
// ------------------------------

// 3. 指定したIDのデータを削除
app.post('/db-sample/:id/delete', async (req, res) => {
  const { id } = req.params;
  try {
    await getPool().query('DELETE FROM products WHERE id = $1', [id]);
    res.redirect('/db-sample'); // 削除後は一覧画面へリダイレクト
  } catch (error) {
    console.error('商品の削除に失敗しました', error);
    res.status(500).send('商品の削除に失敗しました');
  }
});

// TODO Routerを登録
app.use((req, res, next) => {
  if (!/^\/(?:todo(?:\/|$)|api\/v1\/todos(?:\/|$))/i.test(req.path)) { next(); return; }
  const { todoRouter } = require('./src/apps/todo/todoRouter') as typeof import('./src/apps/todo/todoRouter');
  todoRouter(req, res, next);
});

// ------------------------------
// サーバー起動
// ------------------------------

const allowedOrigins = new Set(
  (process.env.CHAT_ALLOWED_ORIGINS ?? `http://localhost:${port},http://127.0.0.1:${port}`)
    .split(',').map(origin => origin.trim()).filter(Boolean),
);
const httpServer = createServer(app);
const io = attachChat(httpServer, isChatEnabled, allowedOrigins);
const stopChatV2 = attachChatV2(httpServer, app, chatV2Config);

let shuttingDown = false;
function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  chatEnabled = false;
  // Socket.IO closes both active WebSockets and its attached HTTP server.
  void Promise.all([stopChatV2(), io.close()]).catch(() => {
    console.error('Server shutdown failed');
    process.exitCode = 1;
  });
}

// Vercel owns the listener and forwards upgrades to this HTTP server.
if (!process.env.VERCEL) {
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  httpServer.listen(port, '127.0.0.1', (): void => {
    console.log(`Server started: http://localhost:${port}`);
  });
}

export default httpServer;
