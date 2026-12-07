import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { SchoolExpandedDetails } from './SchoolExpandedDetails';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('target school application deadlines', () => {
  it('keeps the admissions calendar date for a visitor in California', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');

    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="America/Los_Angeles">
        <SchoolExpandedDetails
          isExpanded
          essayPromptsSlot={null}
          school={{
            id: 'stanford',
            name: 'Stanford University',
            country: 'US',
            deadlines: [
              {
                round: 'RD',
                applicationDeadline: '2027-01-05T00:00:00.000Z',
                interviewRequired: false,
              },
            ],
          }}
        />
      </NextIntlClientProvider>
    );

    expect(screen.getByText('RD: Jan 5')).toBeInTheDocument();
  });
});
