// `npm run check-text`. The quick half of check-content: every lesson file is valid, the
// beginner rule holds (nothing used before it's taught), and every lesson's text compiles.
// It doesn't run the exercises or start the lab, so several copies can run at once while
// lessons are being written. Run the full `npm run check-content` before calling it done.
//
//   npm run check-text                    all lessons
//   npm run check-text -- git reading-code   only report problems in these folders
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile as compileMdx } from '@mdx-js/mdx';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import { remarkParts } from '../shared/remark-parts.ts';
import { loadContent } from '../server/content.ts';
import { CONTENT_DIR } from '../server/paths.ts';
import { validateContent } from '../shared/validate.ts';

const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const mine = (text: string) => only.length === 0 || only.some((dir) => text.includes(`${dir}/`) || text.includes(`${dir}\\`));

let problems: string[];
let lessons: ReturnType<typeof loadContent>['lessons'] = [];
try {
  const content = loadContent(CONTENT_DIR);
  lessons = content.lessons;
  problems = validateContent(content);
} catch (e) {
  problems = [`Could not load the content: ${e instanceof Error ? e.message : e}`];
}

for (const lesson of lessons) {
  try {
    await compileMdx(readFileSync(join(CONTENT_DIR, lesson.file), 'utf8'), { remarkPlugins: [remarkFrontmatter, remarkGfm, remarkParts] });
  } catch (e: any) {
    problems.push(`${lesson.file}:${e.line ?? '?'}:${e.column ?? '?'} ${e.reason ?? e.message} (a { or < in plain text? Put it in backticks)`);
  }
}

// Validation messages name lessons by id, not file, so map ids to folders for filtering.
const folderOf = new Map(lessons.map((l) => [l.id, l.file.replace(/\\/g, '/')]));
// If the content couldn't load at all, nothing was checked, so always show that.
const shown = only.length === 0 || lessons.length === 0 ? problems : problems.filter((p) => mine(p) || [...folderOf].some(([id, file]) => p.includes(id) && mine(file)));

console.log(`${lessons.length} lessons checked.`);
if (shown.length > 0) {
  console.error(`\n${shown.length} problem(s)${only.length ? ` in ${only.join(', ')}` : ''}:`);
  for (const p of shown) console.error(`  FAIL ${p}`);
  process.exit(1);
}
console.log(only.length && problems.length ? `No problems in ${only.join(', ')} (${problems.length} elsewhere).` : 'Text is good.');
