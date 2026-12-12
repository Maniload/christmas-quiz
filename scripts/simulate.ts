// End-to-end smoke test: one host + 3 players play through the whole quiz.
// Usage: npx tsx scripts/simulate.ts [url] [pin]
import { io, type Socket } from 'socket.io-client';
import type { ClientToServer, HostAction, HostState, PlayerState, ScreenState, ServerToClient } from '../shared/types.ts';

const URL = process.argv[2] ?? 'http://localhost:3000';
const PIN = process.argv[3] ?? '1234';
type S = Socket<ServerToClient, ClientToServer>;

const connect = () =>
  new Promise<S>((resolve) => {
    const s: S = io(URL, { transports: ['websocket'], forceNew: true });
    s.on('connect', () => resolve(s));
  });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const assert = (cond: unknown, msg: string) => {
  if (!cond) throw new Error(`❌ ${msg}`);
};

const screen = await connect();
let ss!: ScreenState;
screen.on('state:screen', (s) => (ss = s));
screen.emit('screen:hello');

const host = await connect();
let hs!: HostState;
host.on('state:host', (s) => (hs = s));
const auth = await host.emitWithAck('host:auth', PIN);
assert(auth.ok, 'host auth');
const wrong = await (await connect()).emitWithAck('host:auth', 'nope');
assert(!wrong.ok, 'wrong PIN rejected');

const act = async (a: HostAction) => {
  const r = await host.emitWithAck('host:action', a);
  assert(r.ok, `action ${a.type}: ${!r.ok && r.error}`);
  await wait(60);
};
await act({ type: 'resetGame' });

const names = ['Anna', 'Ben', 'Cleo'];
const players: { s: S; state?: PlayerState; token: string }[] = [];
for (const n of names) {
  const s = await connect();
  const p: (typeof players)[number] = { s, token: '' };
  s.on('state:player', (st) => (p.state = st));
  const r = await s.emitWithAck('player:join', n);
  if (r.ok) p.token = r.token;
  else {
    // Name exists from a previous run → reclaim
    assert(false, `join ${n}: ${r.error}`);
  }
  players.push(p);
}
const dup = await (await connect()).emitWithAck('player:join', 'anna');
assert(!dup.ok, 'duplicate name rejected while connected');
await wait(100);
assert(hs.players.length >= 3, 'host sees players');

