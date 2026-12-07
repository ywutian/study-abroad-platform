'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Essay } from '@/types/essay';

type DraftFields = { title: string; prompt: string; content: string };
export type EssaySaveState = 'saved' | 'dirty' | 'saving' | 'error';
type PendingDraft = {
  fields: DraftFields;
  saveAt: number;
  inFlight?: DraftFields;
  failed?: boolean;
};

export type SaveEssayDraft = (id: string, fields: DraftFields) => Promise<Essay>;

const AUTOSAVE_DELAY = 1200;

function draftFields(essay: Essay | null): DraftFields {
  return {
    title: essay?.title ?? '',
    prompt: essay?.prompt ?? '',
    content: essay?.content ?? '',
  };
}

export function useEssayDraft(
  essay: Essay | null,
  essays: Essay[] | undefined,
  deletingEssayId: string | null,
  save: SaveEssayDraft
) {
  const [pendingById, setPendingById] = useState<Record<string, PendingDraft>>({});
  const essayIds = useMemo(() => new Set(essays?.map(({ id }) => id)), [essays]);
  const selectedId = essay?.id;
  const pending = essay ? pendingById[essay.id] : undefined;
  const draft = pending?.fields ?? draftFields(essay);
  const saveState: EssaySaveState = !pending
    ? 'saved'
    : pending.failed
      ? 'error'
      : pending.fields === pending.inFlight
        ? 'saving'
        : 'dirty';

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const removed: string[] = [];

    for (const [id, pending] of Object.entries(pendingById)) {
      if (essays && !essayIds.has(id) && id !== selectedId) {
        removed.push(id);
        continue;
      }
      if (id === deletingEssayId) continue;
      const { fields, inFlight, failed, saveAt } = pending;
      if (inFlight || failed || !fields.title.trim() || !fields.content.trim()) continue;

      const timer = setTimeout(
        () => {
          setPendingById((current) => ({
            ...current,
            [id]: { ...current[id], inFlight: fields },
          }));

          const settle = (saved: boolean) => {
            setPendingById((current) => {
              const latest = current[id];
              if (latest?.inFlight !== fields) return current;

              // Keep anything typed while this request was in flight.
              if (latest.fields !== fields) {
                return { ...current, [id]: { ...latest, inFlight: undefined } };
              }
              if (!saved) {
                return { ...current, [id]: { ...latest, inFlight: undefined, failed: true } };
              }
              const remaining = { ...current };
              delete remaining[id];
              return remaining;
            });
          };
          void save(id, fields).then(
            () => settle(true),
            () => settle(false)
          );
        },
        Math.max(0, saveAt - Date.now())
      );
      timers.push(timer);
    }

    if (removed.length) {
      setPendingById((current) => {
        const remaining = { ...current };
        for (const id of removed) delete remaining[id];
        return remaining;
      });
    }
    return () => timers.forEach(clearTimeout);
  }, [deletingEssayId, essayIds, essays, pendingById, save, selectedId]);

  const updateDraft = (field: keyof DraftFields, value: string) => {
    if (!essay) return;
    const id = essay.id;
    const saveAt = Date.now() + AUTOSAVE_DELAY;
    setPendingById((current) => {
      const pending = current[id];
      return {
        ...current,
        [id]: {
          ...pending,
          fields: { ...(pending?.fields ?? draftFields(essay)), [field]: value },
          saveAt,
          failed: false,
        },
      };
    });
  };

  return {
    draft,
    saveState,
    savingDraft: Boolean(pending?.inFlight),
    hasUnsavedDrafts: Object.keys(pendingById).length > 0,
    updateDraft,
  };
}
