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

export async function prepareFixtureLogin(
  page: Page,
  report: ReturnType<typeof createSmokeReport>,
  credentials: { email: string; password: string }
) {
  const email = page.locator('input[name="email"]');
  const password = page.locator('input[name="password"]');
  const show = page.getByRole('button', { name: 'Show password', exact: true });
  const submit = page.locator('form button[type="submit"]');
  report.failedSubstep = 'login_verify_password_toggle';
  await wait(async () => {
    if (await show.isVisible()) await show.click({ timeout: 2000 });
    await wait(password).toHaveAttribute('type', 'text', { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Hide password', exact: true }).click();
  await wait(password).toHaveAttribute('type', 'password');

  report.failedSubstep = 'login_fill_credentials';
  await email.fill(credentials.email);
  await password.fill(credentials.password);
  await wait(email).toHaveValue(credentials.email);
  await wait(password).toHaveValue(credentials.password);
  report.failedSubstep = 'login_wait_submit_enabled';
  await wait(submit).toBeEnabled();
  return submit;
}

export async function submitFixtureLogin(
  page: Page,
  report: ReturnType<typeof createSmokeReport>,
  credentials: { email: string; password: string }
) {
  const submit = await prepareFixtureLogin(page, report, credentials);
  report.failedSubstep = 'login_click_submit';
  const [response] = await Promise.all([
    page.waitForResponse(isResponse(authRoutes.login(), 'POST')),
    submit.click().then(() => {
      report.failedSubstep = 'login_wait_response';
    }),
  ]);
  report.lastHttpStatus = report.loginHttpStatus = response.status();
  report.failedSubstep = 'login_validate_response';
  return response;
}

export async function submitFixtureLogout(
  page: Page,
  report: ReturnType<typeof createSmokeReport>,
  waitForLogout: () => Promise<BrowserResponse>
) {
  report.failedSubstep = 'logout_open_user_menu';
  await page.getByRole('button', { name: 'User menu', exact: true }).click();
  report.failedSubstep = 'logout_click_menu_item';
  const logout = page.getByRole('menuitem', { name: 'Logout', exact: true });
  const [response] = await Promise.all([
    waitForLogout(),
    logout.click().then(() => {
      report.failedSubstep = 'logout_wait_response';
    }),
  ]);
  report.lastHttpStatus = report.logoutHttpStatus = response.status();
  report.failedSubstep = 'logout_validate_response';
  check(response.ok());
}

export async function verifyProtectedLogout(
  page: Page,
  report: ReturnType<typeof createSmokeReport>,
  openProtectedEssays: () => Promise<void>
) {
  report.failedSubstep = 'logout_open_protected_essays';
  await openProtectedEssays();
  report.failedSubstep = 'logout_verify_login_redirect';
  await wait(page).toHaveURL(/\/en\/login(?:\?|$)/);
}

function createEssayForm(page: Page) {
  return page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Create Essay', exact: true }),
  });
}

export function essayEditor(page: Page) {
  return page.getByPlaceholder('Start writing...', { exact: true }).filter({ visible: true });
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

export function createScreenshotWriter(
  evidenceDir: string,
  report: ReturnType<typeof createSmokeReport>
) {
  return async (target: ReturnType<Page['locator']>, filename: string) => {
    await mkdir(evidenceDir, { recursive: true });
    await target.screenshot({ path: join(evidenceDir, filename), animations: 'disabled' });
    report.screenshots.push(filename);
  };
}

async function captureWorkspaceFailure(
  page: Page | undefined,
  evidenceDir: string,
  report: ReturnType<typeof createSmokeReport>,
  kind: 'essay' | 'chat'
) {
  const path = kind === 'essay' ? '/en/essays' : '/en/ai';
  if (!page || page.url() !== `${webOrigin}${path}`) return;
  const dialog = kind === 'essay' ? createEssayForm(page) : undefined;
  const target = dialog && (await dialog.isVisible()) ? dialog : page.locator('main').first();
  if (!(await target.isVisible())) return;

  const filename = `${kind}-failure.png`;
  await mkdir(evidenceDir, { recursive: true });
  await target.screenshot({
    path: join(evidenceDir, filename),
    animations: 'disabled',
    mask: [page.locator('header, [data-sonner-toaster], [data-tour="user-menu"]')],
    timeout: 5000,
  });
  report.screenshots.push(filename);
}

export async function captureStageFailure(
  page: Page | undefined,
  evidenceDir: string,
  report: ReturnType<typeof createSmokeReport>,
  stage: string,
  error: unknown
) {
  if (report.failedSubstep?.startsWith('login_')) {
    report.loginFailureReason = classifyBrowserFailure(error);
    if (!page || page.url() !== `${webOrigin}/en/login?callbackUrl=/en/essays`) return;
    const form = page.locator('form').filter({ has: page.locator('input[name="password"]') });
    if (!(await form.isVisible())) return;
    await mkdir(evidenceDir, { recursive: true });
    const filename = 'login-failure.png';
    await form.screenshot({
      path: join(evidenceDir, filename),
      animations: 'disabled',
      mask: [form.locator('input, textarea')],
      timeout: 5000,
    });
    report.screenshots.push(filename);
  } else if (report.failedSubstep?.startsWith('logout_')) {
    report.logoutFailureReason = classifyBrowserFailure(error);
    if (!page) return;
    const url = new URL(page.url());
    if (
      url.origin !== webOrigin ||
      !['/en/essays', '/en/login', '/en/schools/compare'].includes(url.pathname)
    ) {
      return;
    }
    const target = page.locator('main').first();
    if (!(await target.isVisible())) return;
    await mkdir(evidenceDir, { recursive: true });
    const filename = 'logout-failure.png';
    await target.screenshot({
      path: join(evidenceDir, filename),
      animations: 'disabled',
      mask: [page.locator('header, input, textarea, [role="menu"], [data-sonner-toaster]')],
      timeout: 5000,
    });
    report.screenshots.push(filename);
  } else if (stage === 'ordinary_ai_chat') {
    report.chatFailureReason = classifyBrowserFailure(error);
    await captureWorkspaceFailure(page, evidenceDir, report, 'chat');
  } else if (stage.startsWith('essay_') || stage === 'second_essay') {
    await captureWorkspaceFailure(page, evidenceDir, report, 'essay');
  }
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

export async function prepareOrdinaryChat(
  page: Page,
  report: ReturnType<typeof createSmokeReport>
) {
  report.failedSubstep = 'chat_wait_authenticated_ui';
  await wait(page.getByRole('button', { name: 'User menu', exact: true })).toBeVisible();
  const composer = page.getByPlaceholder('Type your question...', { exact: true });
  const send = page.getByRole('button', { name: 'Send message', exact: true });
  const question =
    'In one short plain-text sentence, explain how an application calendar helps a student. Do not use tools or change any data.';
  report.failedSubstep = 'chat_fill_composer';
  await wait(composer).toBeVisible();
  await wait(composer).toBeEnabled();
  await composer.fill(question);
  await wait(composer).toHaveValue(question);
  report.failedSubstep = 'chat_wait_send_enabled';
  await wait(send).toBeEnabled();
  return send;
}

export async function verifyOrdinaryChat(
  page: Page,
  report: ReturnType<typeof createSmokeReport>,
  request: (click: () => Promise<void>) => Promise<BrowserResponse>
) {
  const send = await prepareOrdinaryChat(page, report);
  report.failedSubstep = 'chat_attach_sse_observer';
  const observation = await observeChat(page);
  try {
    report.failedSubstep = 'chat_click_send';
    const stream = await request(async () => {
      await send.click();
      report.failedSubstep = 'chat_wait_response';
    });
    check((stream.headers()['content-type'] ?? '').includes('text/event-stream'));
    report.failedSubstep = 'chat_wait_stream_done';
    await page.waitForFunction((result) => result.finished, observation, { timeout: 120_000 });
    const { done, forbidden, answer } = await observation.jsonValue();
    const displayPrefix = chatDisplayPrefix(answer);
    check(done && !forbidden && displayPrefix.length >= 12);
    report.failedSubstep = 'chat_verify_rendered_reply';
    const reply = page.locator('.prose:visible').last();
    await wait(reply).toContainText(displayPrefix);
    await wait(page.getByRole('button', { name: 'Stop generating' })).toBeHidden();
    return reply;
  } finally {
    await observation.dispose().catch(() => {});
  }
}

function classifyBrowserFailure(error: unknown) {
  if (!(error instanceof Error)) return 'unexpected_error';
  const message = error.message;
  const reasons = [
    [/strict mode violation/i, 'multiple_matching_controls'],
    [/intercepts pointer events/i, 'pointer_intercepted'],
    [/outside of the viewport/i, 'outside_viewport'],
    [/element is not enabled|toBeEnabled/i, 'control_disabled'],
    [/element is not visible|toBeVisible/i, 'control_hidden'],
    [/__name is not defined/i, 'observer_serialization_error'],
    [/timeout|timed out/i, 'timeout'],
    [/check_failed/, 'assertion_failed'],
  ] as const;
  return reasons.find(([pattern]) => pattern.test(message))?.[1] ?? 'unexpected_error';
}

export function createSmokeReport(runMode: 'full' | 'chat_and_core' | 'logout_only' = 'full') {
  return {
    schemaVersion: 1,
    runMode,
    startedAt: new Date().toISOString(),
    stages: [] as string[],
    failedStage: null as string | null,
    failedSubstep: null as string | null,
    chatFailureReason: null as string | null,
    loginFailureReason: null as string | null,
    logoutFailureReason: null as string | null,
    react185: false,
    registrationHttpStatus: null as number | null,
    loginHttpStatus: null as number | null,
    logoutHttpStatus: null as number | null,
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
