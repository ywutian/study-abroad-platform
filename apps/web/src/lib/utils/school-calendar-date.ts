// School deadlines are published calendar dates even when stored as UTC timestamps.
export function formatSchoolCalendarDate(
  value: Date | string | null | undefined,
  locale: string,
  includeYear = true
): string | undefined {
  if (!value) return undefined;
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return undefined;

  return new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    year: includeYear ? 'numeric' : undefined,
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function daysUntilSchoolCalendarDate(
  value: Date | string | null | undefined,
  now = new Date(),
  useLocalDay = true
): number | null {
  if (!value) return null;
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return null;

  // The reference uses the visitor's entire day once hydrated.
  const deadline = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const today = useLocalDay
    ? Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
    : Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return (deadline - today) / 86_400_000;
}
