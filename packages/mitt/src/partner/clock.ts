/*
 * Times as the person says them: in their own time zone, whatever the
 * computer's is.
 */

/** The time zone of this computer, which moves with the person when they travel with it. */
export const zoneHere = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function isTimeZone(name: string): boolean {
  try {
    Intl.DateTimeFormat("en", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/;

/** How far the zone's clocks are ahead of UTC at that moment. */
function aheadOfUtc(instant: number, timeZone: string): number {
  const parts = Intl.DateTimeFormat("en", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(instant);
  const [year, month, day, hour, minute, second] = ["year", "month", "day", "hour", "minute", "second"].map((type) => Number(parts.find((part) => part.type === type)!.value)) as [number, number, number, number, number, number];
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(instant / 1_000) * 1_000;
}

/** The moment the clocks of a zone show a time such as `2027-01-04T09:00`; undefined when that is no time. */
export function instantAt(local: string, timeZone: string): Date | undefined {
  const [, year, month, day, hour, minute] = (LOCAL.exec(local.trim()) ?? []).map(Number);
  if (year === undefined) return undefined;
  const asUtc = Date.UTC(year, month! - 1, day, hour, minute);
  // A date that isn't there, such as the 31st of April, comes out as another one.
  if (new Date(asUtc).toISOString().slice(0, 16) !== local.trim().slice(0, 16).replace(" ", "T")) return undefined;
  // The zone may change its clocks between the two moments, so the second look decides.
  const near = asUtc - aheadOfUtc(asUtc, timeZone);
  return new Date(asUtc - aheadOfUtc(near, timeZone));
}

/** "Monday 4 January 2027, 09:00". */
export const shownIn = (timeZone: string, at: Date): string =>
  Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(at).replace(" at ", ", ");
