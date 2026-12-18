import type { AdventureChapter, AdventureVisit } from '../../types/adventure';

export const titles: Record<AdventureChapter, string> = {
  'white-rock': 'White Rock Pier',
  'head-spa': 'Heaven Head Spa',
  granville: 'Granville Island',
  'art-gallery': 'Vancouver Art Gallery',
  robson: 'Robson Square',
  dinner: 'The Mackenzie Room',
};
export function isStop(value: unknown): value is AdventureChapter {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(titles, value);
}
export function ordered<T extends { order: number }>(
  chapters: Partial<Record<AdventureChapter, T>>
) {
  return (Object.keys(titles) as AdventureChapter[])
    .flatMap((id) => {
      const visit = chapters[id];
      return visit ? [{ id, visit }] : [];
    })
    .sort((a, b) => a.visit.order - b.visit.order);
}
export function progress(visit: AdventureVisit) {
  const steps = [
    visit.completion
      ? 'Completed'
      : visit.location
        ? 'Arrived'
        : visit.video?.source === 'time'
          ? 'Unlocked by time'
          : visit.video?.source === 'finale_override'
            ? 'Finale unlocked'
            : 'Arrival pending',
  ];
  if (visit.activity === 'completed') steps.push('Activity complete');
  if (visit.activity === 'skipped') steps.push('Activity skipped');
  if (visit.activity === 'in_progress') steps.push('In progress');
  if (visit.openedAt) steps.push('Video opened');
  else if (visit.video) steps.push('Video ready');
  return steps.join(' · ');
}
