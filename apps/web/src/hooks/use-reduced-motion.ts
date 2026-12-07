'use client';

import { useReducedMotion as useMotionPreference } from 'framer-motion';
import { useHydrated } from './use-hydration';

export function useReducedMotion(): boolean {
  const isHydrated = useHydrated();
  const prefersReducedMotion = useMotionPreference();

  // Match the server's motion branch on the first hydration render.
  return isHydrated && prefersReducedMotion === true;
}
