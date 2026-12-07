import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { SchoolOverviewTab } from './school-overview-tab';
import type { SchoolDetail } from './types';

const school = {
  id: 'stanford',
  name: 'Stanford University',
  country: 'US',
};

function schoolOverview(deadlineData: Pick<SchoolDetail, 'deadlines' | 'metadata'>) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="America/Los_Angeles">
        <SchoolOverviewTab school={{ ...school, ...deadlineData }} initialNowMs={Date.now()} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

function renderOverview(deadlineData: Pick<SchoolDetail, 'deadlines' | 'metadata'>) {
  return render(schoolOverview(deadlineData));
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

  it('hydrates across midnight and keeps the deadline open through the visitor’s calendar day', () => {
    vi.setSystemTime(new Date('2027-01-06T00:30:00.000Z'));
    const ui = schoolOverview({
      deadlines: [
        { year: 2027, round: 'RD', applicationDeadline: '2027-01-05T23:59:00.000Z' },
      ],
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    vi.stubEnv('TZ', 'UTC');
    container.innerHTML = renderToString(ui);

    const onRecoverableError = vi.fn();
    vi.stubEnv('TZ', 'America/Los_Angeles');
    render(ui, { container, hydrate: true, onRecoverableError });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(screen.getByText('Jan 5, 2027')).toBeInTheDocument();
    expect(screen.queryByText('Closed')).not.toBeInTheDocument();
  });

  it('hydrates across the August rollover before choosing the visitor’s application cycle', () => {
    vi.setSystemTime(new Date('2026-08-01T00:30:00.000Z'));
    const ui = schoolOverview({
      deadlines: [
        { year: 2026, round: 'RD', applicationDeadline: '2026-01-05T00:00:00.000Z' },
        { year: 2027, round: 'RD', applicationDeadline: '2027-01-05T00:00:00.000Z' },
      ],
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    vi.stubEnv('TZ', 'UTC');
    container.innerHTML = renderToString(ui);

    const onRecoverableError = vi.fn();
    vi.stubEnv('TZ', 'America/Los_Angeles');
    render(ui, { container, hydrate: true, onRecoverableError });

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(screen.getByText('2025-2026 Cycle')).toBeInTheDocument();
    expect(screen.getByText('Jan 5, 2026')).toBeInTheDocument();
  });
});
