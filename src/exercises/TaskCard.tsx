import { useCallback, useMemo, useState, type ComponentType } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.ts';
import { Rich } from '../components/Rich.tsx';
import { NeedsInternet } from '../online.tsx';
import type { JavascriptTask, LessonProgress, PrerequisiteInfo, PythonTask, SqlTask, Task, TaskResult } from '../../shared/types.ts';
import { ArchitectureTaskView } from './ArchitectureTask.tsx';
import { CaseTaskView } from './CaseTask.tsx';
import { ExplainTaskView } from './ExplainTask.tsx';
import { FlawTaskView } from './FlawTask.tsx';
import { LabTaskView } from './LabTask.tsx';
import { JavascriptTaskView } from './JavascriptTask.tsx';
import { PythonTaskView } from './PythonTask.tsx';
import { SqlTaskView } from './SqlTask.tsx';
import { TerminalTaskView } from './TerminalTask.tsx';

const TYPE_LABEL: Record<Task['type'], string> = {
  terminal: 'Terminal mission',
  lab: 'Live lab',
  python: 'Python task',
  javascript: 'JavaScript task',
  sql: 'SQL task',
  flaw: 'Find the flaw',
  architecture: 'Architecture builder',
  explain: 'Explain it back',
  case: 'Consultant case',
};

const VIEWS: Record<Task['type'], ComponentType<any>> = {
  terminal: TerminalTaskView,
  lab: LabTaskView,
  python: PythonTaskView,
  javascript: JavascriptTaskView,
  sql: SqlTaskView,
  flaw: FlawTaskView,
  architecture: ArchitectureTaskView,
  explain: ExplainTaskView,
  case: CaseTaskView,
};

/** What each exercise uses to record its outcome. */
export interface TaskApi {
  lessonId: string;
  report: (passed: boolean, score?: number, detail?: unknown) => Promise<void>;
  serverCheck: <R>() => Promise<R>;
  alreadyPassed: boolean;
}

/** Failed runs before the "Stuck?" panel appears, and before the worked answer can be opened. */
const STUCK_AFTER = 3;
const SHOW_ANSWER_AFTER = 5;

type CodeTask = PythonTask | JavascriptTask | SqlTask;
const isCodeTask = (t: Task): t is CodeTask => t.type === 'python' || t.type === 'javascript' || t.type === 'sql';
const isDone = (s: PrerequisiteInfo['status']) => s === 'completed' || s === 'tested_out';

/**
 * Help for a learner who keeps failing a code task. A friend testing Groundwork ran one
 * task 24 times without finishing the lesson it depended on, and nothing on screen said so.
 */
function StuckHelp({ task, failures, prerequisites }: { task: CodeTask; failures: number; prerequisites: PrerequisiteInfo[] }) {
  const [showAnswer, setShowAnswer] = useState(false);
  const missing = prerequisites.filter((p) => p.need === 'essential' && !isDone(p.status));
  const language = task.type === 'sql' ? 'sql' : task.type;

  return (
    <div className="feedback neutral stuck-help">
      <strong>Stuck? That's normal, and here's what helps.</strong>
      {missing.length > 0 && (
        <p>
          This task builds on {missing.map((p, i) => (
            <span key={p.id}>
              {i > 0 && (i === missing.length - 1 ? ' and ' : ', ')}
              <Link to={`/lessons/${p.id}`}>{p.title}</Link>
            </span>
          ))}
          , which you haven't done yet. {missing.length === 1 && missing[0].why ? `(${missing[0].why}) ` : ''}
          It will make much more sense after that. Your work here is saved, so you can come back.
        </p>
      )}
      <ul>
        <li>Read the first ✗ line above. Its message says what the check expected, and what you gave it.</li>
        <li>Change one thing at a time, then run it again, so you can see what each change does.</li>
        <li>Go back to the Learn step and find the example closest to this task. Most tasks follow one of them closely.</li>
        <li>Ask your AI tutor for a <em>hint</em>, not the answer: paste the task, your code and the ✗ message (see <em>Using AI as a tutor</em>).</li>
      </ul>
      {failures >= SHOW_ANSWER_AFTER &&
        (showAnswer ? (
          <>
            <p>
              Here's one answer that passes. Find the line where yours is different and work out <em>why</em> it matters. Then close this, press <strong>Start over</strong>, and type it yourself without looking.
            </p>
            <Rich text={'```' + language + '\n' + task.solution.trimEnd() + '\n```'} />
            <button className="btn small ghost" onClick={() => setShowAnswer(false)}>Hide the answer</button>
          </>
        ) : (
          <button className="btn small ghost" onClick={() => setShowAnswer(true)}>Show me a worked answer</button>
        ))}
    </div>
  );
}

export function TaskCard({ index, lessonId, task, result, onProgress, prerequisites = [] }: { index: number; lessonId: string; task: Task; result?: TaskResult; onProgress: (p: LessonProgress) => void; prerequisites?: PrerequisiteInfo[] }) {
  const [error, setError] = useState<string | null>(null);
  const report = useCallback(
    async (passed: boolean, score?: number, detail?: unknown) => {
      try {
        onProgress(await api(`/lessons/${lessonId}/tasks/${task.id}/result`, { body: { passed, score, detail } }));
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not save your result.');
      }
    },
    [lessonId, task.id, onProgress],
  );
  const serverCheck = useCallback(async <R,>() => {
    const r = await api<{ result: R; progress: LessonProgress }>(`/lessons/${lessonId}/tasks/${task.id}/check`, { body: {} });
    onProgress(r.progress);
    return r.result;
  }, [lessonId, task.id, onProgress]);

  const taskApi = useMemo(
    () => ({ lessonId, report, serverCheck, alreadyPassed: !!result?.passed }),
    [lessonId, report, serverCheck, result?.passed],
  );

  const View = VIEWS[task.type];
  const body = (
    <>
      <Rich text={task.instructions} />
      <View task={task} api={taskApi} />
      {error && <div className="feedback bad">{error}</div>}
      {isCodeTask(task) && result && !result.passed && result.attempts >= STUCK_AFTER && (
        <StuckHelp task={task} failures={result.attempts} prerequisites={prerequisites} />
      )}
    </>
  );

  return (
    <article className={`card task ${result?.passed ? 'task-passed' : ''}`} data-task={task.id}>
      <header className="task-head">
        <div>
          <span className="eyebrow">{TYPE_LABEL[task.type]}{task.required ? '' : ' · Bonus'}</span>
          <h3>{index}. {task.title}</h3>
        </div>
        <div className="task-tags">
          {task.connectivity === 'needs-internet' && <span className="tag tag-net">needs internet</span>}
          {result?.passed && <span className="tag tag-done">✓ passed</span>}
        </div>
      </header>
      {task.connectivity === 'needs-internet' ? (
        <NeedsInternet what="do this task" canContinue={!task.required}>{body}</NeedsInternet>
      ) : (
        body
      )}
    </article>
  );
}
