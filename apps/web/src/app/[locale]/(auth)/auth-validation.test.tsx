import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/lib/api';
import messages from '@/messages/en.json';
import LoginPage from './login/page';
import RegisterPage from './register/page';
import InviteRegisterPage from './register/invite/page';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('token=sample-invitation'),
}));
vi.mock('@/lib/api', () => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
}));

beforeEach(() => {
  // Radix measures the registration checkbox when it mounts.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('account form validation', () => {
  it('submits valid login credentials to the login endpoint', async () => {
    vi.mocked(apiClient.post).mockRejectedValueOnce(new Error('Unavailable'));
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <LoginPage />
      </NextIntlClientProvider>
    );
    const email = 'applicant+fall@example.test';
    const password = 'sample-password';
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: email } });
    const passwordInput = document.querySelector<HTMLInputElement>('input[name="password"]')!;
    fireEvent.change(passwordInput, { target: { value: password } });
    fireEvent.click(screen.getByRole('button', { name: messages.common.login }));
    await waitFor(() => {
      expect(apiClient.post).toHaveBeenCalledWith(
        '/auth/login',
        { email, password },
        { skipAuth: true }
      );
    });
  });

  it.each([
    ['login', LoginPage, messages.common.login],
    ['registration', RegisterPage, messages.common.next],
    ['invite registration', InviteRegisterPage, messages.auth.register.invite.submit],
  ] as const)('shows the translated email error for %s', async (_name, Page, button) => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <Page />
      </NextIntlClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(await screen.findByText(messages.validation.invalidEmail)).toBeVisible();
    expect(apiClient.post).not.toHaveBeenCalled();
  });
});
