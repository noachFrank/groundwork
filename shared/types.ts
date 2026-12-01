export type Connectivity = 'offline' | 'needs-internet';

export type McqQuestion = { id: string; type: 'mcq'; prompt: string; options: string[]; answer: number; why: string };
export type Question =
  | McqQuestion
  | { id: string; type: 'short'; prompt: string; accept: string[]; answerText: string; why?: string }
  | { id: string; type: 'self'; prompt: string; modelAnswer: string };

interface TaskBase {
  id: string;
  title: string;
  instructions: string;
  connectivity: Connectivity;
  /** When false the task is a bonus and does not hold back completion. */
  required: boolean;
  /** Also shown in the reading, at the end of this part (counting from 1), so it can be done while learning. */
  afterPart?: number;
}

export interface PracticeCheck {
  path: string;
  /** Text the file must contain (case-insensitive). Omit to only require the file exists. */
  contains?: string;
  /** Text the file must NOT contain (case-insensitive), such as leftover conflict markers. */
  notContains?: string;
  hint: string;
}

export interface TerminalTask extends TaskBase {
  type: 'terminal';
  steps: { text: string; command?: string }[];
  checks: PracticeCheck[];
}
export type LabName = 'ports' | 'http' | 'cors' | 'dns' | 'real-dns' | 'live';
export interface LabTask extends TaskBase {
  type: 'lab';
  lab: LabName;
}
export interface PythonTask extends TaskBase {
  type: 'python';
  starter: string;
  tests: { name: string; code: string }[];
  solution: string;
  wrong: string;
}
/** Runs in the browser in a locked-down worker, and in Node for `check-content`. */
export interface JavascriptTask extends TaskBase {
  type: 'javascript';
  starter: string;
  tests: { name: string; code: string }[];
  solution: string;
  wrong: string;
}
export interface SqlTask extends TaskBase {
  type: 'sql';
  dataset: string;
  starter: string;
  solution: string;
  wrong: string;
  ordered?: boolean;
}
export interface FlawTask extends TaskBase {
  type: 'flaw';
  language: string;
  code: string;
  flawLines: number[];
  lineNotes: Record<string, string>;
  explanation: string;
}
export interface ArchitectureTask extends TaskBase {
  type: 'architecture';
  scenario: string;
  parts: { id: string; label: string; hint: string }[];
  zones: { id: string; label: string; hint: string }[];
  checklist: { text: string; all?: { part: string; zone: string }[]; none?: string[] }[];
  model: { placements: Record<string, string>; explanation: string };
}
export interface ExplainTask extends TaskBase {
  type: 'explain';
  prompt: string;
  rubric: string[];
  minScore: number;
  modelAnswer: string;
  gradingPrompt: string;
}
export interface CaseTask extends TaskBase {
  type: 'case';
  scenario: string;
  questions: { prompt: string; choices: { text: string; score: number; why: string }[] }[];
  passScore: number;
}
export type Task =
  | TerminalTask
  | LabTask
  | PythonTask
  | JavascriptTask
  | SqlTask
  | FlawTask
  | ArchitectureTask
  | ExplainTask
  | CaseTask;

export interface VideoClip {
  id: string;
  title: string;
  channel: string;
  start?: number;
  end?: number;
  note?: string;
}

export type PrerequisiteNeed = 'essential' | 'helpful';
export interface Prerequisite {
  id: string;
  /** Essential: the lesson leans on it. Helpful: useful background, not required. */
  need: PrerequisiteNeed;
  why?: string;
}

/** One idea from content/concepts.yaml. Lessons say which they teach and which they use. */
export interface Concept {
  id: string;
  name: string;
  definition: string;
}

export interface Lesson {
  id: string;
  title: string;
  module: string;
  topic: string;
  order: number;
  minutes: number;
  summary: string;
  connectivity: Connectivity;
  prerequisites: Prerequisite[];
  /** Concept ids this lesson explains properly. */
  teaches: string[];
  /** Concept ids this lesson relies on. Each must be taught earlier in the course, or here. */
  uses: string[];
  /** Goes up when the lesson is substantially rewritten. */
  revision: number;
  predict: McqQuestion;
  tasks: Task[];
  recall: Question[];
  recallPassPercent: number;
  cards: { id: string; front: string; back: string }[];
  testOut: McqQuestion[];
  docs: { title: string; url: string }[];
  videos: VideoClip[];
  /** Path of the MDX file, relative to the content folder. */
  file: string;
  /** The reading, split into short parts that are read one at a time. */
  parts: LessonPart[];
  /** Counted from the text, for check-content only. */
  partStats?: { parts: { title: string; words: number; checks: number }[]; quickChecksLeft: number };
}

export interface LessonPart {
  title: string;
  /** Reading time for this part, checks included. */
  minutes: number;
}

export interface Topic {
  id: string;
  title: string;
  hours: number;
  summary: string;
}
export interface Stage {
  id: string;
  title: string;
  hours: number;
  color: string;
  note?: string;
  milestone?: string;
  topics: Topic[];
}
export interface Curriculum {
  stages: Stage[];
  optionalBranch: { title: string; hours: string; summary: string };
}
export interface Module {
  id: string;
  title: string;
  summary: string;
  stage: string;
  order: number;
}
export interface Content {
  curriculum: Curriculum;
  modules: Module[];
  lessons: Lesson[];
  concepts: Concept[];
}

