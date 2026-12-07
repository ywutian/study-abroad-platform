import { act, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FadeInView } from './motion';

const { motionPreference } = vi.hoisted(() => ({
  motionPreference: vi.fn<() => boolean | null>(),
}));

vi.mock('framer-motion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('framer-motion')>()),
  useReducedMotion: motionPreference,
}));

type Intersection = { isIntersecting: boolean; target: Element };

describe('FadeInView hydration', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([true, false])('hydrates with reduced motion %s', async (reducedMotion) => {
    let enterView = () => {};
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly onIntersect: (entries: Intersection[]) => void) {}

        observe(target: Element) {
          enterView = () => this.onIntersect([{ isIntersecting: true, target }]);
        }

        unobserve() {}
        disconnect() {}
      }
    );

    const ui = (
      <FadeInView direction="right" delay={0.1}>
        <input aria-label="Email" />
      </FadeInView>
    );

    motionPreference.mockReturnValue(null);
    const container = document.createElement('div');
    document.body.appendChild(container);
    container.innerHTML = renderToString(ui);
    const wrapper = container.firstElementChild as HTMLDivElement;
    const input = screen.getByRole<HTMLInputElement>('textbox');
    input.value = 'visitor@example.com';
    expect(wrapper.style.opacity).toBe('0');

    motionPreference.mockReturnValue(reducedMotion);
    const onRecoverableError = vi.fn();
    const consoleError = vi.spyOn(console, 'error');
    render(ui, { container, hydrate: true, onRecoverableError });

    if (!reducedMotion) {
      expect(getComputedStyle(wrapper).opacity).toBe('0');
      act(enterView);
    }

    await waitFor(() => expect(getComputedStyle(wrapper).opacity).toBe('1'), { timeout: 3000 });
    expect(screen.getByRole('textbox')).toBe(input);
    expect(input).toHaveValue('visitor@example.com');
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });
});
