export const GEMINI_QUOTA_TIMEZONE = 'America/Los_Angeles';

const PACIFIC_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: GEMINI_QUOTA_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

/**
 * Returns the YYYY-MM-DD quota date in America/Los_Angeles (Google Gemini's daily quota reset zone).
 */
export function getPacificQuotaDate(now: Date = new Date()): string {
  const parts = PACIFIC_DATE_FORMATTER.formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (!year || !month || !day) {
    // Fallback strictly safe ISO UTC date if Intl parts were unexpectedly incomplete.
    return now.toISOString().slice(0, 10);
  }
  return `${year}-${month}-${day}`;
}

/**
 * Computes the exact UTC Date corresponding to the next 00:00:00 America/Los_Angeles
 * boundary, handling PST/PDT daylight-saving transitions (23h / 25h days).
 */
export function getNextPacificMidnightUtc(now: Date = new Date()): Date {
  const todayPacific = getPacificQuotaDate(now);
  let lo = now.getTime();
  let hi = now.getTime() + 26 * 60 * 60 * 1000;

  while (getPacificQuotaDate(new Date(hi)) === todayPacific) {
    hi += 60 * 60 * 1000;
  }

  while (hi - lo > 1000) {
    const mid = Math.floor((lo + hi) / 2);
    if (getPacificQuotaDate(new Date(mid)) === todayPacific) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const flooredSecond = Math.floor(hi / 1000) * 1000;
  if (getPacificQuotaDate(new Date(flooredSecond)) !== todayPacific) {
    return new Date(flooredSecond);
  }
  return new Date(flooredSecond + 1000);
}
