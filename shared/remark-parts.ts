// A remark plugin for lesson files. Two jobs:
//
// 1. Parts. A lesson's reading is split into short parts with `<Part title="…" />` markers.
//    Everything from one marker to the next is wrapped in a `<PartSection index={n} title="…">`,
//    so the lesson page can show one part at a time. Text before the first marker is shown
//    with every part (lessons normally start with a marker, so there is none).
//
// 2. Checks. Every `<Check>` is validated while compiling, so a broken one fails the build,
//    `check-text` and `check-content` with the file and line, instead of failing on screen.
//
// Used by vite.config.ts and the content scripts, so they all compile lessons the same way.

interface Node {
  type: string;
  name?: string;
  attributes?: { type: string; name?: string; value?: unknown }[];
  children?: Node[];
  position?: unknown;
}

const isElement = (n: Node, name: string) => (n.type === 'mdxJsxFlowElement' || n.type === 'mdxJsxTextElement') && n.name === name;

function attr(n: Node, name: string): { raw: string; expression: boolean } | null {
  const a = n.attributes?.find((x) => x.type === 'mdxJsxAttribute' && x.name === name);
  if (!a) return null;
  if (a.value && typeof a.value === 'object') return { raw: String((a.value as { value: string }).value), expression: true };
  return { raw: a.value == null ? '' : String(a.value), expression: false };
}

function evaluate(source: string): unknown {
  // Lesson files are our own content, compiled at build time.
  return new Function(`return (${source});`)();
}

function checkProblems(n: Node): string[] {
  const problems: string[] = [];
  const question = attr(n, 'question');
  if (!question || question.expression || !question.raw.trim()) problems.push('needs question="…" as plain text');
  const options = attr(n, 'options');
  const answer = attr(n, 'answer');
  if (!n.children?.length) problems.push('needs the answer explained between <Check …> and </Check>');
  if (!options && !answer) return problems; // an open question: type your answer, then see ours
  if (!options || !answer) return [...problems, 'needs both options={[…]} and answer={n}, or neither'];
  let list: unknown;
  let index: unknown;
  try {
    list = evaluate(options.raw);
    index = evaluate(answer.raw);
  } catch (e) {
    return [...problems, `options or answer isn't valid: ${e instanceof Error ? e.message : e}`];
  }
  if (!Array.isArray(list) || list.length < 2 || list.some((o) => typeof o !== 'string' || !o.trim())) problems.push('options must be a list of at least 2 pieces of text');
  else if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= list.length)
    problems.push(`answer must be the number of the right option, counting from 0 (0 to ${list.length - 1})`);
  return problems;
}

export function remarkParts() {
  return (tree: Node, file: { fail: (message: string, place?: any) => never }) => {
    const walk = (n: Node) => {
      if (isElement(n, 'Check')) {
        const problems = checkProblems(n);
        if (problems.length) file.fail(`<Check> ${problems.join('; ')}`, n.position);
      }
      if (isElement(n, 'Part') && !tree.children?.includes(n)) {
        file.fail('<Part /> must be on a line of its own, not inside anything else', n.position);
      }
      n.children?.forEach(walk);
    };
    walk(tree);

    const out: Node[] = [];
    let section: Node | null = null;
    let index = 0;
    for (const node of tree.children ?? []) {
      if (isElement(node, 'Part')) {
        const title = attr(node, 'title');
        if (!title || title.expression || !title.raw.trim()) file.fail('<Part /> needs title="…"', node.position);
        section = {
          type: 'mdxJsxFlowElement',
          name: 'PartSection',
          attributes: [
            { type: 'mdxJsxAttribute', name: 'index', value: String(index++) },
            { type: 'mdxJsxAttribute', name: 'title', value: title!.raw },
          ],
          children: [],
        };
        out.push(section);
      } else if (section && node.type !== 'yaml' && node.type !== 'mdxjsEsm') {
        section.children!.push(node);
      } else {
        out.push(node);
      }
    }
    tree.children = out;
  };
}

/** The parts of a lesson file, read from its text. Used by the server, which doesn't compile lessons. */
export interface PartInfo {
  title: string;
  words: number;
  checks: number;
}

const wordCount = (text: string) => (text.match(/[A-Za-z0-9][\w'’.-]*/g) ?? []).length;

export function readParts(fileText: string): { parts: PartInfo[]; quickChecksLeft: number } {
  const body = fileText.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  const pieces = body.split(/^<Part\s+title="([^"]*)"\s*\/>\s*$/m);
  // split() with a capture group gives [before, title1, text1, title2, text2, ...]
  const parts: PartInfo[] = [];
  for (let i = 1; i < pieces.length; i += 2) {
    const text = pieces[i + 1] ?? '';
    parts.push({ title: pieces[i], words: wordCount(text), checks: (text.match(/^\s*<Check\b/gm) ?? []).length });
  }
  return { parts, quickChecksLeft: (body.match(/<summary>\s*Quick check/gi) ?? []).length };
}
