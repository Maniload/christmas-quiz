import { useEffect, useState, type FormEvent } from 'react';
import type { PlayerState } from '../../../shared/types.ts';
import { OPTION_LETTERS, OptionCard } from '../components.tsx';
import { socket, storage, useConnected, useOnConnect } from '../socket.ts';

const TOKEN_KEY = 'quiz-token';

export function Player() {
  const [state, setState] = useState<PlayerState | null>(null);
  const [token, setToken] = useState<string | null>(() => storage.get(TOKEN_KEY));
  const [kicked, setKicked] = useState(false);
  const connected = useConnected();

  useEffect(() => {
    const onKicked = () => {
      storage.set(TOKEN_KEY, null);
      setToken(null);
      setState(null);
      setKicked(true);
    };
    socket.on('state:player', setState);
    socket.on('kicked', onKicked);
    return () => {
      socket.off('state:player', setState);
      socket.off('kicked', onKicked);
    };
  }, []);

  useOnConnect(() => {
    if (!token) return;
    socket.emit('player:resume', token, (res) => {
      if (!res.ok) {
        storage.set(TOKEN_KEY, null);
        setToken(null);
        setState(null);
      }
    });
  }, [token]);

  const joined = token && state?.me;

  return (
    <div className="player">
      {!connected && <div className="offline">Keine Verbindung – verbinde neu …</div>}
      {joined ? (
        <>
          <header className="player__head">
            <span className="player__name">{state.me!.name}</span>
            <span className="player__score">
              {state.me!.score} P · Platz {state.me!.rank}
            </span>
          </header>
          <main className="player__main">
            <PlayerContent s={state} />
          </main>
        </>
      ) : (
        <Join
          kicked={kicked}
          waiting={!!token}
          onJoined={(t) => {
            storage.set(TOKEN_KEY, t);
            setToken(t);
            setKicked(false);
          }}
        />
      )}
    </div>
  );
}

function Join({ onJoined, kicked, waiting }: { onJoined: (token: string) => void; kicked: boolean; waiting: boolean }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (waiting) return <div className="player__center">Verbinde …</div>;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    socket.emit('player:join', name, (res) => {
      setBusy(false);
      if (res.ok) onJoined(res.token);
      else setError(res.error);
    });
  };

  return (
    <form className="join" onSubmit={submit}>
      <h1 className="title">🎄 Weihnachtsquiz</h1>
      {kicked && <p className="error">Du wurdest vom Host entfernt.</p>}
      <input
        className="input"
        placeholder="Dein Name"
        value={name}
        maxLength={20}
        autoFocus
        autoComplete="nickname"
        onChange={(e) => setName(e.target.value)}
      />
      <button className="btn btn--primary btn--big" disabled={busy || !name.trim()}>
        Mitspielen
      </button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function PlayerContent({ s }: { s: PlayerState }) {
  switch (s.phase) {
    case 'lobby':
      return (
        <div className="player__center">
          <div className="big-emoji">🎅</div>
          <p>Du bist dabei! Gleich geht’s los …</p>
          <p className="muted">Schau auf den Fernseher.</p>
        </div>
      );
    case 'roundIntro':
      return (
        <div className="player__center">
          <div className="kicker">Runde {s.round!.index + 1}</div>
          <h2>{s.round!.title}</h2>
          {s.round!.subtitle && <p className="muted">{s.round!.subtitle}</p>}
        </div>
      );
    case 'question':
      return s.question!.type === 'choice' ? <ChoiceInput s={s} /> : <TextInput s={s} />;
    case 'closed':
      return (
        <div className="player__center">
          <div className="big-emoji">🔒</div>
          <p>Antworten geschlossen</p>
          <p className="muted">Deine Antwort: {answerText(s) ?? '—'}</p>
        </div>
      );
    case 'reveal': {
      const r = s.myResult!;
      return (
        <div className={`player__center result ${r.correct ? 'result--ok' : 'result--bad'}`}>
          <div className="big-emoji">{r.correct ? '🎉' : '❌'}</div>
          <h2>{r.correct ? `Richtig! +${r.points}` : 'Leider falsch'}</h2>
          <p>
            Lösung: <strong>{r.correctText}</strong>
          </p>
          {!r.correct && <p className="muted">Deine Antwort: {answerText(s) ?? '—'}</p>}
        </div>
      );
    }
    case 'scoreboard':
    case 'finished':
      return (
        <div className="player__center">
          <div className="big-emoji">{s.phase === 'finished' ? '🏆' : '📊'}</div>
          <h2>Platz {s.me!.rank}</h2>
          <p>{s.me!.score} Punkte</p>
          {s.phase === 'finished' && <p className="muted">Frohe Weihnachten! 🎄</p>}
        </div>
      );
  }
}

function answerText(s: PlayerState): string | null {
  if (s.myAnswer === null) return null;
  if (s.question?.type === 'choice') {
    const i = s.myAnswer as number;
    const o = s.question.options?.[i];
    return o ? (o.label ?? `Bild ${OPTION_LETTERS[i]}`) : null;
  }
  return String(s.myAnswer);
}

function QuestionHead({ s }: { s: PlayerState }) {
  const q = s.question!;
  return (
    <div className="pq__head">
      <span className="muted">{q.label ?? `Frage ${q.number}/${q.count}`}</span>
      <span className="muted">
        {q.points} {q.points === 1 ? 'Punkt' : 'Punkte'}
      </span>
    </div>
  );
}

function ChoiceInput({ s }: { s: PlayerState }) {
  const q = s.question!;
  const send = (i: number) => socket.emit('player:answer', { key: q.key, value: i }, () => {});
  return (
    <div className="pq">
      <QuestionHead s={s} />
      <p className="pq__prompt">{q.prompt}</p>
      <div className="pq__options">
        {q.options!.map((o, i) => (
          <OptionCard
            key={i}
            index={i}
            option={o}
            state={s.myAnswer === i ? 'selected' : s.myAnswer !== null ? 'dim' : undefined}
            onClick={() => send(i)}
          />
        ))}
      </div>
      {s.myAnswer !== null && <p className="muted center">Gespeichert – du kannst noch ändern.</p>}
    </div>
  );
}

function TextInput({ s }: { s: PlayerState }) {
  const q = s.question!;
  const saved = typeof s.myAnswer === 'string' ? s.myAnswer : '';
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState<string | null>(null);

  // New question → reset draft.
  useEffect(() => setDraft(saved), [q.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: FormEvent) => {
    e.preventDefault();
    socket.emit('player:answer', { key: q.key, value: draft }, (res) => setError(res.ok ? null : res.error));
  };

  const dirty = draft.trim() !== saved;
  return (
    <form className="pq" onSubmit={submit}>
      <QuestionHead s={s} />
      <p className="pq__prompt">{q.prompt}</p>
      <input
        className="input"
        placeholder="Deine Antwort"
        value={draft}
        maxLength={120}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => setDraft(e.target.value)}
      />
      <button className="btn btn--primary btn--big" disabled={!dirty || !draft.trim()}>
        {saved ? 'Antwort ändern' : 'Absenden'}
      </button>
      {saved && !dirty && <p className="muted center">✓ Gesendet: „{saved}“</p>}
      {error && <p className="error">{error}</p>}
    </form>
  );
}
