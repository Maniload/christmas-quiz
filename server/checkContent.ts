// npm run check-content — validates content/quiz.yaml and prints an overview.
import path from 'node:path';
import { loadQuiz } from './content.ts';

const dir = path.resolve(process.argv[2] ?? process.env.CONTENT_DIR ?? 'content');
try {
  const { quiz } = loadQuiz(dir);
  console.log(`✅ ${quiz.title}`);
  quiz.rounds.forEach((r, i) => {
    const music = quiz.music && r.music ? '  ♪ Hintergrundmusik' : '';
    console.log(`\nRunde ${i + 1}: ${r.title}${r.subtitle ? ` (${r.subtitle})` : ''}${music}`);
    r.questions.forEach((q, j) => {
      const media =
        (q.media ? ` [${q.media.kind}]` : '') + (q.revealMedia ? ` [Auflösung: ${q.revealMedia.kind}]` : '');
      console.log(`  ${j + 1}. ${q.prompt}${media}  →  ${q.correctText}  (${q.type}, ${q.example ? 'Beispiel' : `${q.points} P`})`);
    });
  });
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
