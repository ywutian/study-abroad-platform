import { expect, type Page, type Response as BrowserResponse } from '@playwright/test';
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
