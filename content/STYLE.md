# How Groundwork lessons are written

Groundwork's learners are real beginners. A friend testing it put the problem plainly: lessons "talk as if he knows things he doesn't". These rules exist to stop that.

## The beginner rule

**A lesson may only rely on what an earlier lesson taught, or what it teaches itself.**

This is checked by the build:

- Every idea has an entry in [concepts.yaml](concepts.yaml): an id, a plain name, and a one-line definition.
- Each lesson's frontmatter lists `teaches:` (ideas it explains properly) and `uses:` (ideas it relies on).
- `npm run check-content` fails if a lesson uses an idea that no earlier lesson in course order teaches.
- While writing, `npm run check-text` (optionally `-- <folder>`) runs just the beginner rule and the text compile in seconds. Run the full `check-content`, which also runs every exercise, before calling a lesson done.

When you write or change a lesson:

1. List every term, command, file type and piece of code syntax the lesson mentions, *including in its exercises and quiz questions*.
2. Each one must be either in `uses` (and taught earlier) or in `teaches` (and explained here).
3. If something is only mentioned in passing ("you'll meet Docker much later"), say so in the text and don't list it. The reader must never need it to follow the lesson or pass the exercises.

## Prerequisites

```yaml
prerequisites:
  - id: kinds-of-programs
    need: essential        # the lesson leans on it
    why: Node.js is introduced there.
  - id: bash-basics
    need: helpful          # useful background, not required
```

Every lesson that provides a concept this lesson `uses` should normally be an essential prerequisite, unless it's far back and obviously done. Each `why` is one short sentence the learner sees at the top of the lesson.

## Writing the Learn section

- **Start from zero.** The first time a word appears, **bold it** and explain it in a plain sentence straight after. Assume no technical background at all.
- **One new idea at a time.** Build in small steps: idea, example, then what you'd see on screen.
- **Show, then tell.** Give a concrete example before the general rule.
- **Use analogies, then drop them.** One everyday comparison per idea is plenty. Say where it breaks down if it matters.
- **Explain every line of code you show** the first time each construct appears. Use comments, or a short list under the block.
- **Add a check after each big section.** See *Parts and checks* below.

- **End with "Words in this lesson"**: a table of every new term and its plain meaning.
- **Callouts:** `<Callout kind="warn" title="…">` for traps, `<Callout title="…">` for asides, `<ConsultantNote>` for why it matters at work.
- **Glossary links:** `<Term id="json">JSON</Term>` shows a definition from concepts.yaml, with a link to where it's taught. Use it when a lesson leans on an earlier idea the reader may have forgotten.
- **Length:** a lesson can be long when it needs to be. Never cut an explanation to save space: split the reading into parts instead (see *Parts and checks*).

## Parts and checks

The second round of feedback (December 2026): after the lessons got deeper, they were "very long", with "many concepts" and "hard to remember". The learner asked for each lesson to be split into two or three, and for the reading itself to be interactive, "not just in the Do section". So the reading comes in short parts, read one at a time, each full of questions to answer.

### Parts

Mark where each part starts with `<Part title="…" />`, on a line of its own, outside anything else. The first one goes straight after the frontmatter, before "In this lesson".

```mdx
<Part title="Environment variables and PATH" />

## In this lesson
...
<Part title="Keeping secrets out of code, and .env files" />

## Keeping secrets out of code
```

- **2 to 4 parts.** Under about 2,400 words of reading: 2 parts. Up to about 4,500: 3. Longer: 4.
- **Each part is one sitting:** about 800 to 1,600 words, never over 2,400 (`check-text` fails it). The learner sees "Part 2 of 3 · about 12 minutes" and can stop after any part.
- **Break at a `##` heading,** where one idea is finished and the next starts. Never in the middle of an explanation.
- **Each part has a title that says what it covers**, in plain words, like the part names a learner would see on Today: "PATH: how Windows finds programs", not "Part two".
- **"Words in this lesson"** stays at the end of the last part.
- Parts don't change the wording. Moving where a part breaks doesn't need a new `revision:`.

### Checks

A check is a question in the middle of the reading. The answer only shows once the learner has had a go. Put one after each idea, aimed at the most likely misunderstanding. **Every part needs at least one**, and most need two to four.

With options (preferred). `answer` counts from 0:

```mdx
<Check
  question="Two versions of Node are in two PATH folders. Which one runs when you type `node`?"
  options={["The newer version", "The one in whichever folder comes first in PATH", "Both, one after the other"]}
  answer={1}
>

The one in whichever folder comes first in PATH. Windows stops at the first match.

</Check>
```

