import { motion, MotionConfig, type Transition } from 'motion/react';
import { QRCodeSVG } from 'qrcode.react';
import { useEffect, useState, type ReactNode } from 'react';
import type { PlayerSummary, ScreenState } from '../../../shared/types.ts';
import { BackgroundMusic, MediaPlayer, OptionCard, Snow } from '../components.tsx';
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
        <p className="hint">Klicken für Ton &amp; Vollbild</p>
      </div>
    );
  }

  return (
    <div className={`screen screen--${state?.phase ?? 'loading'}`}>
      <Snow />
      {!connected && <div className="offline">Verbindung getrennt – verbinde neu …</div>}
      {state?.music && <BackgroundMusic key={state.music.url} music={state.music} />}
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
      return <QuestionScreen key={s.question!.key} s={s} />;
    case 'scoreboard':
      return (
        <div className="screen__center">
          <div className="kicker">Zwischenstand</div>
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
          {s.players.map((p) => (
            <motion.span
              key={p.id}
              layout
              initial={{ opacity: 0, scale: 0.6 }}
              animate={{ opacity: 1, scale: 1 }}
              className={`chip chip--big ${p.connected ? '' : 'chip--off'}`}
            >
              {p.name}
            </motion.span>
          ))}
        </div>
      </div>
      <div className="lobby__qr">
        <QRCodeSVG value={joinUrl} size={512} marginSize={2} style={{ width: '100%', height: 'auto' }} />
      </div>
    </div>
  );
}

/** Movement of elements to their new place (badges flying to the answers, content re-centering). */
const MOVE: Transition = { type: 'spring', stiffness: 170, damping: 26 };
const FADE_IN = { initial: { opacity: 0 }, animate: { opacity: 1 } };
/** New content waits until what's already there has moved out of the way. */
const FADE_IN_LATE = { ...FADE_IN, transition: { opacity: { duration: 0.3, delay: 0.3 } } };

