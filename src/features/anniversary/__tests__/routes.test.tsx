import { View } from 'react-native';
import { render } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import Controls from '../../../../app/(tabs)/anniversary/controls';
import Visit from '../../../../app/(tabs)/anniversary/visit';
import { AdventureAccess } from '../access';
import { Journey } from '../Journey';
import { Organizer } from '../Organizer';
import type { Discovery } from '../../../types/adventure';

jest.mock('expo-router', () => ({
  useLocalSearchParams: jest.fn(),
  router: { replace: jest.fn(), dismissTo: jest.fn() },
}));
jest.mock('@expo/vector-icons/FontAwesome', () => 'Icon');
jest.mock('../Journey', () => ({ Journey: jest.fn(() => null) }));
jest.mock('../Organizer', () => ({ Organizer: jest.fn(() => null) }));
jest.mock('../../../providers/AuthProvider', () => ({ useAuth: jest.fn() }));
jest.mock('../../../providers/CoupleProvider', () => ({ useCouple: jest.fn() }));

const participant = { run: 'live-id', mode: 'live', organizer: false } as const;
const organizer = { ...participant, organizer: true };
const preview = { run: 'trial', mode: 'preview', organizer: true } as const;
const params = useLocalSearchParams as jest.Mock;
function screen(runs: Discovery[], page: React.ReactNode) {
  return (
    <View>
      <AdventureAccess.Provider value={{ runs, owner: 'user.pair', refresh: jest.fn() }}>
        {page}
      </AdventureAccess.Provider>
    </View>
  );
}
beforeEach(() => {
  jest.clearAllMocks();
});

it('denies absent, unrelated or retired targets and participant links to recovery', () => {
  params.mockReturnValue({ run: participant.run, organizer: 'true', mode: 'preview' });
  const view = render(screen([participant], <Controls />));
  expect(Organizer).not.toHaveBeenCalled();
  view.rerender(screen([preview], <Visit />));
  expect(Journey).not.toHaveBeenCalled();
  view.rerender(screen([], <Visit />));
  expect(Journey).not.toHaveBeenCalled();
  view.rerender(screen([organizer], <Controls />));
  expect((Organizer as jest.Mock).mock.calls[0][0].run).toEqual(organizer);
  view.rerender(screen([], <Controls />));
  expect(view.getByText('Return to sessions')).toBeTruthy();
});

it('never turns an organizer into the live player or accepts a supplied role or invalid stop', () => {
  params.mockReturnValue({ run: organizer.run, mode: 'preview', chapter: 'dinner' });
  const view = render(screen([organizer, preview], <Visit />));
  expect(Journey).not.toHaveBeenCalled();
  params.mockReturnValue({ run: preview.run, chapter: 'constructor' });
  view.rerender(screen([organizer, preview], <Visit />));
  expect(Journey).not.toHaveBeenCalled();
  params.mockReturnValue({ run: preview.run, chapter: 'dinner', mode: 'live', organizer: 'false' });
  view.rerender(screen([organizer, preview], <Visit />));
  expect((Journey as jest.Mock).mock.calls[0][0]).toMatchObject({
    chapterId: 'dinner',
    run: preview,
  });
});

it('admits the live organizer to the book only, using the discovered role even for a forged link', () => {
  params.mockReturnValue({
    run: organizer.run,
    view: 'book',
    chapter: 'robson',
    organizer: 'false',
    mode: 'preview',
  });
  const view = render(screen([organizer], <Visit />));
  expect((Journey as jest.Mock).mock.calls[0][0]).toMatchObject({
    run: organizer,
    chapterId: 'robson',
    startInBook: true,
  });
  view.rerender(screen([], <Visit />));
  expect(view.getByText('Return to anniversary')).toBeTruthy();
});
