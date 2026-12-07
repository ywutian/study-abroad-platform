import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { SchoolOverviewTab } from './school-overview-tab';
import type { SchoolDetail } from './types';

const school = {
  id: 'stanford',
  name: 'Stanford University',
  country: 'US',
};

function renderOverview(deadlineData: Pick<SchoolDetail, 'deadlines' | 'metadata'>) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="America/Los_Angeles">
        <SchoolOverviewTab school={{ ...school, ...deadlineData }} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

describe('school overview application deadlines', () => {
  beforeEach(() => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-06T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('uses the cycle of the structured rows and preserves their calendar date in California', () => {
    renderOverview({
      deadlines: [
        { year: 2027, round: 'REA', applicationDeadline: '2026-11-01T00:00:00.000Z' },
        { year: 2027, round: 'RD', applicationDeadline: '2027-01-05T00:00:00.000Z' },
      ],
    });

    expect(screen.getByText('2026-2027 Cycle')).toBeInTheDocument();
    expect(screen.getByText('Nov 1, 2026')).toBeInTheDocument();
    expect(screen.getByText('Jan 5, 2027')).toBeInTheDocument();
    expect(screen.getAllByText('Closed')).toHaveLength(1);
  });

  it('does not append a prior-cycle row from either structured dates or legacy metadata', () => {
    renderOverview({
      metadata: { applicationCycle: '2025-2026', deadlines: { ed: 'November 15' } },
      deadlines: [
        { year: 2026, round: 'EA', applicationDeadline: '2025-11-01T00:00:00.000Z' },
        { year: 2027, round: 'RD', applicationDeadline: '2027-01-05T00:00:00.000Z' },
      ],
    });

    expect(screen.queryByText('EA Early Action')).not.toBeInTheDocument();
    expect(screen.queryByText('ED Early Decision')).not.toBeInTheDocument();
    expect(screen.getByText('RD Regular Decision')).toBeInTheDocument();
  });

  it('shows that current deadlines are unavailable when all published rows are historical', () => {
    renderOverview({
      deadlines: [
        { year: 2026, round: 'EA', applicationDeadline: '2025-11-01T00:00:00.000Z' },
        { year: 2026, round: 'RD', applicationDeadline: '2026-01-05T00:00:00.000Z' },
      ],
    });

    expect(screen.getByText('Current-cycle deadlines unavailable')).toBeInTheDocument();
    expect(screen.queryByText('RD Regular Decision')).not.toBeInTheDocument();
  });
});
