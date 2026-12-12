// Test bots: join N fake players that answer randomly when a question opens.
// Usage: npx tsx scripts/bots.ts [url] [count]
import { io, type Socket } from 'socket.io-client';
import type { ClientToServer, PlayerState, ServerToClient } from '../shared/types.ts';

const URL = process.argv[2] ?? 'http://localhost:3000';
const COUNT = Number(process.argv[3] ?? 5);
const NAMES = ['Rudolph', 'Elfriede', 'Knecht R.', 'Schneeflocke', 'Lebkuchen', 'Glühwein', 'Christkind', 'Nussknacker'];
const GUESSES = ['Frankreich', 'Keine Ahnung', 'Japan', 'Spanisch', 'Harry Potter', 'Kevin', 'Dobby', 'Hedwig'];

for (let i = 0; i < COUNT; i++) {
  const s: Socket<ServerToClient, ClientToServer> = io(URL, { transports: ['websocket'], forceNew: true });
  const name = NAMES[i % NAMES.length];
  let answered = '';
  s.on('connect', () =>
    s.emit('player:join', name, (r) => !r.ok && console.log(`${name}: ${r.error}`)),
  );
  s.on('state:player', (st: PlayerState) => {
    const q = st.question;
    if (st.phase !== 'question' || !q || answered === q.key) return;
    if (q.type === 'buzzer') {
      // waits until the buzzer is free, then buzzes after a moment (often too late – that's fine)
      if (!st.buzz?.open) return;
      answered = q.key;
      setTimeout(() => s.emit('player:buzz', q.key, () => {}), 1000 + Math.random() * 4000);
      return;
    }
    answered = q.key;
    const delay = 1000 + Math.random() * 6000;
    setTimeout(() => {
      const value =
        q.type === 'choice'
          ? Math.floor(Math.random() * q.options!.length)
          : GUESSES[Math.floor(Math.random() * GUESSES.length)];
      s.emit('player:answer', { key: q.key, value }, () => {});
    }, delay);
  });
}
console.log(`${COUNT} Bots verbunden mit ${URL} (Strg+C zum Beenden)`);
