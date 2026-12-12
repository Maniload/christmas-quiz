import { useEffect, useState, type FormEvent } from 'react';
import type { HostAction, HostState } from '../../../shared/types.ts';
import { ConfirmButton } from '../components.tsx';
import { socket, storage, useConnected, useOnConnect } from '../socket.ts';

const PIN_KEY = 'quiz-host-pin';

const PHASE_LABEL: Record<HostState['phase'], string> = {
  lobby: 'Lobby',
  roundIntro: 'Rundenintro',
  question: 'Antworten offen',
  closed: 'Antworten auf TV – bewerten',
  reveal: 'Auflösung',
  scoreboard: 'Zwischenstand',
  finished: 'Ende',
};

export function Host() {
  const [state, setState] = useState<HostState | null>(null);
  const [pin, setPin] = useState<string | null>(() => storage.get(PIN_KEY));
  const [authError, setAuthError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const connected = useConnected();

  useEffect(() => {
    socket.on('state:host', setState);
    return () => {
      socket.off('state:host', setState);
    };
  }, []);

  useOnConnect(() => {
    if (pin === null) return;
    socket.emit('host:auth', pin, (res) => {
      if (!res.ok) {
        storage.set(PIN_KEY, null);
        setPin(null);
        setState(null);
        setAuthError(res.error);
      }
    });
  }, [pin]);

  const act = (action: HostAction) =>
    socket.emit('host:action', action, (res) => setError(res.ok ? null : res.error));

  if (pin === null || !state) {
    return <Login error={authError} waiting={pin !== null} onSubmit={(p) => { storage.set(PIN_KEY, p); setPin(p); }} />;
  }

  const q = state.question;
  const grading = state.phase === 'closed' || state.phase === 'reveal';
  const answeredCount = state.answers.filter((a) => a.answer !== null).length;
  const buzzer = q?.type === 'buzzer';
  const buzzing = state.buzz?.current ? state.players.find((p) => p.id === state.buzz!.current) : undefined;

  return (
    <div className="host">
      {!connected && <div className="offline">Verbindung getrennt …</div>}

      <section className="card host__status">
        <div className="host__row">
          <span className="badge">{PHASE_LABEL[state.phase]}</span>
          {state.round && (
            <span className="muted">
              R{state.round.index + 1}: {state.round.title}
              {q && ` · ${q.example ? 'Beispiel' : (q.label ?? `Frage ${q.number}/${q.count}`)}`}
            </span>
          )}
        </div>
        {buzzing && (
          <div className="host__buzz">
            <p>
              🔔 <strong>{buzzing.name}</strong> ist dran – Antwort richtig?
            </p>
            <div className="host__buzz-actions">
              <button className="btn btn--big btn--ok" onClick={() => act({ type: 'judgeBuzz', correct: true })}>
                ✓ Richtig
              </button>
              <button className="btn btn--big btn--bad" onClick={() => act({ type: 'judgeBuzz', correct: false })}>
                ✗ Falsch
              </button>
            </div>
            <button className="btn btn--small" onClick={() => act({ type: 'releaseBuzz' })}>
              Versehen – Buzzer ohne Wertung freigeben
            </button>
          </div>
        )}
        <button className="btn btn--primary btn--big" disabled={!state.canGoNext} onClick={() => act({ type: 'next' })}>
          {state.nextLabel} ▶
        </button>
        {error && <p className="error">{error}</p>}
        {state.music && (
          <button className="btn btn--small host__music" onClick={() => act({ type: 'toggleMusic' })}>
            {state.music.on ? '🎵 Hintergrundmusik an' : '🔇 Hintergrundmusik aus'}
            {state.music.on && !state.music.playing && <span className="muted"> (gerade still)</span>}
          </button>
        )}
      </section>

      {state.contentError && (
        <section className="card card--error">
          <h3>Fehler in den Inhalten</h3>
          <pre>{state.contentError}</pre>
          <button className="btn" onClick={() => act({ type: 'reloadContent' })}>
            Neu laden
          </button>
        </section>
      )}

      {q && (
        <section className="card">
          <p className="host__prompt">{q.prompt}</p>
          <p>
            Lösung: <strong className="host__solution">{state.correctText}</strong>{' '}
            <span className="muted">({q.example ? 'Beispiel, 0 P' : `${q.points} P`})</span>
          </p>
          <div className="host__row">
            {state.phase === 'closed' && (
              <button className="btn" onClick={() => act({ type: 'reopen' })}>
                🔓 Wieder öffnen
              </button>
            )}
            {state.mediaKind && state.mediaKind !== 'image' && !state.media.started && (
              <button className="btn btn--primary" onClick={() => act({ type: 'replayMedia' })}>
                ▶ {state.mediaKind === 'audio' ? 'Audio' : 'Video'} abspielen
              </button>
            )}
            {state.mediaKind && state.mediaKind !== 'image' && state.media.started && (
              <>
                {state.media.playing ? (
                  <button className="btn" onClick={() => act({ type: 'stopMedia' })}>
                    ■ Stopp
                  </button>
                ) : (
                  <button className="btn" onClick={() => act({ type: 'resumeMedia' })}>
                    ▶ Weiter
                  </button>
                )}
                <button className="btn" onClick={() => act({ type: 'replayMedia' })}>
                  ⟲ Von vorn
                </button>
              </>
            )}
          </div>

          {buzzer && state.phase === 'question' && !state.buzz?.open && !buzzing && (
            <p className="muted">Die Buzzer werden frei, sobald du den Ausschnitt startest.</p>
          )}
          <h3>
            {buzzer ? 'Buzzer' : `Antworten (${answeredCount}/${state.answers.length})`}
            {grading && <span className="muted"> – tippen zum Bewerten</span>}
          </h3>
          <ul className="answers">
            {state.answers.map((a) => (
              <li key={a.playerId}>
                <span className={`dot ${a.connected ? 'dot--on' : ''}`} />
                <span className="answers__name">{a.name}</span>
                <span className="answers__text">{a.answerText ?? <span className="muted">—</span>}</span>
                {grading ? (
                  <button
                    className={`grade ${a.correct ? 'grade--ok' : 'grade--bad'}`}
                    onClick={() => act({ type: 'setGrade', playerId: a.playerId, correct: !a.correct })}
                  >
                    {a.correct ? '✓' : '✗'}
                  </button>
                ) : (
                  !buzzer && <span className="muted">{a.answer !== null ? '✓' : '…'}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card">
        <h3>Spieler ({state.players.length})</h3>
        <ul className="players">
          {state.players.map((p) => (
            <li key={p.id}>
              <span className={`dot ${p.connected ? 'dot--on' : ''}`} />
              <span className="players__name">{p.name}</span>
              <span className="players__score">{p.score}</span>
              <button className="btn btn--small" onClick={() => act({ type: 'adjustScore', playerId: p.id, delta: -1 })}>
                −1
              </button>
              <button className="btn btn--small" onClick={() => act({ type: 'adjustScore', playerId: p.id, delta: 1 })}>
                +1
              </button>
              <ConfirmButton className="btn btn--small" confirmText="Raus?" onConfirm={() => act({ type: 'kick', playerId: p.id })}>
                ✕
              </ConfirmButton>
            </li>
          ))}
        </ul>
      </section>

      <section className="card">
        <h3>Springen zu Runde</h3>
        <div className="host__rounds">
          {state.rounds.map((r, i) => (
            <ConfirmButton key={i} className="btn" confirmText={`Zu R${i + 1}?`} onConfirm={() => act({ type: 'gotoRound', round: i })}>
              R{i + 1}: {r.title}
              {r.subtitle ? ` – ${r.subtitle}` : ''} <span className="muted">({r.questions})</span>
            </ConfirmButton>
          ))}
        </div>
      </section>

      <section className="card">
        <h3>Verwaltung</h3>
        <div className="host__row">
          <button className="btn" onClick={() => act({ type: 'reloadContent' })}>
            Inhalte neu laden
          </button>
          <ConfirmButton className="btn" confirmText="Punkte & Fortschritt löschen?" onConfirm={() => act({ type: 'resetGame' })}>
            Spiel zurücksetzen
          </ConfirmButton>
          <a className="btn" href="/screen" target="_blank" rel="noreferrer">
            TV-Ansicht öffnen
          </a>
          <button
            className="btn"
            onClick={() => {
              storage.set(PIN_KEY, null);
              location.reload();
            }}
          >
            Abmelden
          </button>
        </div>
      </section>
    </div>
  );
}

function Login({ onSubmit, error, waiting }: { onSubmit: (pin: string) => void; error: string | null; waiting: boolean }) {
  const [pin, setPin] = useState('');
  if (waiting) return <div className="player__center">Verbinde …</div>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit(pin);
  };
  return (
    <form className="join" onSubmit={submit}>
      <h1 className="title">🎅 Host</h1>
      <input
        className="input input--secret"
        type="text"
        inputMode="numeric"
        name="quiz-pin"
        placeholder="PIN"
        value={pin}
        autoFocus
        autoComplete="off"
        data-1p-ignore=""
        data-lpignore="true"
        onChange={(e) => setPin(e.target.value)}
      />
      <button className="btn btn--primary btn--big">Anmelden</button>
      {error && <p className="error">{error}</p>}
    </form>
  );
}
