import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { Resolver } from 'node:dns';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApi } from '../server/app.ts';
import { Connectivity } from '../server/connectivity.ts';
import { loadContent } from '../server/content.ts';
import { openDatabase } from '../server/db.ts';
import { Labs } from '../server/labs/index.ts';
import { CONTENT_DIR } from '../server/paths.ts';
import { checkPractice } from '../server/practice.ts';
import { Store } from '../server/store.ts';
import { addDays, localDay, weekStart } from '../shared/dates.ts';
import { pickNextLesson } from '../shared/next-lesson.ts';
import { buildPlanItems, generateSchedule } from '../shared/plan.ts';
import type { Ports } from '../shared/ports.ts';
import type { TerminalTask } from '../shared/types.ts';
import { findCycles, validateContent } from '../shared/validate.ts';


const content = loadContent(CONTENT_DIR);
const TEST_PORTS: Ports = { app: 14310, site: 14311, corsApi: 14312, live: 14313, http: 14314, dns: 14315, dnsFallback: 14316 };
const HEADERS = { host: 'localhost:14310', 'content-type': 'application/json' };

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'groundwork-test-'));
}

function makeStore(now?: () => Date) {
  const dir = tempDir();
  const db = openDatabase(join(dir, 'progress.db'), join(dir, 'backups'));
  return { store: new Store(db, content, now), db, dir };
}

/** Every recall answer right. Built from the lesson, so rewriting a lesson doesn't break the tests. */
function rightRecall(store: Store, id: string) {
  const responses: Record<string, any> = {};
  for (const q of store.lesson(id)!.recall) {
    if (q.type === 'mcq') responses[q.id] = { response: q.answer };
    if (q.type === 'short') responses[q.id] = { response: q.answerText };
    if (q.type === 'self') responses[q.id] = { response: 'x', selfCorrect: true };
  }
  return responses;
}

function passLesson(store: Store, id: string) {
  const lesson = store.lesson(id)!;
  for (const t of lesson.tasks) if (t.required) store.recordTask(id, t.id, true, 100);
  return store.recordRecall(id, rightRecall(store, id));
}

const cardCount = (id: string) => content.lessons.find((l) => l.id === id)!.cards.length;

describe('course content', () => {
  it('is valid, with all nine exercise types present', () => {
    expect(validateContent(content)).toEqual([]);
    const types = new Set(content.lessons.flatMap((l) => l.tasks.map((t) => t.type)));
    expect([...types].sort()).toEqual(['architecture', 'case', 'explain', 'flaw', 'javascript', 'lab', 'python', 'sql', 'terminal']);
  });
  it('has stage hours that match their topics', () => {
    for (const s of content.curriculum.stages) expect(s.topics.reduce((n, t) => n + t.hours, 0)).toBe(s.hours);
  });
  it('detects circular prerequisites', () => {
    expect(findCycles([{ id: 'a', prerequisites: [{ id: 'b' }] }, { id: 'b', prerequisites: [{ id: 'a' }] }])).toHaveLength(1);
  });
});

describe('progress tracking', () => {
  it('only completes a lesson once both Do and Recall pass', () => {
    const { store } = makeStore();
    const lesson = store.lesson('the-trip')!;
    expect(store.recordRecall(lesson.id, rightRecall(store, lesson.id)).passed).toBe(true);
    expect(store.progress(lesson.id).status).toBe('in_progress');
    const required = lesson.tasks.filter((t) => t.required);
    for (const t of required.slice(0, -1)) store.recordTask(lesson.id, t.id, true);
    expect(store.progress(lesson.id).status).toBe('in_progress');
    store.recordTask(lesson.id, required[required.length - 1].id, true);
    expect(store.progress(lesson.id).status).toBe('completed');
    expect(store.cardsForLesson(lesson.id)).toHaveLength(lesson.cards.length);
  });

  it('does not count a failed recall', () => {
    const { store } = makeStore();
    const r = store.recordRecall('the-trip', { r1: { response: 0 }, r2: { response: 'no idea' }, r3: { response: 'x', selfCorrect: false } });
    expect(r.passed).toBe(false);
    expect(store.progress('the-trip').recallPassed).toBe(false);
  });

  it('a passed task stays passed after a later failure', () => {
    const { store } = makeStore();
    store.recordTask('the-trip', 'first-request', true);
    store.recordTask('the-trip', 'first-request', false);
    const t = store.progress('the-trip').tasks[0];
    expect(t.passed).toBe(true);
    expect(t.attempts).toBe(2);
  });

  it('keeps progress after the database is closed and reopened', () => {
    const { store, db, dir } = makeStore();
    passLesson(store, 'the-trip');
    store.setNote('the-trip', 'remember this');
    db.close();
    const db2 = openDatabase(join(dir, 'progress.db'), join(dir, 'backups'));
    const again = new Store(db2, content);
    expect(again.progress('the-trip').status).toBe('completed');
    expect(again.getNote('the-trip')).toBe('remember this');
    db2.close();
  });

  it('round-trips a backup into an empty database', () => {
    const { store } = makeStore();
    passLesson(store, 'the-trip');
    store.addTime('the-trip', 60);
    const backup = JSON.parse(JSON.stringify(store.exportAll()));
    const { store: fresh } = makeStore();
    fresh.importAll(backup);
    expect(fresh.progress('the-trip').status).toBe('completed');
    expect(fresh.progress('the-trip').seconds).toBe(60);
    expect(fresh.cardsForLesson('the-trip')).toHaveLength(cardCount('the-trip'));
    expect(() => fresh.importAll({ hello: 'world' })).toThrow(/not a Groundwork backup/);
  });

  it('test-out needs every question right', () => {
    const { store } = makeStore();
    const lesson = store.lesson('the-trip')!;
    const all = Object.fromEntries(lesson.testOut.map((q) => [q.id, q.answer]));
    const oneWrong = { ...all, [lesson.testOut[0].id]: lesson.testOut[0].answer + 1 };
    expect(store.submitTestOut([lesson.id], { [lesson.id]: oneWrong }).results[0].passed).toBe(false);
    expect(store.progress(lesson.id).status).toBe('not_started');
    expect(store.submitTestOut([lesson.id], { [lesson.id]: all }).results[0].passed).toBe(true);
    expect(store.progress(lesson.id).status).toBe('tested_out');
  });

  it('caps time from a single report', () => {
    const { store } = makeStore();
    store.addTime('the-trip', 99999);
    expect(store.progress('the-trip').seconds).toBe(120);
  });
});

