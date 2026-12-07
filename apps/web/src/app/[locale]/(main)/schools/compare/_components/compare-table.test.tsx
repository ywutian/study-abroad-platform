import { render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider, useFormatter, useTranslations } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { buildFields } from './compare-fields';
import { CompareTable } from './compare-table';

function Comparison() {
  const t = useTranslations('schoolCompare');
  const testingPolicy = useTranslations('applicationAnalysis.policy.testing');
  const format = useFormatter();

  return (
    <CompareTable
      schools={[
        {
          id: 'stanford',
          name: 'Stanford University',
          country: 'US',
          graduationRate: 96,
          retentionRate: 98.18,
          rankings: [
            { source: 'QS', list: 'QS_WORLD', year: 2025, rank: 6 },
            { source: 'QS', list: 'QS_WORLD', year: 2026, rank: 3 },
          ],
        },
        {
          id: 'mit',
          name: 'Massachusetts Institute of Technology',
          country: 'US',
          graduationRate: 95,
          retentionRate: '0.9908',
          qsRank: 1,
        },
        {
          id: 'other-school',
          name: 'Other University',
          country: 'US',
          retentionRate: 0.5,
          retentionRateUnit: 'percent',
        },
      ]}
      fields={buildFields(t, testingPolicy)}
      locale="en"
      format={format}
      t={t}
    />
  );
}

function renderComparison() {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <Comparison />
    </NextIntlClientProvider>
  );
}

describe('school comparison table', () => {
  it('shows percentage and legacy fractional rates on the same 0–100 scale', () => {
    renderComparison();

    const graduation = within(screen.getByRole('row', { name: /Graduation Rate/ }));
    const retention = within(screen.getByRole('row', { name: /Retention Rate/ }));
    expect(graduation.getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Graduation Rate',
      '96.0%',
      '95.0%',
      '-',
    ]);
    expect(retention.getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'Retention Rate',
      '98.2%',
      '99.1%',
      '0.5%',
    ]);
  });

  it('shows the latest QS World rank and falls back to a legacy rank', () => {
    renderComparison();

    const row = within(screen.getByRole('row', { name: /QS Ranking/ }));
    expect(row.getByRole('cell', { name: '#3' })).toBeInTheDocument();
    expect(row.getByRole('cell', { name: '#1' })).toBeInTheDocument();
  });
});
