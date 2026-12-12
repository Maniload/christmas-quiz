import { motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { MediaControl, MediaView, MusicView, OptionView } from '../../shared/types.ts';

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

/** Seconds to fade the sound in on every start, and out at the end of a clip or when stopped. */
const FADE_IN = 0.5;
const FADE_OUT = 1;

/**
 * Volume envelope of one audio/video element: fades in whenever it starts, fades out over the
 * last second before the clip's end, and fades out (then pauses) when stopped.
 */
class Fader {
  end?: number;
  // A timer, not requestAnimationFrame: that stops in a hidden tab or covered window, and the sound would stay silent.
  private timer = 0;
  private playStart = 0;
  private stopStart: number | null = null;
  private onStopped: (() => void) | null = null;
  private active = false;

  constructor(private el: HTMLMediaElement) {}

  get stopping() {
    return this.stopStart !== null;
  }

  play() {
    this.stopStart = null;
    this.onStopped = null;
    this.playStart = performance.now();
    this.active = true;
    this.el.volume = 0;
    this.el.play().catch((e) => console.warn('Wiedergabe blockiert:', e));
    this.loop();
  }

  /** Fades out, then pauses and calls `then`. */
  stop(then?: () => void) {
    if (!this.active || this.el.paused) {
      this.finish();
      then?.();
      return;
    }
    this.stopStart ??= performance.now();
    this.onStopped = then ?? null;
  }

  /** Cancels a running fade-out (and what was to happen after it); the sound comes back. */
  cancelStop() {
    this.stopStart = null;
    this.onStopped = null;
  }

  dispose() {
    clearInterval(this.timer);
    this.active = false;
  }

  private finish() {
    clearInterval(this.timer);
    this.active = false;
    this.stopStart = null;
    this.el.pause();
  }

  private loop() {
    clearInterval(this.timer);
    const tick = () => {
      const { el } = this;
      const now = performance.now();
      const end = this.end ?? el.duration;
      const fadeIn = (now - this.playStart) / 1000 / FADE_IN;
      const fadeEnd = Number.isFinite(end) ? (end - el.currentTime) / FADE_OUT : 1;
      const fadeStop = this.stopStart === null ? 1 : 1 - (now - this.stopStart) / 1000 / FADE_OUT;
      el.volume = Math.max(0, Math.min(1, fadeIn, fadeEnd, fadeStop));
      if (fadeStop <= 0 || (this.end !== undefined && el.currentTime >= this.end) || el.ended) {
        const then = this.onStopped;
        this.onStopped = null;
        this.finish();
        then?.();
        return;
      }
    };
    this.timer = window.setInterval(tick, 30);
  }
}

/** Off-screen place where a removed audio/video keeps playing while it fades out. */
function fadeOutHolder() {
  let holder = document.getElementById('media-fadeout');
  if (!holder) {
    holder = document.createElement('div');
    holder.id = 'media-fadeout';
    holder.setAttribute('aria-hidden', 'true');
    Object.assign(holder.style, { position: 'fixed', left: '-10px', top: '0', width: '1px', height: '1px', overflow: 'hidden', opacity: '0', pointerEvents: 'none' });
    document.body.appendChild(holder);
  }
  return holder;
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
  const [playing, setPlaying] = useState(false);

  // `layout`: when the space around changes (answers appear), the picture shrinks/grows smoothly.
  if (media.kind === 'image') return <motion.img layout className="media media--image" src={media.url} alt="" />;
  const element = (
    <MediaElement key={`${media.kind}:${media.url}`} media={media} control={control} onPlayingChange={setPlaying} />
  );
  if (media.kind === 'video' || !visualizer) return element;
  return (
    <div className={`media media--audio ${playing ? 'is-playing' : ''}`}>
      {element}
      <div className="equalizer" aria-hidden>
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} style={{ animationDelay: `${i * 0.13}s` }} />
        ))}
      </div>
    </div>
  );
}

