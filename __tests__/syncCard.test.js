import React from 'react';
import renderer, { act } from 'react-test-renderer';
import SyncCard from '../src/components/SyncComponent/SyncCard';
import { assessmentTracking } from '../src/utils/API/ApiCalls';

let mockRows = [];
const mockTick = () => new Promise((resolve) => setTimeout(resolve, 5));
jest.mock('../src/context/LanguageContext', () => ({ useTranslation: () => ({ t: (k) => k }) }));
jest.mock('../src/context/NetworkContext', () => ({ useInternet: () => ({ isConnected: true }) }));
jest.mock('../src/utils/Helper/Style', () => ({}));
jest.mock('react-native-vector-icons/Ionicons', () => 'Icon');
jest.mock('@components/GlobalText/GlobalText', () => 'GlobalText', { virtual: true });
jest.mock('react-native-background-fetch', () => ({}));
jest.mock('@react-native-community/netinfo', () => ({}));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (cb) => require('react').useEffect(cb, [cb]),
}));
jest.mock('../src/utils/JsHelper/Helper', () => ({ getDataFromStorage: async () => 'u' }));
jest.mock('../src/utils/API/AuthService', () => ({
  getSyncAsessmentOffline: async () => {
    await mockTick();
    return mockRows.length ? [...mockRows] : null;
  },
  deleteAsessmentOffline: async (user, content) => {
    mockRows = mockRows.filter((row) => row.content_id !== content);
  },
  getSyncTelemetryOffline: async () => null,
  getSyncTrackingOffline: async () => null,
}));
jest.mock('../src/utils/API/ApiCalls', () => ({ assessmentTracking: jest.fn() }));

const row = (id) => ({
  user_id: 'u',
  content_id: id,
  payload: JSON.stringify({ identifierWithoutImg: id, scoreDetails: [] }),
});
const wait = (ms) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const sentIds = () => assessmentTracking.mock.calls.map((call) => call[1]);

beforeEach(() => assessmentTracking.mockReset());

test('two mounted cards submit each stored result once and both refresh', async () => {
  mockRows = [row('do_1'), row('do_2')];
  assessmentTracking.mockImplementation(async () => {
    await mockTick();
    return { response: { responseCode: 201 } };
  });
  const first = jest.fn();
  const second = jest.fn();
  let tree;
  await act(async () => {
    tree = renderer.create(<><SyncCard doneSync={first} /><SyncCard doneSync={second} /></>);
  });
  await wait(300);
  expect(sentIds()).toEqual(['do_1', 'do_2']);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
  expect(tree.toJSON()).toBeNull();
  act(() => tree.unmount());
});

test('a failed submission stays stored and a later card can still sync it', async () => {
  mockRows = [row('do_1')];
  assessmentTracking.mockResolvedValueOnce({ response: null });
  let tree;
  await act(async () => { tree = renderer.create(<SyncCard />); });
  await wait(100);
  expect(mockRows).toHaveLength(1);
  expect(tree.toJSON()).not.toBeNull();
  act(() => tree.unmount());

  assessmentTracking.mockResolvedValue({ response: { responseCode: 201 } });
  await act(async () => { tree = renderer.create(<SyncCard />); });
  await wait(100);
  expect(mockRows).toHaveLength(0);
  expect(tree.toJSON()).toBeNull();
  act(() => tree.unmount());
});
