import { motion } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MediaControl, MediaView, OptionView } from '../../shared/types.ts';

export const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

/**
 * One answer option. Text options are paper cards with a letter "bauble";
 * options with an image are rendered as polaroid photos (letter only, plus an optional caption).
 */
export function OptionCard({
  index,
  option,
  state,
  pickers,
  caption,
  onClick,
}: {
  index: number;
  option: OptionView;
  state?: 'correct' | 'wrong' | 'selected' | 'dim';
  /** Badges of the players who picked this option (TV). When given, the row is always rendered so its height is reserved. */
  pickers?: ReactNode[];
  /** Text shown when the option has none of its own, e.g. the names under the photos once the solution is shown. */
  caption?: string;
  onClick?: () => void;
}) {
  const className = `answer ${option.image ? 'answer--photo' : ''} ${state ? `is-${state}` : ''}`;
  const text = option.label ?? caption;
  const content = (
    <>
      {option.image && <img src={option.image} alt="" className="answer__img" />}
      <span className="answer__row">
        <span className="answer__letter">{OPTION_LETTERS[index]}</span>
        {text && <span className="answer__text">{text}</span>}
      </span>
      {pickers && <span className="answer__pickers">{pickers}</span>}
    </>
  );
  return onClick ? (
    <button type="button" className={className} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}

/**
 * Plays/pauses audio & video according to the server's media control. Only used on the TV.
 * With `visualizer={false}` audio plays without anything visible (the answer options take the space).
 */
export function MediaPlayer({
  media,
  control,
  visualizer = true,
}: {
  media: MediaView;
  control: MediaControl;
  visualizer?: boolean;
}) {
  const ref = useRef<HTMLMediaElement | null>(null);
  const lastNonce = useRef<number | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || media.kind === 'image') return;
    if (control.playing) {
      if (lastNonce.current !== control.nonce) {
        lastNonce.current = control.nonce;
        el.currentTime = media.start ?? 0;
      }
      el.play().catch((e) => console.warn('Wiedergabe blockiert:', e));
    } else {
      el.pause();
    }
  }, [control.nonce, control.playing, media.url, media.kind, media.start]);

  const onTimeUpdate = () => {
    const el = ref.current;
    if (el && media.end !== undefined && el.currentTime >= media.end) el.pause();
  };

  const common = {
    src: media.url,
    preload: 'auto' as const,
    onTimeUpdate,
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onEnded: () => setPlaying(false),
  };

  // `layout`: when the space around changes (answers appear), the picture shrinks/grows smoothly.
  if (media.kind === 'image') return <motion.img layout className="media media--image" src={media.url} alt="" />;
  if (media.kind === 'video') {
    return (
      <motion.video layout className="media media--video" ref={(el) => (ref.current = el)} playsInline {...common} />
    );
  }
  const audio = <audio ref={(el) => (ref.current = el)} {...common} />;
  if (!visualizer) return audio;
  return (
    <div className={`media media--audio ${playing ? 'is-playing' : ''}`}>
      {audio}
      <div className="equalizer" aria-hidden>
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} style={{ animationDelay: `${i * 0.13}s` }} />
        ))}
      </div>
    </div>
  );
}

/** Two-step button for destructive actions (no browser confirm dialogs). */
export function ConfirmButton({
  onConfirm,
  children,
  className = '',
  confirmText = 'Wirklich?',
}: {
  onConfirm: () => void;
  children: ReactNode;
  className?: string;
  confirmText?: string;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      className={`${className} ${armed ? 'btn--danger' : ''}`}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? confirmText : children}
    </button>
  );
}

export function Snow() {
  const flakes = useRef(
    Array.from({ length: 40 }, () => ({
      left: Math.random() * 100,
      size: 3 + Math.random() * 6,
      duration: 8 + Math.random() * 12,
      delay: -Math.random() * 20,
      opacity: 0.3 + Math.random() * 0.5,
    })),
  );
  return (
    <div className="snow" aria-hidden>
      {flakes.current.map((f, i) => (
        <span
          key={i}
          style={{
            left: `${f.left}%`,
            width: f.size,
            height: f.size,
            opacity: f.opacity,
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
          }}
        />
      ))}
    </div>
  );
}
