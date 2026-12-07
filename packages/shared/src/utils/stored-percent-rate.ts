/**
 * Convert legacy fractions and double-converted rates to 0–100 percent.
 * Preserve precision so consumers can compare before applying display rounding.
 */
export function readStoredPercentRate(value: unknown): number | undefined {
  if (value == null || typeof value === 'boolean' || (typeof value === 'string' && !value.trim())) {
    return undefined;
  }
  const rate = Number(value);
  if (!Number.isFinite(rate) || rate < 0 || rate > 10_000) return undefined;
  if (rate > 100) return rate / 100;
  return rate <= 1 ? rate * 100 : rate;
}
