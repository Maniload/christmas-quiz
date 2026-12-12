// Loads and validates content/quiz.yaml.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import type { QuestionType } from '../shared/types.ts';

const OptionSchema = z.union([
  z.string().min(1),
  z.object({ label: z.string().min(1), image: z.string().optional() }).strict(),
]);

const MediaFields = {
  image: z.string().optional(),
  audio: z.string().optional(),
  video: z.string().optional(),
  start: z.number().min(0).optional(),
  end: z.number().positive().optional(),
};

/** Media shown with the solution, e.g. the music video for a song that was only heard. */
const RevealSchema = z.object(MediaFields).strict();

const QuestionSchema = z
  .object({
    prompt: z.string().min(1),
    label: z.string().optional(),
    options: z.array(OptionSchema).min(2).max(4).optional(),
    answer: z.union([z.string(), z.number()]).transform(String),
    ...MediaFields,
    reveal: RevealSchema.optional(),
    points: z.number().min(0).optional(),
  })
  .strict();

const RoundSchema = z
  .object({
    title: z.string().min(1),
    subtitle: z.string().optional(),
    intro: z.string().optional(),
    /** false: the round starts right away, without an example question. */
    example: z.boolean().default(true),
    /** true: buzzer round – players buzz on their phone and answer out loud, no input. */
    buzzer: z.boolean().default(false),
    /** Background music in this round. Default: only if no question in it has audio or video. */
    music: z.boolean().optional(),
    questions: z.array(QuestionSchema).min(1),
  })
  .strict();

const QuizSchema = z
  .object({
    title: z.string().default('Weihnachtsquiz'),
    defaults: z
      .object({ points: z.number().min(0).default(1) })
      .strict()
      .default({}),
    /** Quiet background music for rounds without audio/video of their own. */
    music: z
      .object({ audio: z.string().min(1), volume: z.number().min(0).max(1).default(0.25) })
      .strict()
      .optional(),
    rounds: z.array(RoundSchema).min(1),
  })
  .strict();

export interface Media {
  kind: 'image' | 'audio' | 'video';
  url: string;
  start?: number;
  end?: number;
}

export interface Question {
  key: string;
  type: QuestionType;
  prompt: string;
  label?: string;
  media?: Media;
  /** Replaces `media` on the TV once the solution is shown. */
  revealMedia?: Media;
  options?: { label: string; image?: string }[];
  correctIndex?: number;
  correctText: string;
  points: number;
  /** First question of a round (unless the round has `example: false`): for illustration only, gives no points. */
  example: boolean;
}

export interface Round {
  title: string;
  subtitle?: string;
  intro?: string;
  /** Whether the first question is an example question. */
  example: boolean;
  /** Whether the background music plays in this round. */
  music: boolean;
  questions: Question[];
}

export interface Quiz {
  title: string;
  music?: { url: string; volume: number };
  rounds: Round[];
}

export interface LoadedContent {
  quiz: Quiz;
  /** media id (used in /m/:id) -> absolute file path */
  media: Map<string, string>;
}

const norm = (s: string) => s.trim().toLowerCase();

