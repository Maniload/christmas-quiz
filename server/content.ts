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

const QuestionSchema = z
  .object({
    prompt: z.string().min(1),
    label: z.string().optional(),
    options: z.array(OptionSchema).min(2).max(4).optional(),
    answer: z.union([z.string(), z.number()]).transform(String),
    image: z.string().optional(),
    audio: z.string().optional(),
    video: z.string().optional(),
    start: z.number().min(0).optional(),
    end: z.number().positive().optional(),
    points: z.number().min(0).optional(),
  })
  .strict();

const RoundSchema = z
  .object({
    title: z.string().min(1),
    subtitle: z.string().optional(),
    intro: z.string().optional(),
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
  options?: { label: string; image?: string }[];
  correctIndex?: number;
  correctText: string;
  points: number;
}

export interface Round {
  title: string;
  subtitle?: string;
  intro?: string;
  questions: Question[];
}

export interface Quiz {
  title: string;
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

  const rounds: Round[] = data.rounds.map((r, ri) => ({
    title: r.title,
    subtitle: r.subtitle,
    intro: r.intro,
    questions: r.questions.map((q, qi) => {
      const where = `Runde ${ri + 1} ("${r.title}"), Frage ${qi + 1}`;

      const mediaFields = (['image', 'audio', 'video'] as const).filter((k) => q[k]);
      if (mediaFields.length > 1) errors.push(`• ${where}: nur eins von image/audio/video erlaubt`);
      let m: Media | undefined;
      if (mediaFields.length) {
        const kind = mediaFields[0];
        m = { kind, url: registerMedia(q[kind]!, where) };
        if (kind !== 'image') {
          m.start = q.start;
          m.end = q.end;
        }
      }
      if ((q.start !== undefined || q.end !== undefined) && !(q.audio || q.video)) {
        errors.push(`• ${where}: start/end nur bei audio oder video möglich`);
      }
      if (q.start !== undefined && q.end !== undefined && q.end <= q.start) {
        errors.push(`• ${where}: end muss größer als start sein`);
      }

      const base = {
        key: `${ri}-${qi}`,
        prompt: q.prompt,
        label: q.label,
        media: m,
        correctText: q.answer,
        points: q.points ?? data.defaults.points,
      };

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

  if (errors.length) throw new Error(`Fehler in quiz.yaml:\n${errors.join('\n')}`);
  return { quiz: { title: data.title, rounds }, media };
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