function QuestionScreen({ s }: { s: ScreenState }) {
  const q = s.question!;
  const { answers, solution, buzz } = s;
  // With the solution, its own media (e.g. the music video) replaces the question's.
  const media = solution?.media ?? q.media;
  // Audio with answer options plays invisibly, so the options get the whole space.
  const hiddenAudio = media?.kind === 'audio' && q.type === 'choice';
  const hasMedia = !!media && !hiddenAudio;
  // A solution picture or video gets the left side, the answers move to the right of it.
  const split = !!solution?.media && solution.media.kind !== 'audio';
  const imageOptions = q.options?.some((o) => o.image);

  // Buzzer question: the player answering, and with the solution those who knew it.
  const buzzing = buzz?.current ? s.players.find((p) => p.id === buzz.current) : undefined;
  const winners = q.type === 'buzzer' && solution ? (answers ?? []).filter((a) => a.correct) : [];
  useBuzzSound(buzz?.current ?? null);

  // Once closed, a player's badge moves from the bar to their answer. Players without an
  // answer to a choice question have no option to go to, so they stay in the bar.
  const placed = new Set(
    q.type === 'buzzer'
      ? [...(buzzing ? [buzzing.id] : []), ...winners.map((w) => w.playerId)]
      : (answers ?? []).filter((a) => q.type === 'text' || a.choice !== undefined).map((a) => a.playerId),
  );
  const barOrder = new Map(s.players.map((p, i) => [p.id, i]));
  const badge = (playerId: string, content: ReactNode, className = '') => (
    <PlayerBadge key={playerId} id={`${q.key}:${playerId}`} delay={0.08 * (barOrder.get(playerId) ?? 0)} className={className}>
      {content}
    </PlayerBadge>
  );

  return (
    <MotionConfig transition={MOVE} reducedMotion="user">
      <motion.div className="qscreen" {...FADE_IN}>
        <div className="qscreen__main">
          <motion.h1 layout="position" className={`qscreen__prompt ${q.prompt.length > 110 ? 'qscreen__prompt--long' : ''}`}>
            {q.prompt}
          </motion.h1>

          <div className={`qscreen__body ${hasMedia ? 'has-media' : ''} ${split ? 'is-split' : ''}`}>
            {media && hiddenAudio && <MediaPlayer key={media.url} media={media} control={s.media} visualizer={false} />}
            {media && !hiddenAudio && (
              <motion.div layout="position" className="qscreen__media">
                <MediaPlayer key={media.url} media={media} control={s.media} />
              </motion.div>
            )}

            {q.type === 'choice' && (
              <motion.div
                layout="position"
                className={`options ${imageOptions ? 'options--images' : ''} options--n${q.options!.length} ${answers ? 'has-answers' : ''}`}
              >
                {q.options!.map((o, i) => (
                  <OptionCard
                    key={i}
                    index={i}
                    option={o}
                    state={solution ? (solution.correctIndex === i ? 'correct' : 'wrong') : undefined}
                    pickers={(answers ?? []).filter((r) => r.choice === i).map((r) => badge(r.playerId, r.name))}
                    caption={solution?.optionLabels?.[i]}
                  />
                ))}
              </motion.div>
            )}

            {q.type === 'buzzer' && (buzzing || solution) && (
              <motion.div layout="position" className="textreveal buzzstage">
                {solution && (
                  <motion.div layout="position" className="textreveal__answer" {...FADE_IN_LATE}>
                    {solution.correctText}
                  </motion.div>
                )}
                {buzzing && (
                  <div className="buzzstage__row">
                    {badge(buzzing.id, buzzing.name, 'chip--buzz')}
                    <motion.span {...FADE_IN_LATE}>ist dran!</motion.span>
                  </div>
                )}
                {winners.map((w) => (
                  <div key={w.playerId} className="buzzstage__row is-correct">
                    {badge(w.playerId, w.name, 'chip--buzz')}
                    <motion.span {...FADE_IN_LATE}>hat’s gewusst!</motion.span>
                  </div>
                ))}
              </motion.div>
            )}

            {q.type === 'text' && answers && (
              <motion.div layout="position" className="textreveal">
                {solution && (
                  <motion.div layout="position" className="textreveal__answer" {...FADE_IN_LATE}>
                    {solution.correctText}
                  </motion.div>
                )}
                <ul className={`textreveal__list ${answers.length > 4 ? 'textreveal__list--cols' : ''}`}>
                  {answers.map((r) => (
                    <motion.li
                      key={r.playerId}
                      layout="position"
                      className={r.correct === undefined ? '' : r.correct ? 'is-correct' : 'is-wrong'}
                    >
                      {/* The row fades in late, but not the badge: it is visible while it flies in. */}
                      <motion.span className="textreveal__bg" {...FADE_IN_LATE} />
                      {badge(r.playerId, r.name)}
                      <motion.span className="textreveal__given" {...FADE_IN_LATE}>
                        {r.answer ?? '—'}
                      </motion.span>
                    </motion.li>
                  ))}
                </ul>
              </motion.div>
            )}
          </div>
        </div>

        {/* Always rendered (with a reserved height), so the content doesn't shift when badges leave it. */}
        <footer className="answered">
          <div className="chips">
            {s.players
              .filter((p) => !placed.has(p.id))
              .map((p) =>
                buzz?.out.includes(p.id)
                  ? badge(p.id, p.name, 'chip--out')
                  : badge(p.id, `${p.answered ? '✓ ' : ''}${p.name}`, p.answered ? 'chip--done' : ''),
              )}
          </div>
        </footer>
      </motion.div>
    </MotionConfig>
  );
}

/** A short bell on the TV when someone buzzes (generated, no sound file needed). */
function useBuzzSound(current: string | null) {
  useEffect(() => {
    if (!current) return;
    try {
      const ctx = new AudioContext();
      const now = ctx.currentTime;
      for (const [freq, gain] of [
        [1046.5, 0.35],
        [1568, 0.18],
        [2093, 0.08],
      ] as const) {
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.frequency.value = freq;
        env.gain.setValueAtTime(0, now);
        env.gain.linearRampToValueAtTime(gain, now + 0.01);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 1.4);
        osc.connect(env).connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 1.5);
      }
      setTimeout(() => ctx.close(), 2000);
    } catch {
      // no sound, no problem
    }
  }, [current]);
}

/** A player's badge. Rendered with the same layoutId in the bar and at the answer, so it flies over. */
function PlayerBadge({ id, delay, className, children }: { id: string; delay: number; className: string; children: ReactNode }) {
  return (
    <motion.span layoutId={id} className={`chip ${className}`} transition={{ ...MOVE, delay }}>
      {children}
    </motion.span>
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
