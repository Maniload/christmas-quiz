import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import type { Ack, ClientToServer, HostAction, ServerToClient } from '../shared/types.ts';
import { loadQuiz } from './content.ts';
import { Game } from './game.ts';

const PORT = Number(process.env.PORT ?? 3000);
const HOST_PIN = process.env.HOST_PIN ?? '';
const CONTENT_DIR = path.resolve(process.env.CONTENT_DIR ?? 'content');
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? 'data');
const CLIENT_DIR = path.resolve(process.env.CLIENT_DIR ?? 'dist/client');

if (!HOST_PIN) console.warn('⚠️  HOST_PIN ist nicht gesetzt – Host-Login ist ohne PIN möglich!');

type IO = Server<ClientToServer, ServerToClient>;
type ClientSocket = Socket<ClientToServer, ServerToClient, object, { playerId?: string; host?: boolean }>;

let media = new Map<string, string>();
const game = new Game(path.join(DATA_DIR, 'state.json'));

function reloadContent() {
  try {
    const loaded = loadQuiz(CONTENT_DIR);
    media = loaded.media;
    game.setQuiz(loaded.quiz);
    const qCount = loaded.quiz.rounds.reduce((n, r) => n + r.questions.length, 0);
    console.log(`Quiz geladen: ${loaded.quiz.rounds.length} Runden, ${qCount} Fragen.`);
  } catch (e) {
    const msg = (e as Error).message;
    console.error(msg);
    game.setContentError(msg);
  }
}

reloadContent();
game.restore();

// ------------------------------------------------------------------ HTTP

const app = express();
app.disable('x-powered-by');

app.get('/m/:id', (req, res) => {
  const file = media.get(req.params.id);
  if (!file) return res.sendStatus(404);
  res.sendFile(file, { maxAge: '1h' });
});

if (fs.existsSync(CLIENT_DIR)) {
  app.use(express.static(CLIENT_DIR, { index: false }));
  app.get('*', (_req, res) => res.sendFile(path.join(CLIENT_DIR, 'index.html')));
}

const server = http.createServer(app);
const io: IO = new Server(server, { pingInterval: 10000, pingTimeout: 8000 });

// ------------------------------------------------------------------ realtime

function broadcast() {
  io.to('screen').emit('state:screen', game.screenState());
  io.to('host').emit('state:host', game.hostState());
  for (const id of game.playerIds()) io.to(`player:${id}`).emit('state:player', game.playerState(id));
}
game.onChange = broadcast;

/** Socket.IO acks are optional on the wire — guard against clients not sending one. */
function reply<T extends object>(cb: unknown, res: Ack<T>) {
  if (typeof cb === 'function') cb(res);
}
const fail = (cb: unknown, e: unknown) => reply(cb, { ok: false, error: e instanceof Error ? e.message : String(e) });

function attachPlayer(socket: ClientSocket, playerId: string) {
  if (socket.data.playerId === playerId) return;
  if (socket.data.playerId) {
    socket.leave(`player:${socket.data.playerId}`);
    game.disconnect(socket.data.playerId);
  }
  socket.data.playerId = playerId;
  socket.join(`player:${playerId}`);
  game.connect(playerId); // triggers broadcast incl. this socket
}

io.on('connection', (socket: ClientSocket) => {
  socket.on('screen:hello', () => {
    socket.join('screen');
    socket.emit('state:screen', game.screenState());
  });

  socket.on('host:auth', (pin, cb) => {
    if (HOST_PIN && String(pin) !== HOST_PIN) return fail(cb, 'Falsche PIN.');
    socket.data.host = true;
    socket.join('host');
    reply(cb, { ok: true });
    socket.emit('state:host', game.hostState());
  });

  socket.on('host:action', async (action: HostAction, cb) => {
    if (!socket.data.host) return fail(cb, 'Nicht angemeldet.');
    try {
      if (action?.type === 'reloadContent') {
        reloadContent();
      } else {
        const { kicked } = game.handle(action);
        if (kicked) {
          io.to(`player:${kicked}`).emit('kicked');
          io.in(`player:${kicked}`).disconnectSockets(true);
        }
      }
      reply(cb, { ok: true });
    } catch (e) {
      fail(cb, e);
    }
  });

  socket.on('player:join', (name, cb) => {
    try {
      const p = game.join(name);
      attachPlayer(socket, p.id);
      reply(cb, { ok: true, token: p.token });
    } catch (e) {
      fail(cb, e);
    }
  });

  socket.on('player:resume', (token, cb) => {
    const p = typeof token === 'string' ? game.byToken(token) : undefined;
    if (!p) return fail(cb, 'Unbekannt');
    attachPlayer(socket, p.id);
    reply(cb, { ok: true });
  });

  socket.on('player:answer', (data, cb) => {
    try {
      if (!socket.data.playerId) throw new Error('Nicht beigetreten.');
      game.answer(socket.data.playerId, String(data?.key), data?.value);
      reply(cb, { ok: true });
    } catch (e) {
      fail(cb, e);
    }
  });

  socket.on('player:buzz', (key, cb) => {
    try {
      if (!socket.data.playerId) throw new Error('Nicht beigetreten.');
      game.buzz(socket.data.playerId, String(key));
      reply(cb, { ok: true });
    } catch (e) {
      fail(cb, e);
    }
  });

  socket.on('disconnect', () => {
    if (socket.data.playerId) game.disconnect(socket.data.playerId);
  });
});

server.listen(PORT, () => console.log(`🎄 Quiz-Server läuft auf http://localhost:${PORT}`));

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    game.saveNow();
    process.exit(0);
  });
}
