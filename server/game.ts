// Game state machine. The server is the single source of truth; clients only render views.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  HostAction,
  HostState,
  MediaControl,
  Phase,
  PlayerState,
  PlayerSummary,
  AnswerEntry,
  BuzzView,
  QuestionView,
  RoundView,
  ScreenState,
} from '../shared/types.ts';
import type { Question, Quiz } from './content.ts';

interface Player {
  id: string;
  token: string;
  name: string;
  adjust: number; // manual score corrections by host
  sockets: number; // live connections (not persisted)
}

type AnswerValue = number | string;

interface Persisted {
  phase: Phase;
  roundIndex: number;
  questionIndex: number;
  players: Omit<Player, 'sockets'>[];
  answers: Record<string, Record<string, AnswerValue>>;
  grading: Record<string, Record<string, boolean>>;
  revealed: string[];
  buzz?: { current: string | null; out: string[] };
  musicOn?: boolean;
}

const EMPTY_QUIZ: Quiz = { title: 'Weihnachtsquiz', rounds: [] };

export class Game {
  quiz: Quiz = EMPTY_QUIZ;
  contentError: string | null = null;

  private phase: Phase = 'lobby';
  private roundIndex = 0;
  private questionIndex = 0;
  private players: Player[] = [];
  private answers: Record<string, Record<string, AnswerValue>> = {};
  private grading: Record<string, Record<string, boolean>> = {};
  private revealed = new Set<string>();
  private media: MediaControl = { nonce: 0, playing: false, started: false };
  // Buzzer question: who is answering right now, and who already answered wrong.
  private buzzCurrent: string | null = null;
  private buzzOut: string[] = [];
  /** The buzz stopped the clip: it continues when the answer was wrong. */
  private buzzResume = false;
  /** The host can switch the background music off. */
  private musicOn = true;
  private saveTimer: NodeJS.Timeout | null = null;

  /** Called after every state change (used to broadcast). */
  onChange: () => void = () => {};

  constructor(private readonly stateFile: string) {}

  // ---------------------------------------------------------------- content

  setQuiz(quiz: Quiz) {
    this.quiz = quiz;
    this.contentError = null;
    this.ensureValidPosition();
    this.changed();
  }

  /** If the current position doesn't exist (e.g. after a content change), go back to the lobby. */
  private ensureValidPosition() {
    if (this.phase === 'lobby' || this.phase === 'finished') return;
    const round = this.quiz.rounds[this.roundIndex];
    const needsQuestion = this.showsQuestion();
    if (!round || (needsQuestion && !round.questions[this.questionIndex])) {
      this.phase = 'lobby';
    }
  }

  setContentError(msg: string) {
    this.contentError = msg;
    this.changed();
  }

  // ---------------------------------------------------------------- players

