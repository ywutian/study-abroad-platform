import { QueryClient, QueryClientProvider, useMutation } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider, useFormatter, useTranslations } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { TimelineItem } from './timeline-item';
import { formatDate, formatDaysUntil, getDaysUntil } from './timeline.helpers';

function SchoolApplicationTimeline() {
  const formatter = useFormatter();
  const t = useTranslations('timeline');
  const toggleTaskMutation = useMutation({ mutationFn: async (id: string) => id });

  return (
    <TimelineItem
      timeline={{
        id: 'application',
        schoolId: 'stanford',
        schoolName: 'Stanford University',
        applicationYear: 2027,
        round: 'RD',
        status: 'NOT_STARTED',
        deadline: '2027-01-05T23:59:00.000Z',
        progress: 0,
        priority: 0,
        tasksTotal: 0,
        tasksCompleted: 0,
        createdAt: '2026-12-06T00:00:00.000Z',
      }}
      isExpanded={false}
      onToggleExpand={() => {}}
      timelineDetail={undefined}
      timelineDetailLoading={false}
      toggleTaskMutation={toggleTaskMutation}
      formatDate={(date) => formatDate(date, formatter)}
      getDaysUntil={getDaysUntil}
      formatDaysUntil={(days) => formatDaysUntil(days, t)}
      getStatusBadge={() => null}
      getRoundBadge={() => null}
      setDeleteTarget={() => {}}
    />
  );
}

function renderTimeline() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale="en"
        messages={messages}
        timeZone="Asia/Shanghai"
        formats={{ dateTime: { medium: { year: 'numeric', month: 'short', day: 'numeric' } } }}
      >
        <SchoolApplicationTimeline />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('school application timeline', () => {
  it('keeps the admissions calendar date for a visitor in Shanghai', () => {
    renderTimeline();

    expect(screen.getByText('Registration Deadline: Jan 5, 2027')).toBeInTheDocument();
  });

  it('shows today in California when the deadline date has passed in UTC', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-06T00:30:00.000Z'));

    renderTimeline();

    expect(screen.getByText('Today')).toBeInTheDocument();
  });
});
