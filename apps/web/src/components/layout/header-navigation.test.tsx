import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUnsavedChanges } from '@/hooks/use-unsaved-changes';
import { apiClient } from '@/lib/api';
import messages from '@/messages/en.json';
import { setAuthFromLogin, useAuthStore } from '@/stores/auth';
import { HeaderActions } from './header';

const route = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ locale: 'en' }),
  useRouter: () => route,
}));
vi.mock('@/lib/i18n/navigation', () => ({
  Link: 'a',
  usePathname: () => '/essays',
  useRouter: () => route,
}));
vi.mock('@/components/features', () => ({
  HelpCenter: () => null,
  NotificationCenter: () => null,
}));
vi.mock('@/components/ui/theme-toggle', () => ({ ThemeToggle: () => null }));
vi.mock('@/components/ui/color-palette-menu', () => ({ ColorPaletteMenu: () => null }));
vi.mock('@/lib/api', () => ({ apiClient: { put: vi.fn(), get: vi.fn() } }));

function DraftPage() {
  const [draft, setDraft] = useState('Saved draft');
  useUnsavedChanges(draft !== 'Saved draft', { guardLinks: true, message: 'Discard draft?' });
  return (
    <>
      <textarea
        aria-label="Essay draft"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <HeaderActions />
    </>
  );
}

describe('language navigation with a pending draft', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/en/essays?essay=first');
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
    vi.mocked(apiClient.put).mockResolvedValue({ ...useAuthStore.getState().user, locale: 'zh' });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it.each([false, true])(
    'honours the leave confirmation before changing language: %s',
    async (leave) => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(leave);
      const user = userEvent.setup();
      render(
        <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
          <DraftPage />
        </NextIntlClientProvider>
      );
      fireEvent.change(screen.getByRole('textbox', { name: 'Essay draft' }), {
        target: { value: 'Private unsaved draft' },
      });
      await user.click(screen.getByRole('button', { name: messages.ui.a11y.switchLanguage }));
      await user.click(screen.getByRole('menuitem', { name: '中文' }));
      expect(confirm).toHaveBeenCalledWith('Discard draft?');
      if (leave) {
        expect(route.replace).toHaveBeenCalledWith('/essays?essay=first', { locale: 'zh' });
        expect(apiClient.put).toHaveBeenCalledTimes(1);
        expect(useAuthStore.getState().user?.locale).toBe('zh');
      } else {
        expect(route.replace).not.toHaveBeenCalled();
        expect(apiClient.put).not.toHaveBeenCalled();
        expect(useAuthStore.getState().user?.locale).toBe('en');
        expect(screen.getByRole('textbox', { name: 'Essay draft' })).toHaveValue(
          'Private unsaved draft'
        );
      }
    }
  );
});
