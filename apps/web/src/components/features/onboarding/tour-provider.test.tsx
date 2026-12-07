import { useEffect } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TourProvider, useTour } from './tour-provider';

/**
 * Regression for the /dashboard "Something went wrong" crash (React #185).
 *
 * The dashboard page runs an effect that registers a tour AND lists `startTour`
 * in its deps. Pre-fix, `registerTour` rebuilt the `tours` Map on every call, so
 * `startTour` (deps include `tours`) got a fresh identity each render → the
 * effect re-ran → registerTour → ∞ → "Maximum update depth exceeded".
 *
 * This reproduces that exact shape and asserts it settles.
 */
describe('TourProvider — no infinite render loop (React #185 regression)', () => {
  it('settles when an effect registers a tour and depends on startTour', () => {
    let renders = 0;

    function Consumer() {
      renders++;
      const { registerTour, startTour } = useTour();
      useEffect(() => {
        registerTour({ id: 'dashboard', steps: [] });
      }, [registerTour, startTour]);
      return null;
    }

    expect(() =>
      render(
        <NextIntlClientProvider locale="en" messages={{}}>
          <TourProvider>
            <Consumer />
          </TourProvider>
        </NextIntlClientProvider>
      )
    ).not.toThrow();

    // Pre-fix this blows past React's 50-update ceiling; post-fix it's a handful.
    expect(renders).toBeLessThan(10);
  });
});

const guide = vi.hoisted(() => ({ starts: 0, close: () => {} }));

vi.mock('driver.js', () => ({
  driver: (config: { onDestroyed: () => void; onCloseClick: () => void }) => {
    let active = false;
    return {
      drive() {
        active = true;
        guide.starts++;
        guide.close = config.onCloseClick;
      },
      destroy() {
        if (!active) return;
        active = false;
        config.onDestroyed();
      },
    };
  },
}));

const freshTour = 'first-essay-form';
const tourMessages = { tour: { next: 'Next', previous: 'Previous', done: 'Done' } };

async function startFreshTour(onSkip = vi.fn()) {
  function Consumer() {
    const { registerTour, startTour, hasCompletedTour, isActive } = useTour();
    useEffect(() => {
      registerTour({ id: freshTour, steps: [], onSkip });
    }, [registerTour, onSkip]);
    useEffect(() => {
      if (hasCompletedTour(freshTour)) return;
      const timer = setTimeout(() => startTour(freshTour), 300);
      return () => clearTimeout(timer);
    }, [hasCompletedTour, startTour]);
    return (
      <>
        <output aria-label="Guide state">{isActive ? 'Open' : 'Closed'}</output>
        <output aria-label="Guide progress">
          {hasCompletedTour(freshTour) ? 'Complete' : 'Incomplete'}
        </output>
      </>
    );
  }

  render(
    <NextIntlClientProvider locale="en" messages={tourMessages} timeZone="UTC">
      <TourProvider>
        <Consumer />
      </TourProvider>
    </NextIntlClientProvider>
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
  expect(screen.getByLabelText('Guide state')).toHaveTextContent('Open');
}

describe('TourProvider first-use lifecycle', () => {
  beforeEach(() => {
    guide.starts = 0;
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('keeps the same guide open while the user pauses', async () => {
    await startFreshTour();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(guide.starts).toBe(1);
    expect(screen.getByLabelText('Guide state')).toHaveTextContent('Open');
    expect(screen.getByLabelText('Guide progress')).toHaveTextContent('Incomplete');
  });

  it('closes the active guide and records a skip as complete', async () => {
    const onSkip = vi.fn();
    await startFreshTour(onSkip);
    act(() => guide.close());

    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Guide state')).toHaveTextContent('Closed');
    expect(screen.getByLabelText('Guide progress')).toHaveTextContent('Complete');
  });
});