let qCount = 0;
let expected = 0; // points Anna should have (non-example questions only)
while (hs.phase !== 'finished') {
  if (hs.phase === 'question' && hs.question!.type === 'buzzer') {
    qCount++;
    const q = hs.question!;
    const [anna, ben, cleo] = players;
    const buzz = (p: (typeof players)[number]) => p.s.emitWithAck('player:buzz', q.key);
    const typed = await anna.s.emitWithAck('player:answer', { key: q.key, value: 'x' });
    assert(!typed.ok, 'no typed answers in a buzzer round');
    if (q.media && q.media.kind !== 'image') {
      assert(!(await buzz(anna)).ok, 'buzzer locked until the clip is started');
      await act({ type: 'replayMedia' });
    }
    assert(hs.buzz?.open, 'buzzer open');
    // Ben is first and wrong, then Anna gets it.
    assert((await buzz(ben)).ok, 'Ben buzzes');
    assert(!(await buzz(anna)).ok, 'second buzz rejected');
    await wait(60);
    assert(ss.buzz?.current === hs.answers.find((a) => a.name === 'Ben')!.playerId, 'TV shows who buzzed');
    if (q.media && q.media.kind !== 'image') assert(!ss.media.playing, 'buzz stops the clip');
    await act({ type: 'judgeBuzz', correct: false });
    if (q.media && q.media.kind !== 'image') assert(ss.media.playing, 'clip continues after a wrong answer');
    assert(!(await buzz(ben)).ok, 'wrong team stays locked');
    assert((await buzz(anna)).ok, 'Anna buzzes');
    await act({ type: 'judgeBuzz', correct: true });
    assert((hs.phase as string) === 'reveal', 'right answer reveals');
    await wait(60);
    assert(anna.state?.myResult?.correct === true, `Anna correct on ${q.key}`);
    assert(ben.state?.myResult?.correct === false && ben.state.buzz?.out.length === 1, `Ben out on ${q.key}`);
    assert(cleo.state?.myResult?.correct === false, 'Cleo no points');
    assert(ss.solution?.correctText === hs.correctText, 'TV shows solution after reveal');
    assert(ss.answers?.filter((a) => a.correct).map((a) => a.name).join() === 'Anna', 'TV shows who knew it');
    if (q.example) assert(anna.state?.myResult?.points === 0, 'example gives no points');
    else expected += q.points;
    continue;
  }
  if (hs.phase === 'question') {
    qCount++;
    const q = hs.question!;
    // Anna always right, Ben wrong, Cleo silent. Picture options have no label → graded by the host below.
    const correctIdx = q.options?.findIndex((o) => o.label === hs.correctText) ?? -1;
    const hostGrades = q.type === 'text' || correctIdx < 0;
    for (const [i, p] of players.slice(0, 2).entries()) {
      const value = q.type === 'choice' ? (i === 0 ? Math.max(0, correctIdx) : (Math.max(0, correctIdx) + 1) % q.options!.length) : i === 0 ? hs.correctText! : 'Keine Ahnung';
      const r = await p.s.emitWithAck('player:answer', { key: q.key, value });
      assert(r.ok, `answer ${q.key}`);
    }
    await wait(60);
    assert(players[0].state?.myAnswer !== null, 'player sees own answer');
    assert(!('correctText' in (players[0].state ?? {})), 'player state has no solution');
    await act({ type: 'next' }); // close
    assert((hs.phase as string) === 'closed', 'closed');
    assert(ss.answers?.some((a) => a.name === 'Anna' && a.answer !== null), 'TV shows answers after closing');
    assert(!ss.solution && ss.answers!.every((a) => a.correct === undefined), 'TV hides solution before reveal');
    // late answer rejected
    const late = await players[2].s.emitWithAck('player:answer', { key: q.key, value: 0 });
    assert(!late.ok, 'late answer rejected');
    if (hostGrades) {
      await act({ type: 'setGrade', playerId: hs.answers.find((a) => a.name === 'Anna')!.playerId, correct: true });
      await act({ type: 'setGrade', playerId: hs.answers.find((a) => a.name === 'Ben')!.playerId, correct: false });
    }
    assert(ss.answers!.every((a) => a.correct === undefined), 'grading does not leak to TV before reveal');
    await act({ type: 'next' }); // reveal
    assert(players[0].state?.myResult?.correct === true, `Anna correct on ${q.key}`);
    assert(players[1].state?.myResult?.correct === false, `Ben wrong on ${q.key}`);
    assert(ss.solution?.correctText === hs.correctText, 'TV shows solution after reveal');
    if (q.example) assert(players[0].state?.myResult?.points === 0, 'example gives no points');
    else expected += q.points;
    continue;
  }
  await act({ type: 'next' });
}

const anna = hs.players.find((p) => p.name === 'Anna')!;
const ben = hs.players.find((p) => p.name === 'Ben')!;
console.log(`Fragen gespielt: ${qCount}, erwartet für Anna: ${expected} P`, hs.players.map((p) => `${p.name}=${p.score}`).join(' '));
assert(ben.score === 0, 'Ben has 0');
assert(anna.score === expected, `Anna scored only on non-example questions (${anna.score} vs ${expected})`);

// Reconnect with token
players[0].s.disconnect();
const again = await connect();
const res = await again.emitWithAck('player:resume', players[0].token);
assert(res.ok, 'resume with token');

// No time limit: question stays open until the host closes it; host can re-open.
await act({ type: 'gotoRound', round: 0 });
await act({ type: 'next' });
const key = hs.question!.key;
await wait(1500);
assert((hs.phase as string) === 'question', 'question stays open without timer');
await act({ type: 'next' });
assert((hs.phase as string) === 'closed', 'host closes question');
const lateTry = await again.emitWithAck('player:answer', { key, value: 0 });
assert(!lateTry.ok, 'answer rejected while closed');
await act({ type: 'reopen' });
assert((hs.phase as string) === 'question', 'reopen works');
const afterReopen = await again.emitWithAck('player:answer', { key, value: 0 });
assert(afterReopen.ok, 'answer accepted after reopen');
await act({ type: 'resetGame' });

// Background music (if configured): plays in a round without audio/video, the host can switch it off.
if (ss.music) {
  assert(!ss.music.playing, 'no music in the lobby');
  await act({ type: 'gotoRound', round: 0 });
  assert(ss.music.playing, 'music in round 1 (no audio/video)');
  await act({ type: 'toggleMusic' });
  assert(!ss.music.playing && hs.music?.on === false, 'host switches music off');
  await act({ type: 'toggleMusic' });
  await act({ type: 'gotoRound', round: 1 });
  assert(!ss.music.playing, 'no music in a round with audio');
  await act({ type: 'resetGame' });
}

console.log('✅ Alle Checks bestanden');
process.exit(0);
