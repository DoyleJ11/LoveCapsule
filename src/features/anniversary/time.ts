export const release = Date.parse('2026-12-20T07:00:00Z');
const nextMidnight = Date.parse('2026-12-21T07:00:00Z');
const fields: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
};
const vancouver = new Intl.DateTimeFormat('en-CA', { ...fields, timeZone: 'America/Vancouver' });
const utc = new Intl.DateTimeFormat('en-CA', { ...fields, timeZone: 'UTC' });

// Older timezone data still applies a November fallback. Only the event day's
// display has a confirmed UTC−7 offset. Never shift a stored time or a gate.
const eventOffset = -7 * 60 * 60 * 1000;
const stale = vancouver.format(release) !== utc.format(release + eventOffset);

export function memoryTime(at: string) {
  const instant = Date.parse(at);
  const display =
    stale && instant >= release && instant < nextMidnight
      ? utc.format(instant + eventOffset)
      : vancouver.format(instant);
  return display + ' Vancouver';
}
