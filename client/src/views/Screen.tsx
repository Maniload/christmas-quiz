import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState } from 'react';
import type { PlayerSummary, ScreenState } from '../../../shared/types.ts';
import { MediaPlayer, OptionCard, Snow } from '../components.tsx';
import { socket, useConnected, useOnConnect } from '../socket.ts';

export function Screen() {
  const [state, setState] = useState<ScreenState | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const connected = useConnected();

  useEffect(() => {
    socket.on('state:screen', setState);
    return () => {
      socket.off('state:screen', setState);
    };
  }, []);
  useOnConnect(() => socket.emit('screen:hello'));

  if (!unlocked) {
    return (
      <div
        className="screen screen--center"
        onClick={() => {
          setUnlocked(true);
          document.documentElement.requestFullscreen?.().catch(() => {});
        }}
      >
        <Snow />
        <h1 className="title">🎄 {state?.title ?? 'Weihnachtsquiz'}</h1>
        <p className="hint">Klicken, um zu starten (aktiviert Ton &amp; Vollbild)</p>
      </div>
    );
  }

  return (
    <div className={`screen screen--${state?.phase ?? 'loading'}`}>
      <Snow />
      {!connected && <div className="offline">Verbindung getrennt – verbinde neu …</div>}
      {state && <ScreenContent s={state} />}
    </div>
  );
}

function ScreenContent({ s }: { s: ScreenState }) {
  switch (s.phase) {
    case 'lobby':
      return <Lobby s={s} />;
    case 'roundIntro':
      return (
        <div className="screen__center">
          <div className="kicker">
            Runde {s.round!.index + 1} von {s.round!.total}
          </div>
          <h1 className="title title--huge">{s.round!.title}</h1>
          {s.round!.subtitle && <h2 className="subtitle">{s.round!.subtitle}</h2>}
          {s.round!.intro && <p className="intro">{s.round!.intro}</p>}
        </div>
      );
    case 'question':
    case 'closed':
    case 'reveal':
      return <QuestionScreen s={s} />;
    case 'scoreboard':
      return (
        <div className="screen__center">
          <div className="kicker">Zwischenstand nach {s.round?.title}</div>
          <Ranking players={s.players} />
        </div>
      );
    case 'finished':
      return <Finale players={s.players} />;
  }
}