describe('review scheduling', () => {
  it('brings cards back sooner after a struggle', () => {
    const now = new Date('2026-06-01T12:00:00');
    const { store: smooth } = makeStore(() => now);
    passLesson(smooth, 'the-trip');
    const { store: rough } = makeStore(() => now);
    rough.recordRecall('the-trip', { r1: { response: 0 }, r2: { response: 'x' }, r3: { response: 'x', selfCorrect: false } });
    passLesson(rough, 'the-trip');
    expect(new Date(rough.cardsForLesson('the-trip')[0].due).getTime()).toBeLessThan(new Date(smooth.cardsForLesson('the-trip')[0].due).getTime());
  });

  it('cards become due later, and a good review pushes them further out', () => {
    let now = new Date('2026-06-01T12:00:00');
    const { store } = makeStore(() => now);
    passLesson(store, 'the-trip');
    expect(store.dueCards().cards).toHaveLength(0);
    now = new Date('2026-07-01T12:00:00');
    const due = store.dueCards(true).cards;
    expect(due).toHaveLength(cardCount('the-trip'));
    const next = store.rateCard(due[0].id, 'good')!;
    expect(new Date(next.due).getTime()).toBeGreaterThan(now.getTime());
    expect(store.dueCards(true).cards).toHaveLength(cardCount('the-trip') - 1);
  });

  it('"Need to review" brings cards back today, first in line', () => {
    const now = new Date('2026-06-01T12:00:00');
    const { store } = makeStore(() => now);
    passLesson(store, 'the-trip');
    store.setFlags('the-trip', { needReview: true });
    expect(store.dueCards(true).cards).toHaveLength(cardCount('the-trip'));
    for (const c of store.dueCards(true).cards) store.rateCard(c.id, 'good');
    expect(store.progress('the-trip').needReview).toBe(false);
  });

  it('respects the daily limit unless asked to continue', () => {
    let now = new Date('2026-06-01T12:00:00');
    const { store } = makeStore(() => now);
    store.savePlan({ hoursPerWeek: 10, dailyReviewLimit: 2 });
    passLesson(store, 'the-trip');
    now = new Date('2026-08-01T12:00:00');
    expect(store.dueCards().cards).toHaveLength(2);
    expect(store.dueCards(true).cards).toHaveLength(cardCount('the-trip'));
  });
});

