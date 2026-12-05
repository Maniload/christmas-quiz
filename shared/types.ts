// Types shared between server and client.

export type Phase =
  | 'lobby' // players join
  | 'roundIntro' // round title on screen
  | 'question' // question open, answers accepted until the host closes it
  | 'closed' // answers locked, host grades
  | 'reveal' // correct answer + results shown
  | 'scoreboard' // standings after a round
  | 'finished'; // final ranking

export type QuestionType = 'choice' | 'text';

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
  number: number; // 1-based within round
  count: number; // questions in round
}

export interface RoundView {
  index: number; // 0-based
  total: number;
  title: string;
  subtitle?: string;
  intro?: string;
}

export interface MediaControl {
  nonce: number; // changes on (re)play
  playing: boolean;
}

export interface PlayerSummary {
  id: string;
  name: string;
  score: number;
  connected: boolean;
  answered: boolean; // answered the current question
}

export interface ResultEntry {
  playerId: string;
  name: string;
  answer: string | null; // display text of the answer
  choice?: number; // option index for choice questions
  correct: boolean;
  points: number;
}

export interface RevealView {
  correctText: string;
  correctIndex?: number;
  results: ResultEntry[];
}

export interface BaseState {
  phase: Phase;
  title: string;
  round?: RoundView;
  question?: QuestionView;
  players: PlayerSummary[]; // sorted by score desc
}

export interface ScreenState extends BaseState {
  media: MediaControl;
  reveal?: RevealView;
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
}

export interface ServerToClient {
  'state:screen': (s: ScreenState) => void;
  'state:host': (s: HostState) => void;
  'state:player': (s: PlayerState) => void;
  kicked: () => void;
}
