import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parse } from 'yaml';
import { sortModules } from '../shared/plan.ts';
import { readParts } from '../shared/remark-parts.ts';
import type { Concept, Content, Curriculum, Lesson, Module, Prerequisite, Task } from '../shared/types.ts';

/** About how fast a beginner reads new material, stopping for the checks. */
const WORDS_PER_MINUTE = 120;

function readFrontmatter(file: string): Record<string, any> {
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const match = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) throw new Error(`${file} has no frontmatter`);
  try {
    return parse(match[1]);
  } catch (e) {
    throw new Error(`${file}: ${e instanceof Error ? e.message : e}`);
  }
}

/** Prerequisites can be written as a bare lesson id (essential) or as { id, need, why }. */
export function normalizePrerequisites(raw: unknown): Prerequisite[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((p) =>
    typeof p === 'string'
      ? { id: p, need: 'essential' as const }
      : { id: String(p?.id ?? ''), need: p?.need === 'helpful' ? ('helpful' as const) : ('essential' as const), ...(p?.why ? { why: String(p.why) } : {}) },
  );
}

function loadConcepts(contentDir: string): Concept[] {
  const file = join(contentDir, 'concepts.yaml');
  if (!existsSync(file)) return [];
  const raw = parse(readFileSync(file, 'utf8')) as Record<string, { name: string; definition: string }> | null;
  return Object.entries(raw ?? {}).map(([id, c]) => ({ id, name: c?.name ?? id, definition: c?.definition ?? '' }));
}

/** Reads the course from disk. Lesson text itself is compiled into the web app at build time. */
export function loadContent(contentDir: string): Content {
  const curriculum = parse(readFileSync(join(contentDir, 'curriculum.yaml'), 'utf8')) as Curriculum;
  const modules: Module[] = [];
  const lessons: Lesson[] = [];

  for (const name of readdirSync(contentDir)) {
    const dir = join(contentDir, name);
    if (!statSync(dir).isDirectory() || !existsSync(join(dir, 'module.yaml'))) continue;
    const mod = parse(readFileSync(join(dir, 'module.yaml'), 'utf8')) as Module;
    modules.push(mod);
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.mdx')).sort()) {
      const data = readFrontmatter(join(dir, file));
      const partStats = readParts(readFileSync(join(dir, file), 'utf8'));
      lessons.push({
        docs: [],
        videos: [],
        recallPassPercent: 70,
        connectivity: 'offline',
        teaches: [],
        uses: [],
        revision: 1,
        ...data,
        prerequisites: normalizePrerequisites(data.prerequisites),
        tasks: (data.tasks ?? []).map((t: Partial<Task>) => ({ ...t, connectivity: t.connectivity ?? 'offline', required: t.required ?? true })),
        module: mod.id,
        parts: partStats.parts.map((p) => ({ title: p.title, minutes: Math.max(5, Math.round(p.words / WORDS_PER_MINUTE)) })),
        partStats,
        file: relative(contentDir, join(dir, file)).replace(/\\/g, '/'),
      } as unknown as Lesson);
    }
  }

  const sorted = sortModules(modules, curriculum);
  const moduleOrder = new Map(sorted.map((m, i) => [m.id, i]));
  lessons.sort((a, b) => (moduleOrder.get(a.module) ?? 0) - (moduleOrder.get(b.module) ?? 0) || a.order - b.order);
  return { curriculum, modules: sorted, lessons, concepts: loadConcepts(contentDir) };
}