Without options, the learner types an answer in their own words, then compares. Use this for "why" and "explain" questions, where any option would give the answer away:

```mdx
<Check question="Why is a key in the code a problem even when the code is private? Answer in a sentence or two.">

Everyone with access to the code can read the key...

</Check>
```

- **Wrong options are real misunderstandings**, the ones a beginner would actually have, not jokes. Keep them about the same length as the right one, so the longest isn't always right. Vary which position is right.
- **Options use only what's been taught**, like everything else (the beginner rule).
- **The explanation** (between the tags) says *why*, so it still teaches someone who got it wrong. Leave a blank line after the opening tag and before `</Check>`, so Markdown inside it works.
- **In attributes,** `question` is plain text in double quotes (no `"` inside it: use single quotes or reword). Options are a JavaScript list, so a `"` inside an option is written `\"`. Backticks, **bold** and *italics* work in both.
- A broken check (a missing explanation, `answer` past the last option) fails `check-text` and the build, with the line number.

### Doing while reading

If a Do task only needs what one part teaches, add `afterPart: 1` (counting from 1) to it. It then also appears at the end of that part under "Try it now", so the learner practises straight away. It stays in the Do step too. Leave it out for tasks that need the whole lesson.

## Depth: teach it, don't just mention it

The first round of feedback (November 2026) rated lessons 2/5 and 3/5 even though every term was in `teaches` and had a definition. The ideas ticked as unclear had all been **mentioned, not taught**: a bullet or two sentences near the end, a line in a task step, or only a `ConsultantNote`. Listing an idea in `teaches` is a promise to teach it properly. These rules keep that promise:

- **Every idea in `teaches` gets its own section** (a heading of its own, or a clearly separate part of one), placed where it's first needed. Not a bullet, not a sentence, not only the Words table. If a lesson can't give an idea that much space, it doesn't teach it: move it to a later lesson, or mention it in passing and leave it out of `teaches`.
- **Start with the problem it solves.** "Two projects need different versions of a package, and there's one shared folder" comes before "a virtual environment is…". An idea with no reason behind it doesn't stick.
- **Build the picture underneath first.** A dev server makes no sense until you know a website is files the browser downloads. Before teaching an idea, ask what the reader must already picture for it to mean anything, and teach that first, even in a few paragraphs.
- **Show what's really on screen.** Real command output, a real file's contents, a real error message, copied from actually running it, not made up. Then explain it line by line. Re-run it when versions change.
- **Take commands apart.** For any command with more than one part (`python -m venv .venv`, `node --env-file=.env app.js`), a small table: each part, and what it means.
- **Say how the pieces connect.** Who reads this file? What runs this command? What happens first? (A `.env` file does nothing until a tool loads it. Lessons that skip the "what reads it" step leave readers stuck.) A small flow, like `file → tool → variable → code`, often does it.
- **Use what the reader already has.** Groundwork itself is the best example: its black window is a server and backend, this page is a frontend, it was built with Vite. Earlier tasks' files are good examples too.
- **Name the failure.** For steps and rules, show the exact error you get when you skip or break them ("'vite' is not recognized…"), and which step it points back to.
- **Let the task prove the idea.** A task that only types commands teaches typing. Add a step where the reader *sees* the idea work, ideally by contrast: the same `import` failing with the computer's Python and working with the project's; the same command printing `undefined` without the `.env` file and the value with it.
- **One check per idea**, aimed at the most likely misunderstanding, not at recall of the definition.
- **Recall and cards cover every idea in `teaches`**, not only the first few.

Before finishing a lesson, read it as the beginner: for each `teaches` idea, could they explain it to a friend, and say why it exists, using only this page? If not, it needs more.

## Exercises

- **Use only what's been taught.** If a Python exercise needs a function, functions must already have been taught.
- **Start each task with what it needs:** "You'll use: `if`, `elif`, `return` (from *Python: your first functions*)."
- **Scaffold early on:** give a starter with the shape in place, plus a hint in a comment. Later lessons can ask for more from a blank page.
- **Keep ids stable.** Lesson, task, question and card ids are stored with a learner's progress. Change the content behind an id freely, but only rename an id if the idea behind it is gone.

## Revisions

Raise `revision:` whenever a lesson changes in a way a learner who already finished it should know about. They'll see "Rewritten since you finished: worth a re-read".