function MediaElement({
  media,
  control,
  onPlayingChange,
}: {
  media: MediaView;
  control: MediaControl;
  onPlayingChange: (playing: boolean) => void;
}) {
  const ref = useRef<HTMLMediaElement | null>(null);
  const wrapper = useRef<HTMLSpanElement | null>(null);
  const fader = useRef<Fader | null>(null);
  const lastNonce = useRef<number | null>(null);

  // A layout effect, so the cleanup runs before React takes the element out of the page.
  useLayoutEffect(() => {
    const el = ref.current!;
    const f = (fader.current ??= new Fader(el));
    // React's StrictMode (dev) unmounts and mounts again right away. Media that started at once
    // (the solution's video) was then just moved away to fade out: take it back and keep playing.
    if (el.parentNode !== wrapper.current) {
      wrapper.current!.appendChild(el);
      f.cancelStop();
    }
    return () => {
      if (el.paused) return f.dispose();
      // Still playing when the screen changes: let it fade out instead of cutting it off.
      fadeOutHolder().appendChild(el);
      f.stop(() => {
        el.remove();
        el.removeAttribute('src');
        el.load();
      });
    };
  }, []);

  useEffect(() => {
    const f = fader.current!;
    const el = ref.current!;
    f.end = media.end;
    if (control.playing) {
      const restart = lastNonce.current !== control.nonce;
      if (restart) {
        lastNonce.current = control.nonce;
        el.currentTime = media.start ?? 0;
      }
      if (restart || el.paused || f.stopping) f.play();
    } else {
      // Waiting for the host: already at the clip's start, so a video shows its first picture.
      if (lastNonce.current !== control.nonce) {
        lastNonce.current = control.nonce;
        el.currentTime = media.start ?? 0;
      }
      f.stop();
    }
  }, [control.nonce, control.playing, media.start, media.end]);

  const common = {
    src: media.url,
    preload: 'auto' as const,
    onPlay: () => onPlayingChange(true),
    onPause: () => onPlayingChange(false),
    onEnded: () => onPlayingChange(false),
  };
  // The wrapper (display: contents) is what React removes, so the element itself can be moved away to fade out.
  return (
    <span ref={wrapper} style={{ display: 'contents' }}>
      {media.kind === 'video' ? (
        <motion.video layout className="media media--video" ref={(el) => (ref.current = el)} playsInline {...common} />
      ) : (
        <audio ref={(el) => (ref.current = el)} {...common} />
      )}
    </span>
  );
}

/**
 * Seamless loop with Web Audio: an <audio loop> leaves a small gap when it jumps back to the start.
 * Fades in/out when started/stopped and continues where it was stopped.
 */
class LoopPlayer {
  volume = 1;
  private ctx = new AudioContext();
  private gain = this.ctx.createGain();
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0; // context time at which the track's position 0 was (or would have been) played
  private offset = 0; // position where it was stopped
  private playing = false;
  private stopTimer = 0;

  constructor(url: string) {
    this.gain.gain.value = 0;
    this.gain.connect(this.ctx.destination);
    fetch(url)
      .then((r) => r.arrayBuffer())
      .then((data) => this.ctx.decodeAudioData(data))
      .then((buffer) => {
        this.buffer = buffer;
        if (this.playing) this.start();
      })
      .catch((e) => console.warn('Hintergrundmusik nicht ladbar:', e));
  }

  set(playing: boolean, volume: number) {
    this.volume = volume;
    if (playing) this.start();
    else if (this.playing) this.stop();
    this.playing = playing;
  }

  dispose() {
    clearTimeout(this.stopTimer);
    this.source?.stop();
    this.ctx.close();
  }

  private ramp(to: number, seconds: number) {
    const g = this.gain.gain;
    const now = this.ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(to, now + seconds);
  }

  private start() {
    if (!this.buffer) return; // starts once loaded
    clearTimeout(this.stopTimer);
    this.ctx.resume().catch(() => {});
    if (!this.source) {
      // (a source still fading out is simply faded in again)
      const src = this.ctx.createBufferSource();
      src.buffer = this.buffer;
      src.loop = true;
      src.connect(this.gain);
      src.start(0, this.offset);
      this.startedAt = this.ctx.currentTime - this.offset;
      this.source = src;
    }
    this.ramp(this.volume, FADE_IN);
  }

  private stop() {
    if (!this.source) return;
    this.ramp(0, FADE_OUT);
    clearTimeout(this.stopTimer);
    this.stopTimer = window.setTimeout(() => {
      if (!this.source || !this.buffer) return;
      this.offset = (this.ctx.currentTime - this.startedAt) % this.buffer.duration;
      this.source.stop();
      this.source.disconnect();
      this.source = null;
    }, FADE_OUT * 1000 + 50);
  }
}

/** Quiet looping background music on the TV. */
export function BackgroundMusic({ music }: { music: MusicView }) {
  const player = useRef<LoopPlayer | null>(null);

  useEffect(() => {
    const p = new LoopPlayer(music.url);
    player.current = p;
    return () => p.dispose();
  }, [music.url]);

  useEffect(() => {
    player.current!.set(music.playing, music.volume);
  }, [music.url, music.playing, music.volume]);

  return null;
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
