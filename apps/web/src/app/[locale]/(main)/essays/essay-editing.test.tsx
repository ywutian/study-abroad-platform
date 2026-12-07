import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { profileRoutes } from '@study-abroad/shared';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TourProvider } from '@/components/features/onboarding/tour-provider';
import { QueryProvider } from '@/components/providers/query-provider';
import { apiClient } from '@/lib/api';
import messages from '@/messages/en.json';
import { setAuthFromLogin, useAuthStore } from '@/stores/auth';
import type { Essay } from '@/types/essay';
import EssaysPage from './page';

const route = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock('@/lib/i18n/navigation', () => ({
  Link: 'a',
  usePathname: () => '/essays',
  useRouter: () => route,
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
}));

// The header imports the global feature barrel, including unrelated PDF upload code.
vi.mock('@/components/layout/header', () => ({ Header: () => null }));

vi.mock('@/lib/api', () => ({
  apiClient: { get: vi.fn(), put: vi.fn() },
}));

const first: Essay = {
  id: 'first',
  title: 'First application draft',
  content: 'Private first essay body.',
  createdAt: '2026-11-25T12:00:00Z',
  updatedAt: '2026-11-25T12:00:00Z',
};

const second: Essay = {
  ...first,
  id: 'second',
  title: 'Second application draft',
  content: 'Private second essay body.',
};

const editorPlaceholder = messages.essays.placeholder.content;

function renderEssays() {
  let cache: QueryClient | undefined;
  function Page() {
    cache = useQueryClient();
    return <EssaysPage />;
  }

  render(
    <NextIntlClientProvider
      locale="en"
      messages={messages}
      timeZone="UTC"
      formats={{
        dateTime: {
          short: { dateStyle: 'short' },
          medium: { dateStyle: 'medium' },
        },
      }}
    >
      <QueryProvider>
        <TourProvider>
          <Page />
        </TourProvider>
      </QueryProvider>
    </NextIntlClientProvider>
  );

  return () => cache?.getQueryData<Essay[]>(['essays']);
}

function editor() {
  return screen.getAllByPlaceholderText(editorPlaceholder)[0];
}

describe('essay editing', () => {
  let savedEssays: Essay[];
  let finishFirstSave: () => void;

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    savedEssays = [first, second];
    setAuthFromLogin(
      { id: 'writer', email: 'writer@example.test', role: 'USER', emailVerified: true, locale: 'en' },
      'session-token'
    );
    vi.mocked(apiClient.get).mockImplementation(async (path) =>
      path === profileRoutes.essays() ? savedEssays : []
    );
    vi.mocked(apiClient.put).mockImplementation((path, body) => {
      return new Promise<Essay>((resolve) => {
        finishFirstSave = () => {
          const previous = savedEssays.find((essay) => path === profileRoutes.essay(essay.id));
          if (!previous) throw new Error(`Unexpected essay update: ${path}`);
          const updated = {
            ...previous,
            ...(body as Partial<Essay>),
            updatedAt: '2026-11-25T13:00:00Z',
          };
          savedEssays = savedEssays.map((essay) => (essay.id === updated.id ? updated : essay));
          resolve(updated);
        };
      });
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('waits for typing to settle before saving the latest text', async () => {
    renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    vi.useFakeTimers();

    fireEvent.change(editor(), { target: { value: 'A revised essay draft.' } });
    await act(async () => vi.advanceTimersByTimeAsync(800));
    fireEvent.change(editor(), { target: { value: 'A complete revised essay draft.' } });
    await act(async () => vi.advanceTimersByTimeAsync(800));

    expect(apiClient.put).toHaveBeenCalledTimes(0);
    await act(async () => vi.advanceTimersByTimeAsync(400));
    expect(apiClient.put).toHaveBeenCalledExactlyOnceWith(
      profileRoutes.essay(first.id),
      expect.objectContaining({ content: 'A complete revised essay draft.' })
    );
  });

  it('preserves a newer edit when the previous request finishes', async () => {
    renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    vi.useFakeTimers();

    fireEvent.change(editor(), { target: { value: 'First revision.' } });
    await act(async () => vi.advanceTimersByTimeAsync(1300));
    const finishPendingSave = finishFirstSave;
    expect(apiClient.put).toHaveBeenCalledExactlyOnceWith(
      profileRoutes.essay(first.id),
      expect.objectContaining({ content: 'First revision.' })
    );

    fireEvent.change(editor(), { target: { value: 'Second revision.' } });
    await act(async () => {
      finishPendingSave();
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(editor()).toHaveValue('Second revision.');

    await act(async () => vi.advanceTimersByTimeAsync(1200));
    expect(apiClient.put).toHaveBeenCalledTimes(2);
    expect(apiClient.put).toHaveBeenLastCalledWith(
      profileRoutes.essay(first.id),
      expect.objectContaining({ content: 'Second revision.' })
    );
    await act(async () => {
      finishFirstSave();
      await vi.advanceTimersByTimeAsync(1400);
    });
    expect(apiClient.put).toHaveBeenCalledTimes(2);
    expect(editor()).toHaveValue('Second revision.');
  });

  it('keeps the second essay open when the first essay saves', async () => {
    renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    vi.useFakeTimers();

    fireEvent.change(editor(), { target: { value: 'A new first essay draft.' } });
    await act(async () => vi.advanceTimersByTimeAsync(1300));
    const finishPendingSave = finishFirstSave;
    expect(finishPendingSave).toBeTypeOf('function');

    fireEvent.click(screen.getAllByRole('button', { name: /Second application draft/ })[0]);
    expect(editor()).toHaveValue(second.content);
    await act(async () => {
      finishPendingSave();
      await vi.advanceTimersByTimeAsync(1400);
    });

    expect(editor()).toHaveValue(second.content);
    expect(apiClient.put).toHaveBeenCalledExactlyOnceWith(
      profileRoutes.essay(first.id),
      expect.objectContaining({ content: 'A new first essay draft.' })
    );
  });

  it('clears the private draft and leaves the protected route when the user signs out', async () => {
    const cachedEssays = renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    expect(cachedEssays()).toHaveLength(2);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));

    await act(async () => useAuthStore.getState().logout());

    expect(screen.queryByDisplayValue(first.content)).not.toBeInTheDocument();
    expect(screen.queryByText(first.title)).not.toBeInTheDocument();
    expect(cachedEssays()).toBeUndefined();
    expect(route.replace).toHaveBeenCalledWith('/login');
  });
});