describe('study plan', () => {
  const items = buildPlanItems(content, {});

  it('covers the whole course, with written lessons first', () => {
    // Every written lesson counts, and every topic with no lessons yet appears with its full estimate.
    const writtenHours = content.lessons.reduce((n, l) => n + l.minutes, 0) / 60;
    expect(items.reduce((s, i) => s + i.hours, 0)).toBeGreaterThanOrEqual(writtenHours - 0.5);
    const topicsWithLessons = new Set(content.lessons.map((l) => l.topic));
    for (const t of content.curriculum.stages.flatMap((s) => s.topics)) {
      if (!topicsWithLessons.has(t.id)) expect(items.find((i) => i.id === `topic:${t.id}`)?.hours).toBe(t.hours);
    }
    const firstUnwritten = items.findIndex((i) => !i.written);
    expect(firstUnwritten).toBeGreaterThan(0);
    expect(items.slice(firstUnwritten).every((i) => !i.written)).toBe(true);
    expect(items[0].title).toBe('Learning with AI');
  });

  it('spreads the whole course over the right number of weeks', () => {
    const base = { items, startDate: '2026-06-01', today: '2026-06-01', spentHours: 0, spentThisWeek: 0 };
    const total = items.reduce((s, i) => s + i.hours, 0);
    expect(generateSchedule({ ...base, hoursPerWeek: 10 }).weeks).toHaveLength(Math.ceil(total / 10));
    expect(generateSchedule({ ...base, hoursPerWeek: 20 }).weeks).toHaveLength(Math.ceil(total / 20));
  });

  it('never overfills a week', () => {
    const s = generateSchedule({ items, hoursPerWeek: 7, startDate: '2026-06-01', today: '2026-06-01', spentHours: 0, spentThisWeek: 0 });
    for (const w of s.weeks) expect(w.hours).toBeLessThanOrEqual(7.1);
  });

  it('reschedules after falling behind', () => {
    const onTime = generateSchedule({ items, hoursPerWeek: 10, startDate: '2026-06-01', today: '2026-06-01', spentHours: 0, spentThisWeek: 0 });
    const late = generateSchedule({ items, hoursPerWeek: 10, startDate: '2026-06-01', today: '2026-06-29', spentHours: 0, spentThisWeek: 0 });
    expect(late.behindHours).toBe(40);
    expect(late.finishDate! > onTime.finishDate!).toBe(true);
    expect(late.weeks[0].weekStart).toBe('2026-06-29');
  });

  it('counts this week\'s hours against this week', () => {
    const s = generateSchedule({ items, hoursPerWeek: 10, startDate: '2026-06-01', today: '2026-06-03', spentHours: 8, spentThisWeek: 8 });
    expect(s.thisWeek.left).toBe(2);
    expect(s.weeks[0].hours).toBeCloseTo(2, 1);
  });

  it('removes finished lessons from what\'s left', () => {
    const statuses = Object.fromEntries(content.lessons.map((l) => [l.id, 'completed' as const]));
    const left = buildPlanItems(content, statuses);
    expect(left.some((i) => i.written)).toBe(false);
  });

  it('uses local dates and Monday weeks', () => {
    expect(weekStart('2026-11-08')).toBe('2026-11-02');
    expect(weekStart('2026-11-09')).toBe('2026-11-09');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(localDay(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});

describe('choosing the next lesson', () => {
  const L = (id: string, connectivity: 'offline' | 'needs-internet', prerequisites: string[] = [], need: 'essential' | 'helpful' = 'essential') => ({
    id,
    connectivity,
    prerequisites: prerequisites.map((p) => ({ id: p, need })),
  });
  const lessons = [L('a', 'offline'), L('b', 'needs-internet', ['a']), L('c', 'offline', ['a'])];

  it('respects prerequisites', () => {
    expect(pickNextLesson(lessons, {}, true).lesson?.id).toBe('a');
  });
  it('online takes the next in order, even if it needs internet', () => {
    expect(pickNextLesson(lessons, { a: 'completed' }, true).lesson?.id).toBe('b');
  });
  it('offline skips to one that works offline, and says so', () => {
    expect(pickNextLesson(lessons, { a: 'completed' }, false)).toMatchObject({ lesson: { id: 'c' }, fallback: true });
  });
  it('offline with only internet lessons left still says what\'s next', () => {
    expect(pickNextLesson(lessons, { a: 'completed', c: 'completed' }, false)).toMatchObject({ lesson: { id: 'b' }, fallback: false });
  });
  it('helpful prerequisites never hold a lesson back', () => {
    expect(pickNextLesson([L('x', 'offline'), L('y', 'offline', ['z'], 'helpful'), L('z', 'offline')], { x: 'completed' }, true).lesson?.id).toBe('y');
  });
  it('skips "come back later"', () => {
    expect(pickNextLesson(lessons, { a: 'completed' }, true, new Set(['b'])).lesson?.id).toBe('c');
  });
});

describe('connectivity', () => {
  it('reports online when a probe succeeds, offline when all fail', async () => {
    expect(await new Connectivity(async () => true, false).check()).toBe(true);
    expect(await new Connectivity(async () => false, false).check()).toBe(false);
    expect(await new Connectivity(async () => { throw new Error('no network'); }, false).check()).toBe(false);
  });
  it('can be forced offline for testing', async () => {
    expect(await new Connectivity(async () => true, true).check()).toBe(false);
  });
});

describe('check my work', () => {
  const dir = tempDir();
  const outside = tempDir();
  writeFileSync(join(dir, 'good.txt'), 'Hello from the lab');
  writeFileSync(join(dir, 'utf16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Hello', 'utf16le')]));
  writeFileSync(join(outside, 'secret.txt'), 'top secret');
  mkdirSync(join(dir, 'sub'));

  it('passes matching files, including PowerShell\'s UTF-16 output', () => {
    expect(checkPractice(dir, [{ path: 'good.txt', contains: 'hello FROM', hint: '' }, { path: 'utf16.txt', contains: 'hello', hint: '' }]).passed).toBe(true);
  });
  it('fails on missing files and wrong content, with the hint', () => {
    const r = checkPractice(dir, [{ path: 'nope.txt', hint: 'make it' }, { path: 'good.txt', contains: 'zebra', hint: 'edit it' }]);
    expect(r.passed).toBe(false);
    expect(r.checks.map((c) => c.hint)).toEqual(['make it', 'edit it']);
  });
  it('refuses to look outside the practice folder', () => {
    expect(checkPractice(dir, [{ path: join('..', outside.split(/[\\/]/).pop()!, 'secret.txt'), hint: '' }]).passed).toBe(false);
    expect(checkPractice(dir, [{ path: join(outside, 'secret.txt'), hint: '' }]).passed).toBe(false);
  });
  it('refuses a shortcut that points outside', () => {
    let linked = false;
    try {
      symlinkSync(join(outside, 'secret.txt'), join(dir, 'link.txt'));
      linked = true;
    } catch {
      // Creating symlinks needs special permission on Windows. Nothing to test then.
    }
    if (linked) expect(checkPractice(dir, [{ path: 'link.txt', contains: 'secret', hint: '' }]).passed).toBe(false);
  });
});

describe('API and labs', () => {
  const labs = new Labs(TEST_PORTS);
  const { store, dir } = makeStore();
  const practice = join(dir, 'practice');
  const api = createApi({ store, content, connectivity: new Connectivity(async () => false, false), labs, practicePath: practice, dataPath: dir, version: 'test' });
  const call = (path: string, init?: RequestInit) => api.request(path, { ...init, headers: { ...HEADERS, ...(init?.headers as object) } });
  const url = (port: number, path: string) => `http://localhost:${port}${path}`;

  beforeAll(() => {
    labs.start();
    return new Promise((r) => setTimeout(r, 200));
  });
  afterAll(() => labs.stop());

  it('blocks requests that aren\'t from this computer', async () => {
    const res = await api.request('/health', { headers: { host: 'evil.example' } });
    expect(res.status).toBe(403);
  });
  it('blocks other websites from changing progress', async () => {
    const res = await call('/lessons/the-trip/note', { method: 'PUT', headers: { origin: 'https://evil.example' }, body: JSON.stringify({ body: 'x' }) });
    expect(res.status).toBe(403);
    expect(store.getNote('the-trip')).toBe('');
  });
  it('saves the part of the reading, and refuses a nonsense part', async () => {
    const res = await call('/lessons/the-trip/part', { method: 'POST', body: JSON.stringify({ part: 1 }) });
    expect(res.status).toBe(200);
    expect((await res.json()).learnPart).toBe(1);
    expect((await call('/lessons/the-trip/part', { method: 'POST', body: JSON.stringify({ part: -1 }) })).status).toBe(400);
  });
  it('allows the app itself', async () => {
    const res = await call('/lessons/the-trip/note', { method: 'PUT', headers: { origin: 'http://localhost:14310' }, body: JSON.stringify({ body: 'mine' }) });
    expect(res.status).toBe(200);
    expect(store.getNote('the-trip')).toBe('mine');
  });
  it('returns 404 for an unknown lesson', async () => {
    expect((await call('/lessons/nope')).status).toBe(404);
  });
  it('rejects a silly plan', async () => {
    expect((await call('/plan', { method: 'PUT', body: JSON.stringify({ hoursPerWeek: 0 }) })).status).toBe(400);
    expect((await call('/plan', { method: 'PUT', body: JSON.stringify({ hoursPerWeek: 10 }) })).status).toBe(200);
  });
  it('checks a terminal mission through the practice folder', async () => {
    mkdirSync(practice, { recursive: true });
    let r = await (await call('/lessons/the-trip/tasks/first-request/check', { method: 'POST', body: '{}' })).json();
    expect(r.result.passed).toBe(false);
    // Make exactly the files the task's checks look for.
    const task = content.lessons.find((l) => l.id === 'the-trip')!.tasks.find((t) => t.id === 'first-request') as TerminalTask;
    for (const c of task.checks) {
      mkdirSync(dirname(join(practice, c.path)), { recursive: true });
      writeFileSync(join(practice, c.path), c.contains ?? 'done');
    }
    r = await (await call('/lessons/the-trip/tasks/first-request/check', { method: 'POST', body: '{}' })).json();
    expect(r.result.passed).toBe(true);
    expect(r.progress.tasks[0].passed).toBe(true);
  });

  it('the HTTP lab returns real status codes and tracks the goals', async () => {
    const http = TEST_PORTS.http;
    expect((await fetch(url(http, '/orders'))).status).toBe(200);
    expect((await fetch(url(http, '/orders/999'))).status).toBe(404);
    const body = JSON.stringify({ customer: 'Lin', item: 'Mouse', total: 25 });
    expect((await fetch(url(http, '/orders'), { method: 'POST', body })).status).toBe(401);
    expect((await fetch(url(http, '/orders'), { method: 'POST', body, headers: { 'X-API-Key': 'practice-key' } })).status).toBe(201);
    expect(labs.goalsDone('http')).toBe(true);
  });

  it('the CORS lab sends the header only once configured', async () => {
    const origin = `http://localhost:${TEST_PORTS.site}`;
    let res = await fetch(url(TEST_PORTS.corsApi, '/data'), { headers: { Origin: origin } });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    await fetch(url(TEST_PORTS.site, '/report'), { method: 'POST', body: JSON.stringify({ ok: false }) });
    await labs.action('cors', { type: 'set-header', value: '*' });
    await fetch(url(TEST_PORTS.site, '/report'), { method: 'POST', body: JSON.stringify({ ok: true }) });
    expect(labs.goalsDone('cors')).toBe(false); // A wildcard isn't the fix.
    await labs.action('cors', { type: 'set-header', value: origin });
    res = await fetch(url(TEST_PORTS.corsApi, '/data'));
    expect(res.headers.get('access-control-allow-origin')).toBe(origin);
    await fetch(url(TEST_PORTS.site, '/report'), { method: 'POST', body: JSON.stringify({ ok: true }) });
    expect(labs.goalsDone('cors')).toBe(true);
    await expect(labs.action('cors', { type: 'set-header', value: 'a\r\nb' })).rejects.toThrow();
  });

  it('the DNS lab answers real DNS queries', async () => {
    const resolver = new Resolver();
    resolver.setServers([`127.0.0.1:${TEST_PORTS.dns}`]);
    const lookup = (name: string) =>
      new Promise<string[]>((resolve, reject) => resolver.resolve4(name, (e, a) => (e ? reject(e) : resolve(a))));
    expect(await lookup('shop.groundwork.test')).toEqual(['10.0.0.42']);
    await expect(lookup('nothing.groundwork.test')).rejects.toMatchObject({ code: 'ENOTFOUND' });
    await labs.action('dns', { type: 'set-record', name: 'shop.groundwork.test', ip: '10.0.0.99' });
    expect(await lookup('shop.groundwork.test')).toEqual(['10.0.0.99']);
    expect(labs.goalsDone('dns')).toBe(true);
    await expect(labs.action('dns', { type: 'set-record', name: 'shop.groundwork.test', ip: '999.1.1.1' })).rejects.toThrow();
  });

  it('the live lab connects a real WebSocket and counts polls', async () => {
    const ws = new WebSocket(`ws://localhost:${TEST_PORTS.live}`);
    const echoed = new Promise<string>((resolve) => {
      ws.addEventListener('message', (e) => {
        const m = JSON.parse(String(e.data));
        if (m.kind === 'echo') resolve(m.text);
      });
    });
    await new Promise((r) => ws.addEventListener('open', r));
    ws.send('hello');
    expect(await echoed).toBe('hello');
    for (let i = 0; i < 5; i++) await fetch(url(TEST_PORTS.live, '/poll?since=-1'));
    const goals = labs.state('live').goals;
    expect(goals.find((g) => g.id === 'connected')?.done).toBe(true);
    expect(goals.find((g) => g.id === 'sent')?.done).toBe(true);
    expect(goals.find((g) => g.id === 'polled')?.done).toBe(true);
    ws.close();
  });

  it('labs refuse a request with a foreign Host header', async () => {
    const app = labs as unknown as { buildHttp(): { request: (p: string, i?: RequestInit) => Promise<Response> } };
    const res = await app.buildHttp().request('/orders', { headers: { host: 'evil.example' } });
    expect(res.status).toBe(403);
  });

  describe('the Stage 2 practice API', () => {
    const http = (path: string, init?: RequestInit) => fetch(url(TEST_PORTS.http, path), init);
    const form = (fields: Record<string, string>) => ({
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    });
    const KEY = { 'X-API-Key': 'practice-key', 'Content-Type': 'application/json' };

    it('logs in with a session cookie, and logs out on the server', async () => {
      expect((await http('/me')).status).toBe(401);
      expect((await http('/login', form({ username: 'ada', password: 'wrong' }))).status).toBe(401);
      const login = await http('/login', form({ username: 'ada', password: 'practice-password' }));
      const cookie = login.headers.get('set-cookie')!;
      expect(cookie).toMatch(/^session=\w+;.*HttpOnly/);
      const session = cookie.split(';')[0];
      expect((await (await http('/me', { headers: { cookie: session } })).json()).user).toBe('ada');
      await http('/logout', { method: 'POST', headers: { cookie: session } });
      expect((await http('/me', { headers: { cookie: session } })).status).toBe(401);
    });

    it('answers 304 when the ETag still matches', async () => {
      const first = await http('/catalog');
      expect(first.headers.get('etag')).toBe('"catalog-v1"');
      expect(first.headers.get('cache-control')).toContain('max-age=60');
      expect((await http('/catalog', { headers: { 'If-None-Match': '"catalog-v1"' } })).status).toBe(304);
      expect((await http('/catalog', { headers: { 'If-None-Match': 'catalog-v1' } })).status).toBe(304);
      expect((await http('/catalog', { headers: { 'If-None-Match': '"old"' } })).status).toBe(200);
    });

    it('creates, patches and deletes only the learner\'s own orders', async () => {
      const created = await http('/orders', { method: 'POST', headers: KEY, body: JSON.stringify({ customer: 'Sam', item: 'Pen', total: 3 }) });
      expect(created.status).toBe(201);
      const order = await created.json();
      expect(created.headers.get('location')).toBe(`/orders/${order.id}`);
      expect((await http(`/orders/${order.id}`, { method: 'PATCH', headers: KEY, body: JSON.stringify({ status: 'shipped' }) })).status).toBe(200);
      expect((await http(`/orders/${order.id}`, { method: 'PATCH', headers: KEY, body: JSON.stringify({ status: 'lost' }) })).status).toBe(422);
      expect((await http(`/orders/${order.id}`, { method: 'PUT', headers: KEY, body: JSON.stringify({ status: 'shipped' }) })).status).toBe(400);
      expect(await (await http('/orders?customer=sam&status=shipped')).json()).toHaveLength(1);
      expect((await http('/orders/101', { method: 'DELETE', headers: KEY })).status).toBe(403);
      expect((await http(`/orders/${order.id}`, { method: 'DELETE' })).status).toBe(401);
      expect((await http(`/orders/${order.id}`, { method: 'DELETE', headers: KEY })).status).toBe(204);
      expect((await http(`/orders/${order.id}`)).status).toBe(404);
    });

    it('hands out scoped tokens, and checks them', async () => {
      const token = async (scope: string) =>
        (await (await http('/oauth/token', form({ grant_type: 'client_credentials', client_id: 'reports-app', client_secret: 'practice-secret', scope }))).json()).access_token;
      expect((await http('/reports/sales')).status).toBe(401);
      expect((await http('/reports/sales', { headers: { Authorization: `Bearer ${await token('orders:read')}` } })).status).toBe(403);
      expect((await http('/reports/sales', { headers: { Authorization: `Bearer ${await token('reports:read')}` } })).status).toBe(200);
      expect((await http('/oauth/token', form({ grant_type: 'client_credentials', client_id: 'reports-app', client_secret: 'nope' }))).status).toBe(401);
      const tokens = await (await http('/oauth/token', form({ grant_type: 'authorization_code', code: 'practice-auth-code', redirect_uri: 'http://localhost:4399/callback', client_id: 'reports-app', client_secret: 'practice-secret' }))).json();
      expect(tokens.refresh_token).toMatch(/^rt_/);
      const refreshed = await (await http('/oauth/token', form({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token }))).json();
      expect(refreshed.access_token).toMatch(/^at_/);
      expect((await http('/reports/sales', { headers: { Authorization: 'Bearer practice-expired-token' } })).headers.get('www-authenticate')).toContain('invalid_token');
    });

    it('rate limits each client separately, with Retry-After', async () => {
      const statuses: number[] = [];
      let last: Response | null = null;
      for (let i = 0; i < 6; i++) {
        last = await http('/limited', { headers: { 'X-Client-Id': 'test-a' } });
        statuses.push(last.status);
      }
      expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
      expect(Number(last!.headers.get('retry-after'))).toBeGreaterThan(0);
      expect((await http('/limited', { headers: { 'X-Client-Id': 'test-b' } })).status).toBe(200);
    });

    it('pages products with next links', async () => {
      const names: string[] = [];
      let next: string | null = '/products?per_page=10';
      while (next) {
        const page: { items: { name: string }[]; next: string | null } = await (await http(next)).json();
        names.push(...page.items.map((p) => p.name));
        next = page.next;
      }
      expect(names).toHaveLength(23);
    });

    it('marks v1 as deprecated and serves v2', async () => {
      const v1 = await http('/v1/customers/1');
      expect(v1.headers.get('deprecation')).toBe('true');
      expect(v1.headers.get('sunset')).toBeTruthy();
      const v2 = await (await http('/v2/customers/1')).json();
      expect(v2.data).toMatchObject({ first_name: 'Ada', email: 'ada.lovelace@example.com', address: { city: 'London' } });
    });

    it('answers GraphQL queries, with variables and errors', async () => {
      const gql = async (query: string, variables = {}) =>
        (await http('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) })).json();
      const answer = await gql('query ($id: Int!) { order(id: $id) { item customer { city } } }', { id: 102 });
      expect(answer).toEqual({ data: { order: { item: 'Monitor', customer: { city: 'New York' } } } });
      const ada = await gql('{ orders(customer: "Ada") { item } }');
      expect(ada.data.orders.map((o: { item: string }) => o.item)).toEqual(['Keyboard', 'USB cable']);
      expect((await gql('{ orders { price } }')).errors[0].message).toContain('price');
      const broken = await http('/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: '{ orders { id' }) });
      expect(broken.status).toBe(400);
    });

    it('sends signed webhooks to a local receiver, and only to localhost', async () => {
      const { createServer } = await import('node:http');
      const { createHmac } = await import('node:crypto');
      const received: { body: string; signature: string }[] = [];
      const receiver = createServer((req, res) => {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          received.push({ body, signature: String(req.headers['x-groundwork-signature']) });
          res.end('ok');
        });
      });
      await new Promise<void>((r) => receiver.listen(14398, '127.0.0.1', () => r()));
      try {
        const sent = await (await http('/webhooks/test', form({ url: 'http://localhost:14398/hook', repeat: '2' }))).json();
        expect(sent.sent).toBe(2);
        expect(received).toHaveLength(2);
        expect(received[0].body).toBe(received[1].body);
        const expected = `sha256=${createHmac('sha256', 'whsec_practice').update(received[0].body).digest('hex')}`;
        expect(received[0].signature).toBe(expected);
        expect((await http('/webhooks/test', form({ url: 'http://example.com/hook' }))).status).toBe(400);
        expect((await http('/webhooks/test', form({ url: `http://localhost:${TEST_PORTS.app}/api` }))).status).toBe(400);
      } finally {
        receiver.close();
      }
    });

    it('runs a queue with acknowledgements and a dead-letter queue', async () => {
      const q = '/queues/test-jobs';
      for (const body of [{ n: 1 }, { n: 2 }]) {
        expect((await http(`${q}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status).toBe(201);
      }
      const first = await (await http(`${q}/messages/next`)).json();
      expect(first.body).toEqual({ n: 1 });
      expect((await http(`${q}/messages/${first.id}/ack`, { method: 'POST' })).status).toBe(204);
      for (let i = 0; i < 3; i++) {
        const m = await (await http(`${q}/messages/next`)).json();
        await http(`${q}/messages/${m.id}/release`, { method: 'POST' });
      }
      expect((await http(`${q}/messages/next`)).status).toBe(204);
      expect(await (await http(q)).json()).toEqual({ waiting: 0, in_flight: 0, done: 1, dead_letter: 1 });
    });

    it('hands out the milestone starter files', async () => {
      const orders = await http('/starter/orders.js');
      expect(orders.headers.get('content-type')).toContain('javascript');
      expect(await orders.text()).toContain('async function notifyBoard(order)');
      expect(await (await http('/starter/board.js')).text()).toContain('text/event-stream');
      expect((await http('/starter/secrets.txt')).status).toBe(404);
    });
  });
});


describe('Stage 1 additions', () => {
  it('orders the course by stage, so Stage 1 comes before Stage 2', () => {
    const stages = content.modules.map((m) => m.stage);
    expect(stages.indexOf('stage-2')).toBeGreaterThan(stages.lastIndexOf('stage-1'));
    expect(content.lessons[0].module).toBe('learning-with-ai');
    expect(content.lessons.at(-1)!.module).toBe('connecting-services');
  });

  it('can require that a file does NOT contain something, like leftover conflict markers', () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'clean.html'), '<h1>Welcome</h1>');
    writeFileSync(join(dir, 'conflict.html'), '<<<<<<< HEAD\n<h1>A</h1>\n=======\n<h1>B</h1>\n>>>>>>> other');
    const check = (path: string) => checkPractice(dir, [{ path, contains: '<h1>', notContains: '<<<<<<<', hint: '' }]).passed;
    expect(check('clean.html')).toBe(true);
    expect(check('conflict.html')).toBe(false);
  });

  it('runs JavaScript exercises: output, declarations, assertions and errors', async () => {
    const { createContext, runInContext } = await import('node:vm');
    const { JS_HARNESS } = await import('../shared/js-harness.ts');
    const run = (code: string, tests: { name: string; code: string }[]) =>
      JSON.parse(runInContext(`${JS_HARNESS}\nJSON.stringify(__gwRunJs(__code, __tests))`, createContext({ __code: code, __tests: tests }), { timeout: 2000 }));
    const good = run('const x = 2;\nfunction double(n) { return n * 2; }\nconsole.log("hi", [1, 2]);', [
      { name: 'reads declarations', code: 'assert(double(x) === 4, "nope")' },
      { name: 'sees output', code: 'assert(__output() === "hi [1,2]", __output())' },
    ]);
    expect(good.error).toBeNull();
    expect(good.tests.every((t: { passed: boolean }) => t.passed)).toBe(true);
    const failing = run('function double(n) { return n + 2; }', [{ name: 'double', code: 'assert(double(5) === 10, "double(5) should be 10")' }]);
    expect(failing.tests[0]).toMatchObject({ passed: false, message: 'double(5) should be 10' });
    const crashing = run('let a = 1;\nnull.x;', [{ name: 'anything', code: 'assert(true)' }]);
    expect(crashing.error).toMatch(/TypeError.*line 2/);
    expect(crashing.tests[0].passed).toBe(false);
  });

  it('serves the JavaScript runner with a policy that blocks all network access', async () => {
    const { JS_WORKER_CSP } = await import('../shared/js-harness.ts');
    expect(JS_WORKER_CSP).toContain("default-src 'none'");
    expect(JS_WORKER_CSP).not.toMatch(/connect-src|'self'/);
  });
});

describe('prerequisites and the beginner rule', () => {
  it('reads plain ids as essential and objects as written', async () => {
    const { normalizePrerequisites } = await import('../server/content.ts');
    expect(normalizePrerequisites(['a', { id: 'b', need: 'helpful', why: 'background' }, { id: 'c' }])).toEqual([
      { id: 'a', need: 'essential' },
      { id: 'b', need: 'helpful', why: 'background' },
      { id: 'c', need: 'essential' },
    ]);
  });

  it('flags a concept used before any lesson teaches it', async () => {
    const { checkConceptOrder } = await import('../shared/validate.ts');
    const concepts = ['node', 'npm', 'json'].map((id) => ({ id, name: id, definition: id }));
    const lesson = (id: string, teaches: string[], uses: string[], prerequisites: { id: string; need: 'essential' | 'helpful' }[] = []) =>
      ({ id, teaches, uses, prerequisites }) as any;
    expect(checkConceptOrder({ concepts, lessons: [lesson('a', ['node'], []), lesson('b', ['npm'], ['node', 'npm']), lesson('c', ['json'], [])] })).toEqual([]);
    expect(checkConceptOrder({ concepts, lessons: [lesson('a', ['node', 'npm'], [])] })).toContain('concept "json" is in concepts.yaml but no lesson teaches it');
    expect(checkConceptOrder({ concepts, lessons: [lesson('a', ['node', 'npm', 'json'], []), lesson('b', [], ['node'])] })[0]).toMatch(/needs a "teaches" list/);
    expect(checkConceptOrder({ concepts, lessons: [lesson('a', ['npm'], ['json'])] })[0]).toMatch(/uses "json" but nothing before it teaches it/);
    expect(checkConceptOrder({ concepts, lessons: [lesson('a', ['node'], [], [{ id: 'b', need: 'essential' }]), lesson('b', [], [])] })[0]).toMatch(/comes later/);
    expect(checkConceptOrder({ concepts, lessons: [lesson('a', ['node'], []), lesson('b', ['node'], [])] })[0]).toMatch(/already teaches/);
    expect(checkConceptOrder({ concepts, lessons: [lesson('a', ['nope'], [])] })[0]).toMatch(/unknown concept/);
  });

  it('every essential prerequisite in the course comes earlier', () => {
    const position = new Map(content.lessons.map((l, i) => [l.id, i]));
    for (const l of content.lessons) {
      for (const p of l.prerequisites.filter((p) => p.need === 'essential')) expect(position.get(p.id)!).toBeLessThan(position.get(l.id)!);
    }
  });

  it('lists prerequisites with titles and status', () => {
    const { store } = makeStore();
    const withPrereq = content.lessons.find((l) => l.prerequisites.length > 0)!;
    const first = withPrereq.prerequisites[0];
    expect(store.prerequisiteInfo(withPrereq.id)[0]).toMatchObject({ id: first.id, status: 'not_started', title: store.lesson(first.id)!.title });
    passLesson(store, first.id);
    expect(store.prerequisiteInfo(withPrereq.id)[0].status).toBe('completed');
  });
});

describe('rewritten lessons', () => {
  it('flags a lesson finished at an older revision, until it is re-read', () => {
    const { db } = makeStore();
    const id = content.lessons[0].id;
    const store1 = new Store(db, content);
    passLesson(store1, id);
    expect(store1.progress(id).rewritten).toBe(false);
    const bumped = { ...content, lessons: content.lessons.map((l) => (l.id === id ? { ...l, revision: l.revision + 1 } : l)) };
    const store2 = new Store(db, bumped);
    expect(store2.progress(id).rewritten).toBe(true);
    expect(store2.summaries().find((s) => s.id === id)!.rewritten).toBe(true);
    expect(store2.today(true).rewritten.map((l) => l.id)).toContain(id);
    store2.markReread(id);
    expect(store2.progress(id).rewritten).toBe(false);
  });

  it('upgrades a version 1 database without losing progress, treating old completions as revision 1', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const { MIGRATIONS } = await import('../server/db.ts');
    const dir = tempDir();
    const file = join(dir, 'progress.db');
    const old = new DatabaseSync(file);
    old.exec(MIGRATIONS[0]);
    old.exec('PRAGMA user_version = 1');
    const id = content.lessons[0].id;
    old.prepare("INSERT INTO lesson_progress (lesson_id, status, completed_at) VALUES (?, 'completed', '2026-10-01T00:00:00Z')").run(id);
    old.prepare("INSERT INTO problems (lesson_id, message, created_at) VALUES (?, 'What is npm?', '2026-10-02T00:00:00Z')").run(id);
    old.close();

    const db = openDatabase(file, join(dir, 'backups'));
    const store = new Store(db, content);
    expect(store.progress(id).status).toBe('completed');
    expect(store.progress(id).rewritten).toBe(content.lessons[0].revision > 1);
    expect(store.listFeedback()).toMatchObject([{ kind: 'problem', message: 'What is npm?', sentAt: null }]);
    expect(store.progress(id).learnPart).toBe(0);
  });
});

describe('lessons in parts', () => {
  it('splits every lesson into 2 to 4 parts, each with a check', () => {
    for (const l of content.lessons) {
      expect(l.parts.length, l.id).toBeGreaterThanOrEqual(2);
      expect(l.parts.length, l.id).toBeLessThanOrEqual(4);
      for (const p of l.partStats!.parts) expect(p.checks, `${l.id}: ${p.title}`).toBeGreaterThan(0);
    }
  });

  it('remembers which part the learner is on, and never points past the last part', () => {
    const { store } = makeStore();
    const lesson = content.lessons[0];
    expect(store.progress(lesson.id).learnPart).toBe(0);
    store.setLearnPart(lesson.id, 1);
    expect(store.progress(lesson.id).learnPart).toBe(1);
    expect(store.progress(lesson.id).status).toBe('in_progress');
    expect(store.summaries().find((s) => s.id === lesson.id)!.learnPart).toBe(1);
    store.setLearnPart(lesson.id, 99);
    expect(store.progress(lesson.id).learnPart).toBe(lesson.parts.length - 1);
  });
});

describe('feedback for the developer', () => {
  it('sends only new items, with the dates they cover, and can unsend', () => {
    let now = new Date('2026-11-09T10:00:00Z');
    const { store } = makeStore(() => now);
    const [a, b] = content.lessons;
    store.addProblem(a.id, 'What is npm?');
    now = new Date('2026-11-11T10:00:00Z');
    store.saveClarity(b.id, { clarity: 2, unclearConcepts: [], assumed: 'package.json', other: '' });

    const first = store.exportFeedback('Moish')!;
    expect(first.items.map((i) => i.kind).sort()).toEqual(['clarity', 'problem']);
    expect(first.period).toEqual({ from: localDay(new Date('2026-11-09T10:00:00Z')), to: localDay(new Date('2026-11-11T10:00:00Z')) });
    expect(first.learner).toBe('Moish');
    expect(store.listFeedback().every((i) => i.sentAt)).toBe(true);
    expect(store.exportFeedback('Moish')).toBeNull();

    // A new note, two weeks later: only it goes out.
    now = new Date('2026-11-23T10:00:00Z');
    store.addProblem(b.id, 'Lost at the function part');
    const second = store.exportFeedback('Moish')!;
    expect(second.items).toHaveLength(1);
    expect(second.items[0]).toMatchObject({ kind: 'problem', message: 'Lost at the function part' });
    expect(second.previousSend).toBe('2026-11-11T10:00:00.000Z');

    // Sent items are locked until unmarked, then they can be changed and go out again.
    const sentProblem = store.listFeedback().find((i) => i.kind === 'problem' && i.message === 'What is npm?')!;
    expect(store.editFeedback('problem', sentProblem.id, { message: 'changed' })).toBe(false);
    expect(store.deleteFeedback('problem', sentProblem.id)).toBe(false);
    expect(store.unsendFeedback('problem', sentProblem.id).ok).toBe(true);
    expect(store.editFeedback('problem', sentProblem.id, { message: 'What is npm, and what is Node?' })).toBe(true);
    const third = store.exportFeedback('Moish')!;
    expect(third.items).toMatchObject([{ kind: 'problem', message: 'What is npm, and what is Node?', key: 'problem-' + sentProblem.id }]);
  });

  it('keeps one unsent clarity answer per lesson, and starts a new one after sending', () => {
    const { store } = makeStore();
    const id = content.lessons[0].id;
    store.saveClarity(id, { clarity: 3 });
    store.saveClarity(id, { clarity: 4, assumed: 'x' });
    expect(store.listFeedback().filter((i) => i.kind === 'clarity')).toHaveLength(1);
    expect(store.getClarity(id)).toMatchObject({ clarity: 4, assumed: 'x', sentAt: null });
    store.exportFeedback('');
    expect(store.getClarity(id)!.sentAt).not.toBeNull();
    store.saveClarity(id, { clarity: 5 });
    expect(store.listFeedback().filter((i) => i.kind === 'clarity')).toHaveLength(2);
    // The older sent one can't be unmarked while a newer unsent one exists.
    const older = store.listFeedback().find((i) => i.kind === 'clarity' && i.sentAt)!;
    expect(store.unsendFeedback('clarity', older.id).ok).toBe(false);
  });

  it('nudges once a week when something is waiting', () => {
    let now = new Date('2026-11-01T10:00:00Z');
    const { store } = makeStore(() => now);
    expect(store.feedbackStatus()).toMatchObject({ unsent: 0, due: false });
    store.addProblem(content.lessons[0].id, 'x');
    expect(store.feedbackStatus()).toMatchObject({ unsent: 1, due: false });
    now = new Date('2026-11-09T10:00:00Z');
    expect(store.feedbackStatus().due).toBe(true);
    store.exportFeedback('');
    store.addProblem(content.lessons[0].id, 'y');
    expect(store.feedbackStatus()).toMatchObject({ unsent: 1, due: false });
  });

  it('survives a backup and restore', () => {
    const { store } = makeStore();
    store.saveClarity(content.lessons[0].id, { clarity: 2, assumed: 'terminal' });
    const backup = store.exportAll();
    const { store: other } = makeStore();
    other.importAll(JSON.parse(JSON.stringify(backup)));
    expect(other.getClarity(content.lessons[0].id)).toMatchObject({ clarity: 2, assumed: 'terminal' });
  });
});
