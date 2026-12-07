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

export function daysUntilSchoolCalendarDate(date: Date, now = new Date()): number | null {
  if (Number.isNaN(date.getTime())) return null;

  // Preserve the entire published day for the visitor, including west of UTC.
  const deadline = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return (deadline - today) / 86_400_000;
}
