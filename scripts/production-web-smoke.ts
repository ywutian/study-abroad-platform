import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, expect, type Page, type Response as BrowserResponse } from '@playwright/test';
import { unwrapAcceptancePayload } from '../apps/api/scripts/ai-agent-harness-acceptance-support';
import {
  authRoutes,
  essayAiRoutes,
  profileRoutes,
  schoolListRoutes,
  timelineRoutes,
} from '../packages/shared/src/constants/api-routes';

const webOrigin = 'https://www.lumniedu.com';
const apiBases = [
  'https://study-abroad-api-1032896108391.us-central1.run.app/api/v1',
  'https://study-abroad-api-kfazdxtptq-uc.a.run.app/api/v1',
] as const;
const apiOrigins = apiBases.map((base) => new URL(base).origin);
const userPath = '/users/me';
const aiDataPath = '/ai-agent/user-data';
const chatPath = '/ai-agent/chat';
const aiPaths = [essayAiRoutes.review(), essayAiRoutes.suggestEdits(), chatPath];
const browserPosts = new Set([
  authRoutes.login(),
  authRoutes.logout(),
  authRoutes.refresh(),
  profileRoutes.essays(),
  schoolListRoutes.list(),
]);
const schools = [
  { name: 'Stanford University', deadline: 'Jan 5, 2027' },
  { name: 'Massachusetts Institute of Technology', deadline: 'Jan 4, 2027' },
] as const;
const wait = expect.configure({ timeout: 15_000 });

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('check_failed');
}

function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

function id(value: unknown): string {
  check(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value));
  return value;
}

function apiPath(url: string): string | undefined {
  const target = new URL(url);
  if (!target.pathname.startsWith('/api/v1/')) return;
  if (target.origin !== webOrigin && !apiOrigins.includes(target.origin)) return;
  return target.pathname.slice('/api/v1'.length);
}

function isResponse(path: string, method: string) {
  return (response: BrowserResponse) =>
    apiPath(response.url()) === path && response.request().method() === method;
}

function observeChat(page: Page) {
  return page.evaluateHandle(
    ({ path, origins }) => {
      const observed = { finished: false, done: false, forbidden: false, answer: '' };
      const maxBytes = 16 * 1024;
      const forbiddenTypes = ['error', 'approval_required', 'run_paused', 'tool_start'];
      const originalFetch = window.fetch.bind(window);

      const watcher = {
        async observe(response: Response) {
          const reader = response.body?.getReader();
          const decoder = new TextDecoder();
          let bytes = 0;
          let buffer = '';
          try {
            while (reader && bytes < maxBytes) {
              const packet = await reader.read();
              if (packet.done) break;
              const kept = packet.value.subarray(0, maxBytes - bytes);
              bytes += kept.byteLength;
              buffer += decoder.decode(kept, { stream: true });
              for (
                let newline = buffer.indexOf('\n');
                newline >= 0;
                newline = buffer.indexOf('\n')
              ) {
                const line = buffer.slice(0, newline);
                buffer = buffer.slice(newline + 1);
                if (!line.startsWith('data:')) continue;
                const data = line.slice('data:'.length).trim();
                if (data === '[DONE]') return;
                const event = JSON.parse(data) as {
                  type?: string;
                  content?: unknown;
                  response?: { message?: unknown };
                };
                if (event.type === 'done') {
                  if (!observed.answer && typeof event.response?.message === 'string') {
                    observed.answer = event.response.message.slice(0, 512);
                  }
                  observed.done = true;
                  return;
                }
                if (event.type && forbiddenTypes.includes(event.type)) {
                  observed.forbidden = true;
                  return;
                }
                if (event.type === 'content' && typeof event.content === 'string') {
                  observed.answer += event.content.slice(0, 512 - observed.answer.length);
                }
              }
            }
          } finally {
            observed.finished = true;
            // The application cancels its own reader on done. Release the clone too.
            void reader?.cancel().catch(() => {});
          }
        },
      };

      window.fetch = async (...args) => {
        const response = await originalFetch(...args);
        const [input, init] = args;
        const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
        const url = response.url && new URL(response.url);
        if (method === 'POST' && url && origins.includes(url.origin) && url.pathname === path) {
          window.fetch = originalFetch;
          try {
            void watcher.observe(response.clone()).catch(() => {
              observed.finished = true;
            });
          } catch {
            observed.finished = true;
          }
        }
        return response;
      };
      return observed;
    },
    { path: `/api/v1${chatPath}`, origins: [webOrigin, ...apiOrigins] }
  );
}

