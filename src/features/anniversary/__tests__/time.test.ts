import { memoryTime } from '../time';

it.each([
  ['2026-12-20T07:00:00Z', '2026-12-20T00:00:00Z'],
  ['2026-12-21T03:15:00Z', '2026-12-20T20:15:00Z'],
  ['2026-12-21T06:59:59Z', '2026-12-20T23:59:59Z'],
])('announces the Vancouver date and time for %s', (instant, wallTime) => {
  const expected = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  expect(memoryTime(instant)).toBe(expected.format(new Date(wallTime)) + ' Vancouver');
});

it('uses the named Vancouver zone for later scrapbook entries', () => {
  const at = '2027-01-10T18:15:00Z';
  const expected = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Vancouver',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  expect(memoryTime(at)).toBe(expected.format(new Date(at)) + ' Vancouver');
});
