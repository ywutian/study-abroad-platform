'use client';

import { useEffect, useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';

const UNSAVED_NAVIGATION_EVENT = 'app:before-navigation';

/** Lets programmatic navigation honour the currently mounted draft guard. */
export function confirmUnsavedNavigation(): boolean {
  return (
    typeof window === 'undefined' ||
    window.dispatchEvent(new Event(UNSAVED_NAVIGATION_EVENT, { cancelable: true }))
  );
}

interface UseUnsavedChangesOptions {
  message?: string;
  enabled?: boolean;
  guardLinks?: boolean;
}

/**
 * Hook 用于检测和提示未保存的更改
 */
export function useUnsavedChanges(hasChanges: boolean, options: UseUnsavedChangesOptions = {}) {
  const {
    message = '您有未保存的更改，确定要离开吗？',
    enabled = true,
    guardLinks = false,
  } = options;
  const router = useRouter();
  const isBlocking = enabled && hasChanges;

  useEffect(() => {
    if (!isBlocking) return;

    const currentUrl = window.location.href;
    const currentState = window.history.state;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };

    const handleNavigation = (event: Event) => {
      if (!event.defaultPrevented && !window.confirm(message)) event.preventDefault();
    };

    const handlePopState = (event: PopStateEvent) => {
      if (currentUrl === window.location.href || window.confirm(message)) return;
      event.stopImmediatePropagation();
      window.history.pushState(currentState, '', currentUrl);
    };

    const handleLinkClick = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.altKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.metaKey ||
        !(event.target instanceof Element)
      ) {
        return;
      }
      const link = event.target.closest<HTMLAnchorElement>('a[href]');
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download'))
        return;

      const next = new URL(link.href, currentUrl);
      const current = new URL(currentUrl);
      if (
        next.origin !== current.origin ||
        (next.pathname === current.pathname && next.search === current.search)
      ) {
        return;
      }
      if (window.confirm(message)) return;

      event.preventDefault();
      event.stopImmediatePropagation();
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener(UNSAVED_NAVIGATION_EVENT, handleNavigation);
    window.addEventListener('popstate', handlePopState, true);
    if (guardLinks) document.addEventListener('click', handleLinkClick, true);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener(UNSAVED_NAVIGATION_EVENT, handleNavigation);
      window.removeEventListener('popstate', handlePopState, true);
      if (guardLinks) document.removeEventListener('click', handleLinkClick, true);
    };
  }, [guardLinks, isBlocking, message]);

  // 确认离开
  const confirmLeave = useCallback(
    (callback: () => void) => {
      if (!isBlocking) {
        callback();
        return;
      }

      const confirmed = window.confirm(message);
      if (confirmed) {
        callback();
      }
    },
    [isBlocking, message]
  );

  // 安全导航
  const safeNavigate = useCallback(
    (path: string) => {
      confirmLeave(() => router.push(path));
    },
    [confirmLeave, router]
  );

  return {
    isBlocking,
    confirmLeave,
    safeNavigate,
  };
}

// 表单变更跟踪 Hook
export function useFormChanges<T extends Record<string, unknown>>(initialValues: T) {
  const [values, setValues] = useState<T>(initialValues);
  const [initialSnapshot, setInitialSnapshot] = useState<T>(initialValues);

  // 检查是否有变更
  const hasChanges = JSON.stringify(values) !== JSON.stringify(initialSnapshot);

  // 更新值
  const updateValue = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  }, []);

  // 批量更新
  const updateValues = useCallback((updates: Partial<T>) => {
    setValues((prev) => ({ ...prev, ...updates }));
  }, []);

  // 重置为初始值
  const resetValues = useCallback(() => {
    setValues(initialSnapshot);
  }, [initialSnapshot]);

  // 保存后更新初始快照
  const markAsSaved = useCallback(() => {
    setInitialSnapshot(values);
  }, [values]);

  // 设置新的初始值
  const setInitialValues = useCallback((newValues: T) => {
    setValues(newValues);
    setInitialSnapshot(newValues);
  }, []);

  return {
    values,
    hasChanges,
    updateValue,
    updateValues,
    resetValues,
    markAsSaved,
    setInitialValues,
  };
}