export type LessonStatus = 'not_started' | 'in_progress' | 'completed' | 'tested_out';
export type StepName = 'predict' | 'learn' | 'do' | 'recall' | 'review';
export const STEPS: StepName[] = ['predict', 'learn', 'do', 'recall', 'review'];

export interface TaskResult {
  taskId: string;
  passed: boolean;
  bestScore: number | null;
  attempts: number;
}

export interface LessonProgress {
  lessonId: string;
  status: LessonStatus;
  step: StepName;
  predictAnswer: number | null;
  recallPassed: boolean;
  recallAttempts: number;
  recallBest: number | null;
  needReview: boolean;
  comeBackLater: boolean;
  startedAt: string | null;
  completedAt: string | null;
  /** Finished before the lesson was rewritten. */
  rewritten: boolean;
  seconds: number;
  tasks: TaskResult[];
  /** The part of the reading the learner is on, counting from 0. */
  learnPart: number;
}

export interface PlanSettings {
  hoursPerWeek: number;
  startDate: string;
  /** The finish date from the first plan, kept so slipping can be shown honestly. */
  originalFinish: string | null;
  dailyReviewLimit: number;
}

export interface PlanItem {
  id: string;
  title: string;
  stageId: string;
  hours: number;
  written: boolean;
}
export interface PlanWeek {
  weekStart: string;
  hours: number;
  items: PlanItem[];
}
export interface Schedule {
  weeks: PlanWeek[];
  finishDate: string | null;
  remainingHours: number;
  expectedHours: number;
  spentHours: number;
  behindHours: number;
  thisWeek: { planned: number; spent: number; left: number };
}

export interface ReviewCard {
  id: string;
  lessonId: string;
  lessonTitle: string;
  front: string;
  back: string;
  due: string;
}
export type ReviewRating = 'again' | 'hard' | 'good' | 'easy';

export interface LessonSummary {
  id: string;
  title: string;
  module: string;
  topic: string;
  minutes: number;
  summary: string;
  connectivity: Connectivity;
  prerequisites: Prerequisite[];
  status: LessonStatus;
  locked: boolean;
  /** Finished before the lesson was rewritten, so worth a re-read. */
  rewritten: boolean;
  needReview: boolean;
  comeBackLater: boolean;
  step: StepName;
  parts: LessonPart[];
  learnPart: number;
}

export interface Today {
  planSet: boolean;
  reviewsDue: number;
  reviewsDoneToday: number;
  reviewLimit: number;
  nextLesson: LessonSummary | null;
  nextIsFallback: boolean;
  comeBackLater: LessonSummary[];
  needReview: LessonSummary[];
  rewritten: LessonSummary[];
  feedback: FeedbackStatus;
  week: Schedule['thisWeek'] | null;
  behindHours: number;
  finishDate: string | null;
  completedCount: number;
  totalLessons: number;
}

export interface ToolStatus {
  id: string;
  name: string;
  installed: boolean;
  version: string | null;
  neededFor: string;
  downloadSize: string;
  downloadUrl: string;
}

export interface LabGoal {
  id: string;
  text: string;
  done: boolean;
}
export interface LabState {
  lab: LabName;
  goals: LabGoal[];
  log: { at: string; text: string }[];
  data: Record<string, unknown>;
}

export interface PrerequisiteInfo extends Prerequisite {
  title: string;
  module: string;
  status: LessonStatus;
}

export interface ClarityFeedback {
  id: number;
  lessonId: string;
  clarity: number | null;
  /** Concept ids the learner ticked as not fully clear. */
  unclearConcepts: string[];
  assumed: string;
  other: string;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
}

interface FeedbackBase {
  id: number;
  lessonId: string;
  lessonTitle: string;
  createdAt: string;
  updatedAt: string;
  sentAt: string | null;
}
/** One thing the learner wrote for the developer: a problem report or a "How clear was this?" answer. */
export type FeedbackItem =
  | (FeedbackBase & { kind: 'problem'; message: string })
  | (FeedbackBase & { kind: 'clarity'; clarity: number | null; unclearConcepts: string[]; assumed: string; other: string });

export interface FeedbackStatus {
  unsent: number;
  lastSent: string | null;
  /** Something is waiting and it's been a week or more. */
  due: boolean;
}

/** The file the learner sends to the developer. It only holds items not sent before. */
export interface FeedbackFile {
  app: 'groundwork-feedback';
  version: 1;
  learner: string;
  exportedAt: string;
  /** The dates the items in this file were written or last changed. */
  period: { from: string; to: string };
  previousSend: string | null;
  items: (FeedbackItem extends infer T ? (T extends FeedbackItem ? Omit<T, 'sentAt'> & { key: string } : never) : never)[];
  context: {
    lessonsCompleted: string[];
    lessonsInProgress: string[];
    /** Failed attempts per lesson, by kind (task, recall, predict, testout). */
    stepFailures: Record<string, Record<string, number>>;
  };
}