async function main() {
  const webBase = process.env.LUMNI_SMOKE_WEB_BASE ?? webOrigin;
  const apiBase = process.env.LUMNI_SMOKE_API_BASE ?? apiBases[0];
  if (
    process.argv.slice(2).join(' ') !== '--production' ||
    webBase !== webOrigin ||
    !apiBases.some((candidate) => candidate === apiBase)
  ) {
    console.log(JSON.stringify({ pass: false, stage: 'configuration' }));
    process.exitCode = 2;
    return;
  }

  const nonce = randomBytes(16).toString('hex');
  const email = `web-smoke-${nonce}@example.invalid`;
  const password = `Smoke9!${randomBytes(24).toString('hex')}`;
  const titles = [`Calendar draft ${nonce}`, `Campus draft ${nonce}`];
  const firstDraft =
    'I helped our school library, where we was organizing a weekend book exchange.';
  const nextDrafts = [
    `${firstDraft} I sorted the donations by reading level.`,
    `${firstDraft} I sorted the donations by reading level and invited two classmates to help.`,
  ];
  const secondDraft = 'I kept a notebook of the birds I noticed on walks near our neighborhood.';
  const credentials = { email, password };
  const evidenceDir = join(process.cwd(), 'e2e-report', 'production-web-smoke');
  const report = {
    schemaVersion: 1,
    startedAt: new Date().toISOString(),
    stages: [] as string[],
    failedStage: null as string | null,
    lastHttpStatus: null as number | null,
    aiRequests: 0,
    saveRequests: 0,
    screenshots: [] as string[],
    cleanup: {
      failures: [] as string[],
      identityVerified: false,
      essaysDeleted: 0,
      essaysEmpty: false,
      versionsInaccessible: false,
      schoolListDeleted: 0,
      schoolListEmpty: false,
      timelinesDeleted: 0,
      timelinesEmpty: false,
      scoresEmpty: false,
      aiDataEmpty: false,
      standardLogout: false,
      accountSoftDeleted: false,
      authenticationRevoked: false,
      browserClosed: false,
    },
    pass: false,
  };
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let registrationAttempted = false;
  let userId: string | undefined;
  let token: string | undefined;
  let savedSchoolId: string | undefined;
  let permittedAiPath: string | undefined;
  let browserGuardRejected = false;
  let stage = 'browser';
  let browserTimedOut = false;
  const browserDeadline = setTimeout(() => {
    browserTimedOut = true;
    void browser?.close().catch(() => {});
  }, 7 * 60_000);

  async function request(path: string, method = 'GET', body?: unknown) {
    const res = await fetch(`${apiBase}${path}`, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    report.lastHttpStatus = res.status;
    return res;
  }

  async function payload(response: BrowserResponse | Response) {
    check(typeof response.ok === 'function' ? response.ok() : response.ok);
    return unwrapAcceptancePayload(await response.json());
  }

  function matchesIdentity(value: unknown): string {
    const user = record(value);
    check(user.role === 'USER' && user.email === email);
    const actualId = id(user.id);
    check(!userId || actualId === userId);
    return actualId;
  }

  function captureSession(data: unknown) {
    const session = record(data);
    userId = matchesIdentity(session.user);
    check(typeof session.accessToken === 'string' && session.accessToken.length > 0);
    token = session.accessToken;
  }

  async function list(path: string) {
    const value = await payload(await request(path));
    check(Array.isArray(value));
    return value.map(record);
  }

  async function runAi(page: Page, path: string, click: () => Promise<void>) {
    permittedAiPath = path;
    try {
      const [response] = await Promise.all([
        page.waitForResponse(isResponse(path, 'POST'), { timeout: 120_000 }),
        click(),
      ]);
      report.lastHttpStatus = response.status();
      check(response.ok());
      return response;
    } finally {
      permittedAiPath = undefined;
    }
  }

  async function screenshot(target: ReturnType<Page['locator']>, filename: string) {
    await target.screenshot({ path: join(evidenceDir, filename), animations: 'disabled' });
    report.screenshots.push(filename);
  }

  try {
    browser = await chromium.launch({ headless: true, timeout: 30_000 });
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      serviceWorkers: 'block',
    });
    await context.route('**/*', (route) => {
      const req = route.request();
      const method = req.method();
      const url = new URL(req.url());
      const path = apiPath(req.url());
      if (req.isNavigationRequest() && url.origin !== webOrigin) {
        browserGuardRejected = true;
        return route.abort();
      }
      if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
        if (path && /\/(?:ai-recommend|ai-analysis)(?:\/|$)/.test(path)) return route.abort();
        return route.continue();
      }
      // Third-party telemetry is outside the fixture; never forward its writes.
      if (url.origin !== webOrigin && !apiOrigins.includes(url.origin)) return route.abort();
      if (method === 'POST' && path && aiPaths.includes(path)) {
        if (path === permittedAiPath && report.aiRequests < 4) {
          permittedAiPath = undefined;
          report.aiRequests++;
          return route.continue();
        }
      } else if (
        (method === 'POST' && path && browserPosts.has(path)) ||
        (method === 'PUT' && /^\/profiles\/me\/essays\/[a-zA-Z0-9_-]{1,80}$/.test(path ?? ''))
      ) {
        return route.continue();
      }
      // Other feature writes or further model calls never run in this context.
      browserGuardRejected = true;
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    const goto = async (path: string) => {
      await page.goto(`${webBase}/en${path}`, { waitUntil: 'domcontentloaded' });
      check(new URL(page.url()).origin === webOrigin);
    };
    const login = async () => {
      await goto('/login?callbackUrl=/en/essays');
      await page.locator('input[name="email"]').fill(email);
      await page.locator('input[name="password"]').fill(password);
      const [response] = await Promise.all([
        page.waitForResponse(isResponse(authRoutes.login(), 'POST')),
        page.locator('form button[type="submit"]').click(),
      ]);
      report.lastHttpStatus = response.status();
      captureSession(await payload(response));
      await wait(page).toHaveURL(`${webBase}/en/essays`);
    };
    const logout = async () => {
      await page.getByRole('button', { name: 'User menu', exact: true }).click();
      const [response] = await Promise.all([
        page.waitForResponse(isResponse(authRoutes.logout(), 'POST')),
        page.getByRole('menuitem', { name: 'Logout', exact: true }).click(),
      ]);
      report.lastHttpStatus = response.status();
      check(response.ok());
    };
    const editor = () =>
      page.getByPlaceholder('Start writing...', { exact: true }).filter({ visible: true });
    const selectEssay = (title: string) =>
      page.getByRole('button', { name: new RegExp(title) }).click();
    const createEssay = async (title: string, text: string) => {
      await page.locator('[data-tour="essay-new"]').click();
      const form = page.getByRole('dialog', { name: 'Create Essay' });
      await form.getByPlaceholder('Enter essay title').fill(title);
      await form.getByPlaceholder('Start writing...').fill(text);
      const [response] = await Promise.all([
        page.waitForResponse(isResponse(profileRoutes.essays(), 'POST')),
        form.getByRole('button', { name: 'Save', exact: true }).click(),
      ]);
      report.lastHttpStatus = response.status();
      const created = record(await payload(response));
      check(created.title === title && created.content === text);
      await wait(form).toBeHidden();
      await wait(editor()).toHaveValue(text);
      return id(created.id);
    };

    stage = 'register';
    registrationAttempted = true;
    captureSession(
      await payload(await request(authRoutes.register(), 'POST', { ...credentials, locale: 'en' }))
    );
    matchesIdentity(await payload(await request(userPath)));
    report.stages.push(stage);

    stage = 'login';
    await login();
    report.stages.push(stage);

    stage = 'essay_autosave';
    const firstEssayId = await createEssay(titles[0], firstDraft);
    for (const text of nextDrafts) {
      const [response] = await Promise.all([
        page.waitForResponse(isResponse(profileRoutes.essay(firstEssayId), 'PUT')),
        editor().fill(text),
      ]);
      report.lastHttpStatus = response.status();
      check(record(await payload(response)).content === text);
      report.saveRequests++;
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await selectEssay(titles[0]);
    await wait(editor()).toHaveValue(nextDrafts[1]);
    await logout();
    await login();
    await selectEssay(titles[0]);
    await wait(editor()).toHaveValue(nextDrafts[1]);
    report.stages.push(stage);

    stage = 'second_essay';
    const secondEssayId = await createEssay(titles[1], secondDraft);
    check(secondEssayId !== firstEssayId);
    await selectEssay(titles[0]);
    await wait(editor()).toHaveValue(nextDrafts[1]);
    await mkdir(evidenceDir, { recursive: true });
    await screenshot(editor(), 'essay-editor.png');
    report.stages.push(stage);

    stage = 'schools';
    const schoolIds: string[] = [];
    for (const school of schools) {
      await goto('/schools');
      await page
        .getByPlaceholder('Search school names...', { exact: true })
        .filter({ visible: true })
        .fill(school.name);
      await page
        .getByRole('link', { name: school.name, exact: true })
        .filter({ visible: true })
        .first()
        .click();
      await wait(page).toHaveURL(/\/en\/schools\/[a-zA-Z0-9_-]+$/);
      const schoolId = id(new URL(page.url()).pathname.split('/').at(-1));
      schoolIds.push(schoolId);
      await wait(
        page.getByRole('heading', { name: school.name, exact: true }).first()
      ).toBeVisible();
      await wait(page.getByText(school.deadline, { exact: true }).first()).toBeVisible();
      if (!savedSchoolId) {
        savedSchoolId = schoolId;
        await page.getByRole('button', { name: 'Bookmark', exact: true }).click();
        const [response] = await Promise.all([
          page.waitForResponse(isResponse(schoolListRoutes.list(), 'POST')),
          page.getByRole('menuitem', { name: 'Regular Decision (RD)', exact: true }).click(),
        ]);
        report.lastHttpStatus = response.status();
        check(record(await payload(response)).schoolId === schoolId);
        await wait(page.getByRole('button', { name: 'Bookmarked', exact: true })).toBeVisible();
      }
    }
    check(new Set(schoolIds).size === schools.length);
    await goto(`/schools/compare?${new URLSearchParams({ ids: schoolIds.join(',') })}`);
    const comparison = page.getByRole('table');
    for (const school of schools) {
      await wait(
        comparison.getByRole('columnheader', { name: new RegExp(school.name) })
      ).toBeVisible();
    }
    await wait(comparison.getByRole('row', { name: /Retention Rate/ })).toBeVisible();
    await wait(comparison.getByRole('row', { name: /QS Ranking/ })).toBeVisible();
    await screenshot(comparison, 'school-comparison.png');
    check((await list(schoolListRoutes.list())).some((item) => item.schoolId === savedSchoolId));
    report.stages.push(stage);

    await goto('/essays');
    await selectEssay(titles[0]);
    await wait(editor()).toHaveValue(nextDrafts[1]);

    stage = 'essay_review';
    const review = record(
      await payload(
        await runAi(page, essayAiRoutes.review(), () =>
          page.getByRole('button', { name: 'AI Review', exact: true }).click()
        )
      )
    );
    check(
      typeof review.overallScore === 'number' &&
        review.overallScore >= 0 &&
        review.overallScore <= 10
    );
    check(typeof review.verdict === 'string' && review.verdict.trim().length > 0);
    await page.getByRole('tab', { name: 'Review', exact: true }).click();
    const reviewPanel = page.getByRole('tabpanel', { name: 'Review' });
    await wait(reviewPanel.getByText(`${review.overallScore}/10`, { exact: true })).toBeVisible();
    await screenshot(reviewPanel, 'essay-review.png');
    report.stages.push(stage);

    stage = 'essay_suggestions';
    const edits = record(
      await payload(
        await runAi(page, essayAiRoutes.suggestEdits(), () =>
          page
            .getByRole('button', { name: 'Suggest edits', exact: true })
            .filter({ visible: true })
            .first()
            .click()
        )
      )
    );
    check(Array.isArray(edits.suggestions) && edits.suggestions.length > 0);
    const proposed = record(edits.suggestions[0]).replacementText;
    check(typeof proposed === 'string' && proposed.trim().length > 0);
    await page.getByRole('tab', { name: 'Suggestions', exact: true }).click();
    await wait(page.getByText(proposed, { exact: true })).toBeVisible();
    report.stages.push(stage);

    stage = 'ordinary_ai_chat';
    await goto('/ai');
    await page
      .getByPlaceholder('Type your question...', { exact: true })
      .fill(
        'In one short sentence, explain how an application calendar helps a student. Do not use tools or change any data.'
      );
    const observation = await observeChat(page);
    const stream = await runAi(page, chatPath, () =>
      page.getByRole('button', { name: 'Send message', exact: true }).click()
    );
    check((stream.headers()['content-type'] ?? '').includes('text/event-stream'));
    await page.waitForFunction((result) => result.finished, observation, { timeout: 120_000 });
    const { done, forbidden, answer } = await observation.jsonValue();
    await observation.dispose();
    check(done && !forbidden && answer.trim().length >= 12);
    await wait(page.locator('.prose:visible').last()).toContainText(answer.trim().slice(0, 24));
    await wait(page.getByRole('button', { name: 'Stop generating' })).toBeHidden();
    check(report.aiRequests === 3 && !browserGuardRejected);
    report.stages.push(stage);

    stage = 'logout';
    await logout();
    await goto('/essays');
    await wait(page).toHaveURL(/\/en\/login(?:\?|$)/);
    report.cleanup.standardLogout = true;
    report.stages.push(stage);
  } catch {
    report.failedStage = browserTimedOut ? 'browser_timeout' : stage;
  } finally {
    clearTimeout(browserDeadline);
    try {
      if (browser) {
        await browser.close();
        report.cleanup.browserClosed = true;
      }
    } catch {
      report.cleanup.failures.push('browser_cleanup');
      report.failedStage ??= 'browser_cleanup';
    }

    if (registrationAttempted) {
      const cleanup = report.cleanup;
      try {
        const current = token ? await request(userPath).catch(() => undefined) : undefined;
        if (current?.ok) {
          matchesIdentity(await payload(current));
        } else {
          token = undefined;
          captureSession(await payload(await request(authRoutes.login(), 'POST', credentials)));
          matchesIdentity(await payload(await request(userPath)));
        }
        cleanup.identityVerified = true;
        const retire = async (label: string, action: () => Promise<void>) => {
          try {
            await action();
          } catch {
            cleanup.failures.push(label);
            report.failedStage ??= label;
          }
        };
        await retire('cleanup_essays', async () => {
          const essays = await list(profileRoutes.essays());
          check(
            essays.length <= 2 && essays.every((essay) => titles.includes(String(essay.title)))
          );
          const ids = essays.map((essay) => id(essay.id));
          for (const essayId of ids) {
            check((await request(profileRoutes.essay(essayId), 'DELETE')).ok);
            cleanup.essaysDeleted++;
          }
          cleanup.essaysEmpty = (await list(profileRoutes.essays())).length === 0;
          cleanup.versionsInaccessible = (
            await Promise.all(ids.map((essayId) => request(profileRoutes.essayRevisions(essayId))))
          ).every((res) => res.status === 404);
          check(cleanup.essaysEmpty && cleanup.versionsInaccessible);
        });
        await retire('cleanup_school_list', async () => {
          const entries = await list(schoolListRoutes.list());
          check(entries.length <= 1 && entries.every((entry) => entry.schoolId === savedSchoolId));
          for (const entry of entries) {
            check((await request(schoolListRoutes.byId(id(entry.id)), 'DELETE')).ok);
            cleanup.schoolListDeleted++;
          }
          cleanup.schoolListEmpty = (await list(schoolListRoutes.list())).length === 0;
          check(cleanup.schoolListEmpty);
        });
        await retire('cleanup_timelines', async () => {
          // Bookmarking a school also creates its application timeline and tasks.
          const timelines = await list(timelineRoutes.mine());
          check(timelines.every((timeline) => timeline.schoolId === savedSchoolId));
          for (const timeline of timelines) {
            check((await request(`${timelineRoutes.mine()}/${id(timeline.id)}`, 'DELETE')).ok);
            cleanup.timelinesDeleted++;
          }
          cleanup.timelinesEmpty = (await list(timelineRoutes.mine())).length === 0;
          check(cleanup.timelinesEmpty);
        });
        await retire('cleanup_scores', async () => {
          // This path does not need a score or a manually populated profile.
          cleanup.scoresEmpty = (await list(profileRoutes.testScores())).length === 0;
          check(cleanup.scoresEmpty);
        });
        await retire('cleanup_ai_data', async () => {
          check((await request(`${aiDataPath}/all`, 'DELETE')).ok);
          const stats = record(await payload(await request(`${aiDataPath}/stats`)));
          cleanup.aiDataEmpty = [
            'totalMemories',
            'totalConversations',
            'totalMessages',
            'totalEntities',
          ].every((key) => stats[key] === 0);
          check(cleanup.aiDataEmpty);
        });
        await retire('deactivate_account', async () => {
          matchesIdentity(await payload(await request(userPath)));
          check((await request(userPath, 'DELETE', { password })).ok);
          cleanup.accountSoftDeleted = true;
          const status = (await request(userPath)).status;
          cleanup.authenticationRevoked = [401, 403, 404].includes(status);
          check(cleanup.authenticationRevoked);
        });
      } catch {
        cleanup.failures.push('cleanup_identity');
        report.failedStage ??= 'cleanup_identity';
      }
    }
    token = undefined;
    report.pass = report.failedStage === null && report.cleanup.accountSoftDeleted;
    console.log(JSON.stringify(report));
    if (!report.pass) process.exitCode = 1;
  }
}

void main().catch(() => {
  console.log(JSON.stringify({ pass: false, stage: 'runner' }));
  process.exitCode = 1;
});
