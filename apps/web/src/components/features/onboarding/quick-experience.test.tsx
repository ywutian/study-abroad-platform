import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { profileRoutes, schoolRoutes } from '@study-abroad/shared';
import { NextIntlClientProvider } from 'next-intl';
import { FormProvider, useForm } from 'react-hook-form';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BasicInfoTab } from '@/app/[locale]/(main)/profile/_components/basic-info-tab';
import { apiClient } from '@/lib/api';
import type { ProfileFormValues } from '@/lib/validations/profile';
import messages from '@/messages/zh.json';
import { QuickExperience } from './quick-experience';

vi.mock('@/lib/api', () => ({
  apiClient: { get: vi.fn(), post: vi.fn() },
}));

const copy = messages.dashboard.quickExperience;
const schoolName = 'Example University';
const grade12 = /12\s*年级/;

function DashboardOnboarding() {
  const client = new QueryClient();
  return (
    <NextIntlClientProvider locale="zh" messages={messages} timeZone="UTC">
      <QueryClientProvider client={client}>
        <QuickExperience />
      </QueryClientProvider>
    </NextIntlClientProvider>
  );
}

function selectGrade12() {
  const trigger = screen
    .getAllByRole('combobox')
    .find((item) => item.textContent === copy.placeholders.grade);
  expect(trigger).toBeDefined();
  fireEvent.keyDown(trigger!, { key: 'ArrowDown' });
  fireEvent.keyDown(screen.getByRole('option', { name: grade12 }), { key: 'Enter' });
}

async function submitWizard({ addActivity = false }: { addActivity?: boolean } = {}) {
  render(<DashboardOnboarding />);
  selectGrade12();
  fireEvent.change(screen.getByPlaceholderText(copy.placeholders.targetMajor), {
    target: { value: 'Physics' },
  });
  fireEvent.click(screen.getByRole('button', { name: copy.next }));
  fireEvent.change(screen.getByPlaceholderText('1520'), { target: { value: '1500' } });
  fireEvent.click(screen.getByRole('button', { name: copy.next }));

  if (addActivity) {
    fireEvent.change(screen.getByPlaceholderText(copy.placeholders.activityName), {
      target: { value: 'Robotics team' },
    });
    fireEvent.change(screen.getByPlaceholderText(copy.placeholders.role), {
      target: { value: 'Team captain' },
    });
  }

  fireEvent.click(screen.getByRole('button', { name: copy.next }));
  fireEvent.change(screen.getByPlaceholderText(copy.placeholders.schoolSearch), {
    target: { value: 'Example' },
  });
  fireEvent.click(await screen.findByRole('button', { name: schoolName }));
  fireEvent.click(screen.getByRole('button', { name: copy.saveAndPredict }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(1));

  const [path, body] = vi.mocked(apiClient.post).mock.calls[0];
  expect(path).toBe(profileRoutes.onboarding());
  // The API client serializes via JSON.stringify. Compare the actual wire fields.
  return JSON.parse(JSON.stringify(body));
}

describe('quick application onboarding', () => {
  beforeEach(() => {
    localStorage.setItem('showQuickExperience', 'true');
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    Element.prototype.scrollIntoView = vi.fn();
    vi.mocked(apiClient.get).mockImplementation(async (path) => {
      if (path !== schoolRoutes.list()) throw new Error(`Unexpected GET: ${path}`);
      return { items: [{ id: 'example-school', name: schoolName }] };
    });
    vi.mocked(apiClient.post).mockResolvedValue({ success: true });
  });

  afterEach(() => {
    cleanup();
    localStorage.removeItem('showQuickExperience');
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('sends only the entered test score and leaves a blank GPA absent', async () => {
    const payload = await submitWizard();

    expect(payload.testScores).toEqual([{ type: 'SAT', score: 1500 }]);
    expect(payload.profile).not.toHaveProperty('gpa');
  });

  it('submits an activity with no invented hours or weeks', async () => {
    const payload = await submitWizard({ addActivity: true });

    expect(payload.activities).toEqual([
      { name: 'Robotics team', category: 'LEADERSHIP', role: 'Team captain' },
    ]);
  });

  it('shows the saved 12th grade on the profile', async () => {
    const payload = await submitWizard();
    expect(payload.profile.grade).toBe('SENIOR');
    cleanup();

    function SavedProfile() {
      const form = useForm<ProfileFormValues>({ defaultValues: { grade: payload.profile.grade } });
      return (
        <FormProvider {...form}>
          <BasicInfoTab control={form.control} />
        </FormProvider>
      );
    }

    render(
      <NextIntlClientProvider locale="zh" messages={messages} timeZone="UTC">
        <SavedProfile />
      </NextIntlClientProvider>
    );

    expect(screen.getByRole('combobox', { name: messages.profile.fields.grade })).toHaveTextContent(
      grade12
    );
  });
});
