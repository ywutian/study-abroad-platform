import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { essayAiRoutes, profileRoutes } from '@study-abroad/shared';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TourProvider } from '@/components/features/onboarding/tour-provider';
import { QueryProvider } from '@/components/providers/query-provider';
import { apiClient } from '@/lib/api';
import messages from '@/messages/en.json';
import { setAuthFromLogin, useAuthStore } from '@/stores/auth';
import type {
  Essay,
  EssayReview,
  EssayRevision,
  EssaySuggestEditsResult,
  EssaySuggestion,
} from '@/types/essay';
import EssaysPage from './page';

const route = vi.hoisted(() => ({ replace: vi.fn() }));

vi.mock('@/lib/i18n/navigation', () => ({
  Link: 'a',
  usePathname: () => '/essays',
  useRouter: () => route,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => route,
  useSearchParams: () => new URLSearchParams(),
}));

// The header imports the global feature barrel, including unrelated PDF upload code.
vi.mock('@/components/layout/header', () => ({ Header: () => null }));

vi.mock('@/lib/api', () => ({
  STALE_TIME: { DYNAMIC: 60_000 },
  apiClient: { delete: vi.fn(), get: vi.fn(), post: vi.fn(), put: vi.fn() },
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

const firstReview: EssayReview = {
  overallScore: 8,
  scores: { clarity: 8, uniqueness: 8, storytelling: 8, authenticity: 8, language: 8 },
  strengths: ['Specific opening scene.'],
  weaknesses: ['The last paragraph needs more detail.'],
  suggestions: ['Describe the outcome.'],
  verdict: 'The first essay makes a clear case.',
};

const editorPlaceholder = messages.essays.placeholder.content;

function renderEssays(onNavigate?: () => void) {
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
          {onNavigate && (
            <a
              href="/dashboard"
              onClick={(event) => {
                event.preventDefault();
                onNavigate();
              }}
            >
              Dashboard
            </a>
          )}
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

function selectEssay(essay: Essay) {
  fireEvent.click(screen.getAllByRole('button', { name: new RegExp(essay.title) })[0]);
}

function openReview() {
  fireEvent.mouseDown(
    screen.getAllByRole('tab', { name: messages.essays.workbench.tabs.review })[0],
    { button: 0, ctrlKey: false }
  );
}

function reviewButton() {
  return screen.getAllByRole('button', { name: messages.essays.aiActions.review })[0];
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
      {
        id: 'writer',
        email: 'writer@example.test',
        role: 'USER',
        emailVerified: true,
        locale: 'en',
      },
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
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it('creates a separate essay while preserving the draft that was already open', async () => {
    const created: Essay = {
      ...first,
      id: 'new-essay',
      title: 'A separate application essay',
      content: 'This is a new essay for a different application.',
    };
    vi.mocked(apiClient.post).mockImplementation(async () => {
      savedEssays = [created, ...savedEssays];
      return created;
    });

    renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    fireEvent.click(screen.getAllByRole('button', { name: messages.essays.new })[0]);
    const form = within(await screen.findByRole('dialog'));
    fireEvent.change(form.getByPlaceholderText(messages.essays.placeholder.title), {
      target: { value: created.title },
    });
    fireEvent.change(form.getByPlaceholderText(editorPlaceholder), {
      target: { value: created.content },
    });
    fireEvent.click(form.getByRole('button', { name: messages.common.save }));

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledExactlyOnceWith(
        profileRoutes.essays(),
        expect.objectContaining({ title: created.title, content: created.content })
      )
    );
    expect(apiClient.put).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(editor()).toHaveValue(created.content);
    selectEssay(first);
    expect(editor()).toHaveValue(first.content);
  });

  it('only displays a completed review on the essay that was scored', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce(firstReview);

    renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    openReview();
    fireEvent.click(reviewButton());
    await screen.findByText(firstReview.verdict);

    selectEssay(second);
    expect(editor()).toHaveValue(second.content);
    expect(screen.queryByText(firstReview.verdict)).not.toBeInTheDocument();
    expect(screen.getByText(messages.essays.workbench.review.emptyTitle)).toBeInTheDocument();

    selectEssay(first);
    expect(screen.getByText(firstReview.verdict)).toBeInTheDocument();
  });

  it('keeps a late review on the essay that requested it when another essay is open', async () => {
    let finishReview!: (review: EssayReview) => void;
    const pendingReview = new Promise<EssayReview>((resolve) => {
      finishReview = resolve;
    });
    vi.mocked(apiClient.post).mockReturnValueOnce(pendingReview);

    renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    openReview();
    fireEvent.click(reviewButton());
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledExactlyOnceWith(
        essayAiRoutes.review(),
        { essayId: first.id },
        expect.objectContaining({ directApi: true })
      )
    );
    expect(reviewButton()).toBeDisabled();

    selectEssay(second);
    expect(editor()).toHaveValue(second.content);
    await act(async () => {
      finishReview(firstReview);
      await pendingReview;
    });
    await waitFor(() => expect(reviewButton()).toBeEnabled());
    expect(screen.queryByText(firstReview.verdict)).not.toBeInTheDocument();
    expect(screen.getByText(messages.essays.workbench.review.emptyTitle)).toBeInTheDocument();

    selectEssay(first);
    await screen.findByText(firstReview.verdict);
  });

  it('refreshes the original essay when suggestions finish while another essay is open', async () => {
    const revision: EssayRevision = {
      id: 'before-suggestions',
      essayId: first.id,
      title: first.title,
      content: first.content,
      wordCount: 4,
      reason: 'Version saved for the first essay suggestions.',
      source: 'ai',
      createdAt: first.createdAt,
    };
    const suggestion: EssaySuggestion = {
      id: 'first-suggestion',
      essayId: first.id,
      kind: 'clarity',
      originalText: first.content,
      replacementText: 'A clearer opening for the first essay.',
      reason: 'Show the decision through a concrete example.',
      status: 'PENDING',
      insertMode: 'replace',
      createdAt: first.createdAt,
      updatedAt: first.updatedAt,
    };
    let suggestionsReady = false;
    let finishSuggestions!: (result: EssaySuggestEditsResult) => void;
    const pendingSuggestions = new Promise<EssaySuggestEditsResult>((resolve) => {
      finishSuggestions = resolve;
    });
    vi.mocked(apiClient.post).mockReturnValueOnce(pendingSuggestions);
    vi.mocked(apiClient.get).mockImplementation(async (path) => {
      if (path === profileRoutes.essays()) return savedEssays;
      if (suggestionsReady && path === profileRoutes.essaySuggestions(first.id))
        return [suggestion];
      if (suggestionsReady && path === profileRoutes.essayRevisions(first.id)) return [revision];
      return [];
    });
    const suggestButton = () =>
      screen.getAllByRole('button', { name: messages.essays.workbench.actions.suggest })[0];

    renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    await screen.findByText(messages.essays.workbench.suggestions.emptyTitle);
    fireEvent.click(suggestButton());
    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledExactlyOnceWith(
        essayAiRoutes.suggestEdits(),
        { essayId: first.id, style: 'concise' },
        expect.objectContaining({ directApi: true })
      )
    );

    selectEssay(second);
    expect(editor()).toHaveValue(second.content);
    await act(async () => {
      suggestionsReady = true;
      finishSuggestions({ suggestions: [suggestion], revisionId: revision.id, tokenUsed: 20 });
      await pendingSuggestions;
    });
    await waitFor(() => expect(suggestButton()).toBeEnabled());
    expect(screen.queryByText(suggestion.replacementText)).not.toBeInTheDocument();

    selectEssay(first);
    await screen.findByText(suggestion.replacementText);
    fireEvent.mouseDown(
      screen.getAllByRole('tab', { name: messages.essays.workbench.tabs.versions })[0],
      { button: 0, ctrlKey: false }
    );
    await screen.findByText(revision.reason!);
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

  it.each(['revision', 'suggestion'] as const)(
    'preserves the result of a %s when editing before the list request returns',
    async (kind) => {
      const editedContent = 'The server returned updated essay content.';
      const updated = { ...first, content: editedContent, updatedAt: '2026-11-25T13:00:00Z' };
      const revision: EssayRevision = {
        id: 'revision',
        essayId: first.id,
        title: first.title,
        content: editedContent,
        wordCount: 7,
        source: 'manual',
        createdAt: first.createdAt,
      };
      const suggestion: EssaySuggestion = {
        id: 'suggestion',
        essayId: first.id,
        kind: 'clarity',
        originalText: first.content,
        replacementText: editedContent,
        reason: 'Make the opening clearer.',
        insertMode: 'replace',
        status: 'PENDING',
        createdAt: first.createdAt,
        updatedAt: first.updatedAt,
      };
      let serveInitialList = true;
      vi.mocked(apiClient.get).mockImplementation(async (path) => {
        if (path === profileRoutes.essays()) {
          if (serveInitialList) {
            serveInitialList = false;
            return [first, second];
          }
          return new Promise(() => {});
        }
        if (path === profileRoutes.essayRevisions(first.id)) return [revision];
        if (path === profileRoutes.essaySuggestions(first.id)) return [suggestion];
        return [];
      });

      let finishAction: () => void = () => {};
      vi.mocked(apiClient.post).mockImplementation(
        () =>
          new Promise((resolve) => {
            finishAction = () =>
              resolve(kind === 'revision' ? updated : { essay: updated, suggestion });
          })
      );

      renderEssays();
      await waitFor(() => expect(editor()).toHaveValue(first.content));
      if (kind === 'revision') {
        const tab = screen.getAllByRole('tab', {
          name: messages.essays.workbench.tabs.versions,
        })[0];
        fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
      }
      const action =
        kind === 'revision'
          ? messages.essays.workbench.versions.restore
          : messages.essays.workbench.suggestions.apply;
      await waitFor(() => expect(screen.getAllByRole('button', { name: action })[0]).toBeEnabled());
      fireEvent.click(screen.getAllByRole('button', { name: action })[0]);
      await waitFor(() => expect(editor()).toHaveAttribute('readonly'));

      await act(async () => finishAction());
      await waitFor(() => expect(editor()).not.toHaveAttribute('readonly'));
      vi.useFakeTimers();
      const title = screen.getAllByRole('textbox', { name: messages.essays.label.title })[0];
      fireEvent.change(title, { target: { value: 'Renamed after the server edit' } });
      await act(async () => vi.advanceTimersByTimeAsync(1300));

      expect(apiClient.put).toHaveBeenCalledExactlyOnceWith(
        profileRoutes.essay(first.id),
        expect.objectContaining({ title: 'Renamed after the server edit', content: editedContent })
      );
    }
  );

  it('discards a scheduled save when the user deletes that essay', async () => {
    vi.mocked(apiClient.delete).mockImplementation(async () => {
      savedEssays = [second];
    });

    renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    vi.useFakeTimers();

    fireEvent.change(editor(), { target: { value: 'Unsaved text for the deleted essay.' } });
    fireEvent.click(screen.getAllByRole('button', { name: messages.common.delete })[0]);
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: messages.common.delete })
    );
    await act(async () => vi.advanceTimersByTimeAsync(1600));

    expect(apiClient.delete).toHaveBeenCalledExactlyOnceWith(profileRoutes.essay(first.id));
    expect(editor()).toHaveValue(second.content);
    expect(apiClient.put).not.toHaveBeenCalled();
  });

  it('warns before unloading the page with unsaved text', async () => {
    renderEssays();
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    fireEvent.change(editor(), { target: { value: 'Unsaved essay text.' } });

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
  });

  it('keeps unsaved text on screen when the user cancels a navigation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const onNavigate = vi.fn();
    renderEssays(onNavigate);
    await waitFor(() => expect(editor()).toHaveValue(first.content));
    fireEvent.change(editor(), { target: { value: 'Unsaved essay text.' } });

    fireEvent.click(screen.getByRole('link', { name: 'Dashboard' }));

    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(onNavigate).not.toHaveBeenCalled();
    expect(editor()).toHaveValue('Unsaved essay text.');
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