  join(rawName: string): Player {
    const name = String(rawName ?? '').trim().replace(/\s+/g, ' ').slice(0, 20);
    if (!name) throw new Error('Bitte gib einen Namen ein.');
    const existing = this.players.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      // Lets someone rejoin from a new browser, as long as the old one is gone.
      if (existing.sockets > 0) throw new Error('Der Name ist schon vergeben.');
      return existing;
    }
    const p: Player = {
      id: crypto.randomBytes(6).toString('hex'),
      token: crypto.randomBytes(16).toString('hex'),
      name,
      adjust: 0,
      sockets: 0,
    };
    this.players.push(p);
    this.changed();
    return p;
  }

  byToken(token: string): Player | undefined {
    return this.players.find((p) => p.token === token);
  }

  playerIds(): string[] {
    return this.players.map((p) => p.id);
  }

  connect(id: string) {
    const p = this.players.find((x) => x.id === id);
    if (!p) return;
    p.sockets++;
    this.changed(false);
  }

  disconnect(id: string) {
    const p = this.players.find((x) => x.id === id);
    if (!p) return;
    p.sockets = Math.max(0, p.sockets - 1);
    this.changed(false);
  }

  answer(playerId: string, key: string, value: unknown) {
    const q = this.currentQuestion();
    if (this.phase !== 'question' || !q || q.key !== key) throw new Error('Die Frage ist nicht mehr offen.');
    if (!this.players.some((p) => p.id === playerId)) throw new Error('Unbekannter Spieler.');
    if (q.type === 'buzzer') throw new Error('Bei dieser Frage wird gebuzzert.');
    const bucket = (this.answers[key] ??= {});
    if (q.type === 'choice') {
      if (!Number.isInteger(value) || (value as number) < 0 || (value as number) >= q.options!.length) {
        throw new Error('Ungültige Antwort.');
      }
      bucket[playerId] = value as number;
    } else {
      const text = String(value ?? '').trim().slice(0, 120);
      if (text) bucket[playerId] = text;
      else delete bucket[playerId];
    }
    this.changed();
  }

  /** The first player to buzz gets to answer; the clip stops so everybody can hear the answer. */
  buzz(playerId: string, key: string) {
    const q = this.currentQuestion();
    if (this.phase !== 'question' || !q || q.key !== key || q.type !== 'buzzer') throw new Error('Die Frage ist nicht mehr offen.');
    if (!this.players.some((p) => p.id === playerId)) throw new Error('Unbekannter Spieler.');
    if (this.buzzOut.includes(playerId)) throw new Error('Du bist bei dieser Frage raus.');
    if (this.buzzCurrent) throw new Error('Zu spät – jemand anderes war schneller.');
    if (!this.buzzOpen()) throw new Error('Der Buzzer ist noch nicht freigegeben.');
    this.buzzCurrent = playerId;
    if (this.media.playing) {
      this.media = { ...this.media, playing: false };
      this.buzzResume = true;
    }
    this.changed();
  }

  // ---------------------------------------------------------------- host actions

  /** Returns ids of kicked players so the caller can disconnect them. */
  handle(action: HostAction): { kicked?: string } {
    switch (action.type) {
      case 'next':
        this.next();
        break;
      case 'reopen':
        if (this.phase !== 'closed') throw new Error('Wieder öffnen geht nur, wenn die Antworten geschlossen sind.');
        this.phase = 'question';
        this.changed();
        break;
      case 'replayMedia':
        this.buzzResume = false;
        this.media = { nonce: this.media.nonce + 1, playing: true, started: true };
        this.changed(false);
        break;
      case 'resumeMedia':
        this.buzzResume = false;
        // continues where it was stopped; never started yet → from the beginning
        this.media = this.media.started
          ? { ...this.media, playing: true }
          : { nonce: this.media.nonce + 1, playing: true, started: true };
        this.changed(false);
        break;
      case 'stopMedia':
        this.buzzResume = false;
        this.media = { ...this.media, playing: false };
        this.changed(false);
        break;
      case 'judgeBuzz': {
        const q = this.currentQuestion();
        const id = this.buzzCurrent;
        if (this.phase !== 'question' || q?.type !== 'buzzer' || !id) throw new Error('Gerade hat niemand gebuzzert.');
        if (action.correct) {
          this.grading[q.key] = { [id]: true };
          this.reveal();
        } else {
          this.buzzOut.push(id);
          this.releaseBuzz();
        }
        break;
      }
      case 'toggleMusic':
        this.musicOn = !this.musicOn;
        this.changed();
        break;
      case 'releaseBuzz':
        if (this.phase !== 'question' || !this.buzzCurrent) throw new Error('Gerade hat niemand gebuzzert.');
        this.releaseBuzz();
        break;
      case 'setGrade': {
        const q = this.currentQuestion();
        if (!q || !['closed', 'reveal'].includes(this.phase)) throw new Error('Bewerten geht erst nach dem Sperren.');
        (this.grading[q.key] ??= {})[action.playerId] = !!action.correct;
        this.changed();
        break;
      }
      case 'adjustScore': {
        const p = this.players.find((x) => x.id === action.playerId);
        if (!p) throw new Error('Spieler nicht gefunden.');
        p.adjust += Number(action.delta) || 0;
        this.changed();
        break;
      }
      case 'kick': {
        this.players = this.players.filter((p) => p.id !== action.playerId);
        if (this.buzzCurrent === action.playerId) this.releaseBuzz();
        this.changed();
        return { kicked: action.playerId };
      }
      case 'gotoRound': {
        if (!this.quiz.rounds[action.round]) throw new Error('Runde existiert nicht.');
        this.enterRound(action.round);
        break;
      }
      case 'resetGame':
        this.phase = 'lobby';
        this.roundIndex = 0;
        this.questionIndex = 0;
        this.answers = {};
        this.grading = {};
        this.revealed.clear();
        this.resetBuzz();
        this.players.forEach((p) => (p.adjust = 0));
        this.media = { ...this.media, playing: false };
        this.changed();
        break;
      case 'reloadContent':
        // handled by the caller (needs the content dir)
        break;
      default:
        throw new Error('Unbekannte Aktion.');
    }
    return {};
  }

  private next() {
    const round = this.quiz.rounds[this.roundIndex];
    switch (this.phase) {
      case 'lobby':
        if (!this.quiz.rounds.length) throw new Error('Keine Runden geladen.');
        this.enterRound(0);
        return;
      case 'roundIntro':
        this.startQuestion(0);
        return;
      case 'question':
        // Nothing to close with a buzzer question (answers were given out loud): straight to the solution.
        if (this.currentQuestion()?.type === 'buzzer') this.reveal();
        else this.close();
        return;
      case 'closed':
        this.reveal();
        return;
      case 'reveal':
        if (round && this.questionIndex + 1 < round.questions.length) this.startQuestion(this.questionIndex + 1);
        else {
          // After the last round there's no standings in between: the final result follows right away.
          this.phase = this.roundIndex + 1 < this.quiz.rounds.length ? 'scoreboard' : 'finished';
          this.media = { ...this.media, playing: false };
          this.changed();
        }
        return;
      case 'scoreboard':
        if (this.roundIndex + 1 < this.quiz.rounds.length) this.enterRound(this.roundIndex + 1);
        else {
          this.phase = 'finished';
          this.changed();
        }
        return;
      case 'finished':
        return;
    }
  }

  private reveal() {
    const q = this.currentQuestion();
    if (!q) {
      this.phase = 'lobby';
      this.changed();
      return;
    }
    this.phase = 'reveal';
    this.revealed.add(q.key);
    this.grading[q.key] ??= {};
    this.buzzCurrent = null;
    this.buzzResume = false;
    // The solution's own media starts right away: "Lösung zeigen" already is the host's decision.
    if (q.revealMedia) {
      const playable = q.revealMedia.kind !== 'image';
      this.media = { nonce: this.media.nonce + 1, playing: playable, started: playable };
    }
    this.changed();
  }

  /** Buzzers open again for everybody who isn't out; a clip stopped by the buzz continues. */
  private releaseBuzz() {
    this.buzzCurrent = null;
    if (this.buzzResume) this.media = { ...this.media, playing: true };
    this.buzzResume = false;
    this.changed();
  }

  private resetBuzz() {
    this.buzzCurrent = null;
    this.buzzOut = [];
    this.buzzResume = false;
  }

  private enterRound(index: number) {
    this.phase = 'roundIntro';
    this.roundIndex = index;
    this.questionIndex = 0;
    this.media = { ...this.media, playing: false };
    this.changed();
  }

  private startQuestion(index: number) {
    this.questionIndex = index;
    const q = this.currentQuestion()!;
    // A question that is (re)started begins fresh.
    delete this.answers[q.key];
    delete this.grading[q.key];
    this.revealed.delete(q.key);
    this.resetBuzz();
    this.phase = 'question';
    // Audio/video doesn't start by itself: the host starts it when everyone is ready.
    this.media = { nonce: this.media.nonce + 1, playing: false, started: false };
    this.changed();
  }

  private close() {
    const q = this.currentQuestion();
    if (!q) {
      this.phase = 'lobby';
      this.changed();
      return;
    }
    this.phase = 'closed';
    if (q.type === 'choice') {
      const given = this.answers[q.key] ?? {};
      this.grading[q.key] = Object.fromEntries(this.players.map((p) => [p.id, given[p.id] === q.correctIndex]));
    } else {
      this.grading[q.key] ??= {};
    }
    this.changed();
  }

  // ---------------------------------------------------------------- helpers

  private currentQuestion(): Question | undefined {
    return this.quiz.rounds[this.roundIndex]?.questions[this.questionIndex];
  }

  private questionByKey(key: string): Question | undefined {
    const [r, q] = key.split('-').map(Number);
    const question = this.quiz.rounds[r]?.questions[q];
    return question?.key === key ? question : undefined;
  }

  private score(playerId: string): number {
    const p = this.players.find((x) => x.id === playerId);
    let total = p?.adjust ?? 0;
    for (const key of this.revealed) {
      if (this.grading[key]?.[playerId]) total += this.questionByKey(key)?.points ?? 0;
    }
    return total;
  }

  private answerText(q: Question, value: AnswerValue | undefined): string | null {
    if (value === undefined) return null;
    return q.type === 'choice' ? (q.options![value as number]?.label ?? null) : String(value);
  }

  /** Buzzers work once the question's clip has been started (right away without one) and nobody is answering. */
  private buzzOpen(): boolean {
    const q = this.currentQuestion();
    const hasClip = !!q?.media && q.media.kind !== 'image';
    return this.phase === 'question' && !this.buzzCurrent && (!hasClip || this.media.started);
  }

  /** Background music: from the round intro to the last solution of a round without audio/video of its own. */
  private musicPlaying(): boolean {
    const round = this.quiz.rounds[this.roundIndex];
    if (!this.quiz.music || !this.musicOn || !round?.music) return false;
    if (!['roundIntro', 'question', 'closed', 'reveal'].includes(this.phase)) return false;
    // Never on top of a clip (only possible with `music: true` in a round with audio/video).
    const q = this.showsQuestion() ? this.currentQuestion() : undefined;
    const shown = this.phase === 'reveal' && q?.revealMedia ? q.revealMedia : q?.media;
    return !shown || shown.kind === 'image';
  }

  private buzzView(): BuzzView | undefined {
    if (!this.showsQuestion() || this.currentQuestion()?.type !== 'buzzer') return undefined;
    return { open: this.buzzOpen(), current: this.buzzCurrent, out: [...this.buzzOut] };
  }

  private showsQuestion() {
    return this.phase === 'question' || this.phase === 'closed' || this.phase === 'reveal';
  }

  // ---------------------------------------------------------------- views

  private roundView(): RoundView | undefined {
    if (this.phase === 'lobby' || this.phase === 'finished') return undefined;
    const r = this.quiz.rounds[this.roundIndex];
    if (!r) return undefined;
    return { index: this.roundIndex, total: this.quiz.rounds.length, title: r.title, subtitle: r.subtitle, intro: r.intro };
  }

  private questionView(): QuestionView | undefined {
    if (!this.showsQuestion()) return undefined;
    const q = this.currentQuestion();
    const round = this.quiz.rounds[this.roundIndex];
    if (!q || !round) return undefined;
    return {
      key: q.key,
      type: q.type,
      prompt: q.prompt,
      label: q.label,
      media: q.media,
      // Picture options are shown without their name; the label only identifies the answer.
      options: q.options?.map((o) => (o.image ? { image: o.image } : { label: o.label })),
      points: q.points,
      example: q.example,
      // Numbered without the example question.
      number: this.questionIndex + (round.example ? 0 : 1),
      count: round.questions.length - (round.example ? 1 : 0),
    };
  }

  private playerSummaries(): PlayerSummary[] {
    const key = this.currentQuestion()?.key;
    return this.players
      .map((p) => ({
        id: p.id,
        name: p.name,
        score: this.score(p.id),
        connected: p.sockets > 0,
        answered: !!key && this.showsQuestion() && this.answers[key]?.[p.id] !== undefined,
      }))
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  }

  private base() {
    return {
      phase: this.phase,
      title: this.quiz.title,
      round: this.roundView(),
      question: this.questionView(),
      buzz: this.buzzView(),
      players: this.playerSummaries(),
    };
  }

  /** Players' answers for the TV: visible once closed; correctness only after the reveal. */
  private answersView(q: Question): AnswerEntry[] {
    const given = this.answers[q.key] ?? {};
    const graded = this.grading[q.key] ?? {};
    const solved = this.phase === 'reveal';
    return this.players.map((p) => ({
      playerId: p.id,
      name: p.name,
      answer: this.answerText(q, given[p.id]),
      choice: q.type === 'choice' ? (given[p.id] as number | undefined) : undefined,
      ...(solved ? { correct: !!graded[p.id], points: graded[p.id] ? q.points : 0 } : {}),
    }));
  }

  screenState(): ScreenState {
    const q = this.currentQuestion();
    const shown = q && (this.phase === 'closed' || this.phase === 'reveal');
    return {
      ...this.base(),
      media: this.media,
      music: this.quiz.music && { ...this.quiz.music, playing: this.musicPlaying() },
      answers: shown ? this.answersView(q) : undefined,
      solution:
        shown && this.phase === 'reveal'
          ? {
              correctText: q.correctText,
              correctIndex: q.correctIndex,
              optionLabels: q.options?.map((o) => o.label),
              media: q.revealMedia,
            }
          : undefined,
    };
  }

  playerState(playerId: string): PlayerState {
    const base = this.base();
    const me = base.players.find((p) => p.id === playerId);
    const q = this.currentQuestion();
    const mine = q && this.showsQuestion() ? this.answers[q.key]?.[playerId] : undefined;
    const correct = q ? !!this.grading[q.key]?.[playerId] : false;
    return {
      ...base,
      me: me
        ? { id: me.id, name: me.name, score: me.score, rank: 1 + base.players.filter((p) => p.score > me.score).length }
        : null,
      myAnswer: mine ?? null,
      myResult:
        this.phase === 'reveal' && q
          ? { correct, points: correct ? q.points : 0, correctText: q.correctText }
          : undefined,
    };
  }

  hostState(): HostState {
    const base = this.base();
    const q = this.showsQuestion() ? this.currentQuestion() : undefined;
    const given = q ? (this.answers[q.key] ?? {}) : {};
    const graded = q ? (this.grading[q.key] ?? {}) : {};
    const round = this.quiz.rounds[this.roundIndex];
    const lastQuestion = !!round && this.questionIndex + 1 >= round.questions.length;
    const lastRound = this.roundIndex + 1 >= this.quiz.rounds.length;
    const nextLabel: Record<Phase, string> = {
      lobby: 'Quiz starten',
      roundIntro: round?.example === false ? 'Erste Frage' : 'Beispielfrage',
      question: q?.type === 'buzzer' ? 'Lösung zeigen' : 'Antworten schließen & zeigen',
      closed: 'Lösung zeigen',
      reveal: !lastQuestion ? 'Nächste Frage' : lastRound ? 'Endergebnis' : 'Zwischenstand',
      scoreboard: 'Nächste Runde',
      finished: 'Ende',
    };
    return {
      ...base,
      media: this.media,
      music: this.quiz.music && { on: this.musicOn, playing: this.musicPlaying() },
      mediaKind: (this.phase === 'reveal' && q?.revealMedia ? q.revealMedia : q?.media)?.kind,
      correctText: q?.correctText,
      answers: q
        ? this.players.map((p) => ({
            playerId: p.id,
            name: p.name,
            connected: p.sockets > 0,
            answer: given[p.id] ?? null,
            answerText:
              q.type === 'buzzer'
                ? this.buzzCurrent === p.id
                  ? '🔔 ist dran'
                  : this.buzzOut.includes(p.id)
                    ? '✗ falsch geantwortet'
                    : null
                : this.answerText(q, given[p.id]),
            correct: !!graded[p.id],
          }))
        : [],
      rounds: this.quiz.rounds.map((r) => ({ title: r.title, subtitle: r.subtitle, questions: r.questions.length })),
      contentError: this.contentError,
      canGoNext: this.phase !== 'finished' && (this.phase !== 'lobby' || this.quiz.rounds.length > 0),
      nextLabel: nextLabel[this.phase],
    };
  }

  // ---------------------------------------------------------------- persistence

  private changed(persist = true) {
    if (persist) this.scheduleSave();
    this.onChange();
  }

  private scheduleSave() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saveNow();
    }, 300);
  }

  saveNow() {
    const data: Persisted = {
      phase: this.phase,
      roundIndex: this.roundIndex,
      questionIndex: this.questionIndex,
      players: this.players.map(({ sockets: _s, ...p }) => p),
      answers: this.answers,
      grading: this.grading,
      revealed: [...this.revealed],
      buzz: { current: this.buzzCurrent, out: this.buzzOut },
      musicOn: this.musicOn,
    };
    try {
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      const tmp = `${this.stateFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
      fs.renameSync(tmp, this.stateFile);
    } catch (e) {
      console.error('Spielstand konnte nicht gespeichert werden:', e);
    }
  }

  restore() {
    if (!fs.existsSync(this.stateFile)) return;
    try {
      const d = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) as Persisted;
      this.phase = d.phase;
      this.roundIndex = d.roundIndex;
      this.questionIndex = d.questionIndex;
      this.players = d.players.map((p) => ({ ...p, sockets: 0 }));
      this.answers = d.answers ?? {};
      this.grading = d.grading ?? {};
      this.revealed = new Set(d.revealed ?? []);
      this.buzzCurrent = d.buzz?.current ?? null;
      this.buzzOut = d.buzz?.out ?? [];
      this.musicOn = d.musicOn ?? true;
      this.ensureValidPosition();
      console.log(`Spielstand wiederhergestellt (${this.players.length} Spieler, Phase: ${this.phase}).`);
    } catch (e) {
      console.error('Spielstand konnte nicht geladen werden, starte neu:', e);
    }
  }
}