export function loadQuiz(contentDir: string): LoadedContent {
  const file = path.join(contentDir, 'quiz.yaml');
  if (!fs.existsSync(file)) throw new Error(`Datei nicht gefunden: ${file}`);

  let raw: unknown;
  try {
    raw = YAML.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`quiz.yaml ist kein gültiges YAML:\n${(e as Error).message}`);
  }

  const parsed = QuizSchema.safeParse(raw);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `• ${formatPath(i.path)}: ${i.message}`);
    throw new Error(`Fehler in quiz.yaml:\n${lines.join('\n')}`);
  }
  const data = parsed.data;

  const mediaDir = path.join(contentDir, 'media');
  const media = new Map<string, string>();
  const errors: string[] = [];

  const registerMedia = (file: string, where: string): string => {
    const abs = path.resolve(mediaDir, file);
    if (!abs.startsWith(path.resolve(mediaDir) + path.sep)) {
      errors.push(`• ${where}: Pfad "${file}" liegt außerhalb von media/`);
      return '';
    }
    if (!fs.existsSync(abs)) {
      errors.push(`• ${where}: Datei media/${file} nicht gefunden`);
      return '';
    }
    // Hashed URL so file names (e.g. "frankreich.png") don't spoil answers.
    const id = crypto.createHash('sha1').update(abs).digest('hex').slice(0, 16) + path.extname(abs).toLowerCase();
    media.set(id, abs);
    return `/m/${id}`;
  };

  type MediaInput = z.infer<typeof RevealSchema>;
  const parseMedia = (src: MediaInput, where: string): Media | undefined => {
    const kinds = (['image', 'audio', 'video'] as const).filter((k) => src[k]);
    if (kinds.length > 1) errors.push(`• ${where}: nur eins von image/audio/video erlaubt`);
    if ((src.start !== undefined || src.end !== undefined) && !(src.audio || src.video)) {
      errors.push(`• ${where}: start/end nur bei audio oder video möglich`);
    }
    if (src.start !== undefined && src.end !== undefined && src.end <= src.start) {
      errors.push(`• ${where}: end muss größer als start sein`);
    }
    if (!kinds.length) return undefined;
    const kind = kinds[0];
    const m: Media = { kind, url: registerMedia(src[kind]!, where) };
    if (kind !== 'image') {
      m.start = src.start;
      m.end = src.end;
    }
    return m;
  };

  const rounds: Round[] = data.rounds.map((r, ri) => ({
    title: r.title,
    subtitle: r.subtitle,
    intro: r.intro,
    example: r.example,
    music: r.music ?? !r.questions.some((q) => q.audio || q.video || q.reveal?.audio || q.reveal?.video),
    questions: r.questions.map((q, qi) => {
      const where = `Runde ${ri + 1} ("${r.title}"), Frage ${qi + 1}`;

      const m = parseMedia(q, where);
      const revealMedia = q.reveal && parseMedia(q.reveal, `${where}, reveal`);
      if (q.reveal && !revealMedia) errors.push(`• ${where}, reveal: image, audio oder video fehlt`);

      const base = {
        key: `${ri}-${qi}`,
        prompt: q.prompt,
        label: q.label,
        media: m,
        revealMedia,
        correctText: q.answer,
        example: r.example && qi === 0,
        points: r.example && qi === 0 ? 0 : (q.points ?? data.defaults.points),
      };

      if (r.buzzer) {
        if (q.options) errors.push(`• ${where}: in einer Buzzer-Runde gibt es keine options`);
        return { ...base, type: 'buzzer' as const };
      }
      if (!q.options) return { ...base, type: 'text' as const };

      const options = q.options.map((o) =>
        typeof o === 'string'
          ? { label: o }
          : { label: o.label, image: o.image ? registerMedia(o.image, where) : undefined },
      );
      const correctIndex = options.findIndex((o) => norm(o.label) === norm(q.answer));
      if (correctIndex < 0) {
        errors.push(`• ${where}: answer "${q.answer}" ist keine der Optionen (${options.map((o) => o.label).join(', ')})`);
      }
      return { ...base, type: 'choice' as const, options, correctIndex, correctText: options[correctIndex]?.label ?? q.answer };
    }),
  }));

  const music = data.music && { url: registerMedia(data.music.audio, 'music'), volume: data.music.volume };

  if (errors.length) throw new Error(`Fehler in quiz.yaml:\n${errors.join('\n')}`);
  return { quiz: { title: data.title, music, rounds }, media };
}

function formatPath(p: (string | number)[]): string {
  const out: string[] = [];
  for (let i = 0; i < p.length; i++) {
    const k = p[i];
    if (k === 'rounds' && typeof p[i + 1] === 'number') out.push(`Runde ${(p[++i] as number) + 1}`);
    else if (k === 'questions' && typeof p[i + 1] === 'number') out.push(`Frage ${(p[++i] as number) + 1}`);
    else if (k === 'options' && typeof p[i + 1] === 'number') out.push(`Option ${(p[++i] as number) + 1}`);
    else out.push(String(k));
  }
  return out.join(' › ') || '(oberste Ebene)';
}
