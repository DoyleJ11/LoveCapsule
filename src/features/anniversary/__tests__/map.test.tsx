import { fireEvent, render } from '@testing-library/react-native';
import { Stops } from '../StopList';
import { isStop, titles } from '../stops';
import type { AdventureVisit, AdventureChapter } from '../../../types/adventure';

let mockBroken = false;
jest.mock('react-native-maps', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => {
    if (mockBroken) throw Error('No map');
    return children;
  },
  Marker: 'Marker',
}));
jest.mock('@expo/vector-icons/FontAwesome', () => 'Icon');

const ids = Object.keys(titles) as AdventureChapter[];
const chapters: Partial<Record<AdventureChapter, AdventureVisit>> = {};
for (const id of ids.slice().reverse()) {
  chapters[id] = {
    order: ids.indexOf(id) + 1,
    bonus: id === 'head-spa',
    pin: { lat: 1, lng: 2, radiusM: 100 },
    location: null,
    activity: 'not_started',
    activityStamp: null,
    video: null,
    openedAt: null,
    completion: null,
    canDone: false,
    canOpen: false,
  };
}
it('keeps all numbered pins and list entries ordered while intentionally selecting just one overlapping stop', () => {
  const open = jest.fn();
  const view = render(<Stops chapters={chapters} open={open} />);
  const markers = view.UNSAFE_getAllByType('Marker' as never);
  expect(markers.map((m) => m.props.identifier)).toEqual(ids);
  expect(markers.map((m) => m.props.title)).toEqual(ids.map((id, i) => i + 1 + ' · ' + titles[id]));
  fireEvent.press(markers[4]);
  expect(open).not.toHaveBeenCalled();
  expect(view.getByText('Robson Square')).toBeTruthy();
  fireEvent.press(view.getByText('View chapter'));
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenLastCalledWith('robson');
  fireEvent.press(view.getByText('List'));
  expect(
    view.getAllByRole('button', { name: /^Visit / }).map((b) => b.props.accessibilityLabel)
  ).toEqual(ids.map((id) => 'Visit ' + titles[id] + ', Arrival pending'));
  expect(view.getByText(/0 of 5 complete/)).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: /Visit Vancouver/ }));
  expect(open).toHaveBeenLastCalledWith('art-gallery');
  expect(isStop('__proto__')).toBe(false);
  expect(isStop(['dinner'])).toBe(false);
});

it('leaves the list and retry usable if the native map fails', () => {
  const open = jest.fn();
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    mockBroken = true;
    const view = render(<Stops chapters={chapters} open={open} />);
    expect(view.getByText(/Map unavailable/)).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: /Visit The Mackenzie/ }));
    expect(open).toHaveBeenCalledWith('dinner');
    mockBroken = false;
    fireEvent.press(view.getByText('Reload map'));
    expect(view.queryByText(/Map unavailable/)).toBeNull();
  } finally {
    mockBroken = false;
    errors.mockRestore();
  }
});
