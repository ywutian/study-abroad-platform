import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page, type Response as BrowserResponse } from '@playwright/test';
import { unwrapAcceptancePayload } from '../apps/api/scripts/ai-agent-harness-acceptance-support';
import {
  authRoutes,
  essayAiRoutes,
  profileRoutes,
  schoolListRoutes,
} from '../packages/shared/src/constants/api-routes';

export const webOrigin = 'https://www.lumniedu.com';
export const apiBases = [
  'https://study-abroad-api-1032896108391.us-central1.run.app/api/v1',
  'https://study-abroad-api-kfazdxtptq-uc.a.run.app/api/v1',
] as const;
export const apiOrigins = apiBases.map((base) => new URL(base).origin);
export const userPath = '/users/me';
export const aiDataPath = '/ai-agent/user-data';
export const chatPath = '/ai-agent/chat';
export const aiPaths = [essayAiRoutes.review(), essayAiRoutes.suggestEdits(), chatPath];
export const browserPosts = new Set([
  authRoutes.login(),
  authRoutes.logout(),
  authRoutes.refresh(),
  profileRoutes.essays(),
  schoolListRoutes.list(),
]);
export const schools = [
  { name: 'Stanford University', deadline: 'Jan 5, 2027' },
  { name: 'Massachusetts Institute of Technology', deadline: 'Jan 4, 2027' },
] as const;
export const wait = expect.configure({ timeout: 15_000 });

export function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('check_failed');
}

export function record(value: unknown): Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}

export function id(value: unknown): string {
  check(typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value));
  return value;
}

export function apiPath(url: string): string | undefined {
  const target = new URL(url);
  if (!target.pathname.startsWith('/api/v1/')) return;
  if (target.origin !== webOrigin && !apiOrigins.includes(target.origin)) return;
  return target.pathname.slice('/api/v1'.length);
}

export function isResponse(path: string, method: string) {
  return (response: BrowserResponse) =>
    apiPath(response.url()) === path && response.request().method() === method;
}

function createEssayForm(page: Page) {
  return page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Create Essay', exact: true }),
  });
}

export function essayEditor(page: Page) {
  return page.getByPlaceholder('Start writing...', { exact: true }).filter({ visible: true });
}

async function finishEssayFormTour(page: Page, required: boolean) {
  const guide = page.locator('.driver-popover');
  if (required) {
    await wait(guide).toBeVisible();
  } else {
    try {
      await guide.waitFor({ state: 'visible', timeout: 2000 });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') return false;
      throw error;
    }
  }
  const advance = guide.locator('.driver-popover-next-btn');
  for (const label of ['Next', 'Done']) {
    await wait(advance).toHaveText(label);
    await advance.click();
  }
  await wait(guide).toBeHidden();
  return true;
}

export async function fillEssayForm(
  page: Page,
  report: ReturnType<typeof createSmokeReport>,
  title: string,
  content: string
) {
  report.failedSubstep = 'open_essay_form';
  await page.locator('[data-tour="essay-new"]').click();
  const form = createEssayForm(page);
  report.failedSubstep = 'show_essay_form';
  await wait(form).toBeVisible();
  report.failedSubstep = 'finish_essay_form_tour';
  const completedTour = await finishEssayFormTour(page, report.essayFormToursCompleted === 0);
  if (completedTour) report.essayFormToursCompleted++;
  report.failedSubstep = 'fill_essay_title';
  await form.getByPlaceholder('Enter essay title').fill(title);
  report.failedSubstep = 'fill_essay_content';
  await form.getByPlaceholder('Start writing...').fill(content);
  return form;
}

export async function createEssay(
  page: Page,
  report: ReturnType<typeof createSmokeReport>,
  title: string,
  content: string
) {
  const form = await fillEssayForm(page, report, title, content);
  report.failedSubstep = 'create_essay_request';
  const [response] = await Promise.all([
    page.waitForResponse(isResponse(profileRoutes.essays(), 'POST')),
    form.getByRole('button', { name: 'Save', exact: true }).click(),
  ]);
  report.lastHttpStatus = response.status();
  report.failedSubstep = 'create_essay_response';
  check(response.ok());
  const created = record(unwrapAcceptancePayload(await response.json()));
  check(created.title === title && created.content === content);
  const essayId = id(created.id);
  report.failedSubstep = 'create_essay_readback';
  await wait(form).toBeHidden();
  await wait(essayEditor(page)).toHaveValue(content);
  report.failedSubstep = null;
  return essayId;
}

export async function captureEssayFailure(
  page: Page | undefined,
  evidenceDir: string,
  report: ReturnType<typeof createSmokeReport>
) {
  if (!page || page.url() !== `${webOrigin}/en/essays`) return;
  const dialog = createEssayForm(page);
  const target = (await dialog.isVisible()) ? dialog : page.locator('main').first();
  if (!(await target.isVisible())) return;

  const filename = 'essay-failure.png';
  await mkdir(evidenceDir, { recursive: true });
  await target.screenshot({
    path: join(evidenceDir, filename),
    animations: 'disabled',
    mask: [page.locator('header, [data-sonner-toaster], [data-tour="user-menu"]')],
    timeout: 5000,
  });
  report.screenshots.push(filename);
}

export function observeReact185(page: Page, report: ReturnType<typeof createSmokeReport>) {
  const observe = (message: string) => {
    if (/Minified React error #185|Maximum update depth exceeded/i.test(message)) {
      report.react185 = true;
    }
  };
  page.on('pageerror', (error) => observe(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') observe(message.text());
  });
}

export function chatDisplayPrefix(answer: string) {
  return answer
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

export function observeChat(page: Page) {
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

export function createSmokeReport() {
  return {
    schemaVersion: 1,
    startedAt: new Date().toISOString(),
    stages: [] as string[],
    failedStage: null as string | null,
    failedSubstep: null as string | null,
    react185: false,
    essayFormToursCompleted: 0,
    registrationHttpStatus: null as number | null,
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
}