function Lobby({ s }: { s: ScreenState }) {
  const joinUrl = `${window.location.origin}/play`;
  return (
    <div className="lobby">
      <div className="lobby__left">
        <h1 className="title title--huge">🎄 {s.title}</h1>
        <p className="lobby__join">
          Mitspielen: <strong>{joinUrl.replace(/^https?:\/\//, '')}</strong>
        </p>
        <div className="chips">
          {s.players.length === 0 && <span className="muted">Noch niemand da …</span>}
          {s.players.map((p) => (
            <span key={p.id} className={`chip chip--big ${p.connected ? '' : 'chip--off'}`}>
              {p.name}
            </span>
          ))}
        </div>
      </div>
      <div className="lobby__qr">
        <QRCodeSVG value={joinUrl} size={512} marginSize={2} style={{ width: '100%', height: 'auto' }} />
      </div>
    </div>
  );
}

function QuestionScreen({ s }: { s: ScreenState }) {
  const q = s.question!;
  const reveal = s.reveal;
  // Audio with answer options plays invisibly, so the options get the whole space.
  const hiddenAudio = q.media?.kind === 'audio' && q.type === 'choice';
  const hasMedia = !!q.media && !hiddenAudio;
  const imageOptions = q.options?.some((o) => o.image);

  return (
    <div className="qscreen">
      <header className="qscreen__head">
        <span>{s.round?.title}</span>
        <span>
          {q.label ?? `Frage ${q.number} / ${q.count}`} · {q.points} {q.points === 1 ? 'Punkt' : 'Punkte'}
        </span>
      </header>

      <h1 className="qscreen__prompt">{q.prompt}</h1>

      <div className={`qscreen__body ${hasMedia ? 'has-media' : ''}`}>
        {q.media && hiddenAudio && <MediaPlayer media={q.media} control={s.media} visualizer={false} />}
        {q.media && !hiddenAudio && (
          <div className="qscreen__media">
            <MediaPlayer media={q.media} control={s.media} />
          </div>
        )}

        {q.type === 'choice' && (
          <div className={`options ${imageOptions ? 'options--images' : ''} options--n${q.options!.length}`}>
            {q.options!.map((o, i) => (
              <OptionCard
                key={i}
                index={i}
                option={o}
                state={reveal ? (reveal.correctIndex === i ? 'correct' : 'wrong') : undefined}
                pickers={reveal?.results.filter((r) => r.choice === i).map((r) => r.name)}
                caption={reveal?.correctIndex === i ? reveal.correctText : undefined}
              />
            ))}
          </div>
        )}

        {q.type === 'text' && reveal && (
          <div className="textreveal">
            <div className="textreveal__answer">
              <span className="muted">Richtig:</span> {reveal.correctText}
            </div>
            <ul className="textreveal__list">
              {reveal.results.map((r) => (
                <li key={r.playerId} className={r.correct ? 'is-correct' : 'is-wrong'}>
                  <span className="textreveal__name">{r.name}</span>
                  <span className="textreveal__given">{r.answer ?? '—'}</span>
                  <span className="textreveal__mark">{r.correct ? `✓ +${r.points}` : '✗'}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {q.type === 'text' && !reveal && !hasMedia && (
          <div className="screen__center">
            <p className="hint">✍️ Antwort auf dem Handy eintippen</p>
          </div>
        )}
      </div>

      {!reveal && <AnsweredBar players={s.players} closed={s.phase === 'closed'} />}
    </div>
  );
}

function AnsweredBar({ players, closed }: { players: PlayerSummary[]; closed: boolean }) {
  const done = players.filter((p) => p.answered).length;
  return (
    <footer className="answered">
      <span className="answered__count">
        {closed ? '🔒 Antworten geschlossen' : `${done} / ${players.length} haben geantwortet`}
      </span>
      <div className="chips">
        {players.map((p) => (
          <span key={p.id} className={`chip ${p.answered ? 'chip--done' : ''}`}>
            {p.answered ? '✓ ' : ''}
            {p.name}
          </span>
        ))}
      </div>
    </footer>
  );
}

function Ranking({ players }: { players: PlayerSummary[] }) {
  const max = Math.max(1, ...players.map((p) => p.score));
  return (
    <ol className="ranking">
      {players.map((p, i) => {
        const rank = 1 + players.filter((x) => x.score > p.score).length;
        return (
          <li key={p.id} style={{ animationDelay: `${(players.length - i) * 0.15}s` }}>
            <span className="ranking__pos">{rank}.</span>
            <span className="ranking__name">{p.name}</span>
            <span className="ranking__bar">
              <span style={{ width: `${(p.score / max) * 100}%` }} />
            </span>
            <span className="ranking__score">{p.score}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Finale({ players }: { players: PlayerSummary[] }) {
  // Podium by score tiers: players with equal scores share a step, nobody's step stays empty.
  const tiers = [...new Set(players.map((p) => p.score))].sort((a, b) => b - a);
  const tierOf = (p: PlayerSummary) => tiers.indexOf(p.score) + 1;
  const podium = [2, 1, 3].map((place) => ({ place, group: players.filter((p) => tierOf(p) === place) }));
  const rest = players.filter((p) => tierOf(p) > 3);
  return (
    <div className="screen__center">
      <h1 className="title">🏆 Endergebnis</h1>
      <div className="podium">
        {podium.map(({ place, group }) => (
          <div key={place} className={`podium__place podium__place--${place} ${group.length ? '' : 'is-empty'}`}>
            <div className="podium__names">{group.map((p) => p.name).join(' & ')}</div>
            <div className="podium__block">
              <span>{place}</span>
              {group.length > 0 && <small>{group[0].score} P</small>}
            </div>
          </div>
        ))}
      </div>
      {rest.length > 0 && (
        <p className="podium__rest">{rest.map((p) => `${tierOf(p)}. ${p.name} (${p.score} P)`).join(' · ')}</p>
      )}
    </div>
  );
}
