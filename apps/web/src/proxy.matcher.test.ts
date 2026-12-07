import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server.js';
import { describe, expect, it, vi } from 'vitest';

// proxy.ts only needs these at request time; mocking them lets us import the
// REAL exported config (the artifact under guard) without the Next runtime.
vi.mock('next-intl/middleware', () => ({ default: () => () => null }));
vi.mock('next/server', () => ({ NextRequest: class {}, NextResponse: class {} }));

import { config } from './proxy';

/**
 * Guards the proxy matcher against re-intercepting root public assets.
 *
 * Incident (2026-06): the matcher matched /sw.js, so the proxy 307-locale-
 * redirected it. Browsers reject redirected service-worker scripts, which
 * permanently pinned every previously-installed SW (registered since the
 * 2026-01 scaffold via next-pwa) with a stale precache — affected visitors
 * could no longer navigate after deploys ("页面无法跳转") while clean
 * profiles worked. Redirected robots.txt/sitemap.xml also hid the site from
 * crawlers. If one of the "must NOT match" cases below starts matching, that
 * incident comes back.
 */
describe('proxy config.matcher', () => {
  it.each([
    '/sw.js',
    '/workbox-2191059d.js',
    '/workbox-abc123.js.map',
    '/manifest.json',
    '/robots.txt',
    '/sitemap.xml',
    '/favicon.ico',
    '/.well-known/apple-app-site-association',
    '/api/v1/auth/login',
    '/_next/static/chunks/main.js',
    '/_next/image',
    '/globe.svg',
    '/og-image.png',
    // Full palette sheet (app/theme.css/route.ts). A 307 to /{locale}/theme.css
    // 404s it, and every palette outside CRITICAL_COLOR_PALETTE_IDS then renders
    // with undefined --ds-* variables. Only the pathname is listed — Next
    // matches on pathname, so the `?v=<hash>` the layout appends is irrelevant.
    '/theme.css',
    '/fonts/inter-normal-cyrillic.woff2',
    '/fonts/newsreader-italic-latin.woff2?version=1',
    '/fonts/inter-ofl.txt',
    '/fonts/newsreader-ofl.txt',
  ])('does NOT match %s (served without locale redirect)', (path) => {
    expect(unstable_doesMiddlewareMatch({ config, url: path })).toBe(false);
  });

  it.each([
    '/',
    '/zh',
    '/en/dashboard',
    '/zh/schools',
    '/login',
    '/zh/admin/users',
    '/en/prediction',
    '/fonts/other/private',
    '/fonts/other/private.woff2',
    '/fonts/private.txt',
  ])('still matches %s (locale + CSP middleware must run)', (path) => {
    expect(unstable_doesMiddlewareMatch({ config, url: path })).toBe(true);
  });
});
