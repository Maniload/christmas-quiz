// Types shared between server and client.

export type Phase =
  | 'lobby' // players join
  | 'roundIntro' // round title on screen
  | 'question' // question open, answers accepted until the host closes it
  | 'closed' // answers locked and shown on the TV, host grades
  | 'reveal' // solution + results shown
  | 'scoreboard' // standings after a round
  | 'finished'; // final ranking

/** buzzer: no input – players buzz on their phone and give the answer out loud, the host judges it. */
export type QuestionType = 'choice' | 'text' | 'buzzer';

export interface MediaView {
  kind: 'image' | 'audio' | 'video';
  url: string;
  start?: number;
  end?: number;
}

export interface OptionView {
  label?: string; // omitted for picture options, so players can't read the answer
  image?: string; // url
}

/** A question as players/screen see it — never contains the correct answer. */
export interface QuestionView {
  key: string;
  type: QuestionType;
  prompt: string;
  label?: string;
  media?: MediaView;
  options?: OptionView[];
  points: number;
  example: boolean; // first question of a round (if the round has one): for illustration, gives no points
  number: number; // 1-based, not counting the example
  count: number; // questions in round, not counting the example
}

export interface RoundView {
  index: number; // 0-based
  total: number;
  title: string;
  subtitle?: string;
  intro?: string;
}

export interface MediaControl {
  nonce: number; // changes when the media (re)starts from the beginning of its clip
  playing: boolean;
  /** Played since the question/solution came up. A question's audio/video waits for the host's start. */
  started: boolean;
}

/** Quiet background music on the TV (rounds without audio/video of their own). */
export interface MusicView {
  url: string;
  volume: number; // 0–1
  playing: boolean;
}

export interface PlayerSummary {
  id: string;
  name: string;
  score: number;
  connected: boolean;
  answered: boolean; // answered the current question
}

/** A player's answer as shown on the TV after closing. `correct`/`points` only once the solution is revealed. */
export interface AnswerEntry {
  playerId: string;
  name: string;
  answer: string | null; // display text of the answer
  choice?: number; // option index for choice questions
  correct?: boolean;
  points?: number;
}

export interface SolutionView {
  correctText: string;
  correctIndex?: number;
  optionLabels?: string[]; // names of all options, incl. picture options (hidden until the solution)
  media?: MediaView; // shown instead of the question's media, e.g. the music video
}

/** Buzzer state of the current buzzer question. */
export interface BuzzView {
  /** Buzzers can be pressed: the clip has been started (if there is one) and nobody is answering. */
  open: boolean;
  /** The player who buzzed and is answering now. */
  current: string | null;
  /** Players who answered wrong: their buzzer stays locked for this question. */
  out: string[];
}

export interface BaseState {
  phase: Phase;
  title: string;
  round?: RoundView;
  question?: QuestionView;
  buzz?: BuzzView; // only with a buzzer question
  players: PlayerSummary[]; // sorted by score desc
}

export interface ScreenState extends BaseState {
  media: MediaControl;
  music?: MusicView; // only if the quiz has background music
  answers?: AnswerEntry[]; // set when closed or revealed
  solution?: SolutionView; // set when revealed
}

export interface PlayerState extends BaseState {
  me: { id: string; name: string; score: number; rank: number } | null;
  myAnswer: number | string | null;
  myResult?: { correct: boolean; points: number; correctText: string };
}

export interface HostAnswerRow {
  playerId: string;
  name: string;
  connected: boolean;
  answer: number | string | null;
  answerText: string | null;
  correct: boolean;
}

export interface HostState extends BaseState {
  media: MediaControl;
  /** Background music: whether the host has it switched on, and whether it plays right now. */
  music?: { on: boolean; playing: boolean };
  /** Kind of the media currently on the TV (the solution's media once revealed). */
  mediaKind?: MediaView['kind'];
  correctText?: string;
  answers: HostAnswerRow[];
  rounds: { title: string; subtitle?: string; questions: number }[];
  contentError: string | null;
  canGoNext: boolean;
  nextLabel: string;
}

// ---- Socket events ----

export type HostAction =
  | { type: 'next' }
  | { type: 'reopen' }
  | { type: 'replayMedia' }
  | { type: 'stopMedia' }
  | { type: 'resumeMedia' }
  | { type: 'judgeBuzz'; correct: boolean } // right → solution; wrong → that player is out, buzzers open again
  | { type: 'releaseBuzz' } // ignore the buzz (e.g. by mistake), without locking the player out
  | { type: 'toggleMusic' } // background music on/off
  | { type: 'setGrade'; playerId: string; correct: boolean }
  | { type: 'adjustScore'; playerId: string; delta: number }
  | { type: 'kick'; playerId: string }
  | { type: 'gotoRound'; round: number }
  | { type: 'reloadContent' }
  | { type: 'resetGame' };

export type Ack<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export interface ClientToServer {
  'screen:hello': () => void;
  'host:auth': (pin: string, cb: (res: Ack) => void) => void;
  'host:action': (action: HostAction, cb: (res: Ack) => void) => void;
  'player:join': (name: string, cb: (res: Ack<{ token: string }>) => void) => void;
  'player:resume': (token: string, cb: (res: Ack) => void) => void;
  'player:answer': (data: { key: string; value: number | string }, cb: (res: Ack) => void) => void;
  'player:buzz': (key: string, cb: (res: Ack) => void) => void;
}

export interface ServerToClient {
  'state:screen': (s: ScreenState) => void;
  'state:host': (s: HostState) => void;
  'state:player': (s: PlayerState) => void;
  kicked: () => void;
}
