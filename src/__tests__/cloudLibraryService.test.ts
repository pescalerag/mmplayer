import * as SecureStore from 'expo-secure-store';
import { createMMKV } from 'react-native-mmkv';
import { useSettingsStore } from '../store/useSettingsStore';
import { getNetworkStateAsync, NetworkStateType } from 'expo-network';

jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(),
  NetworkStateType: { WIFI: 'WIFI', ETHERNET: 'ETHERNET', CELLULAR: 'CELLULAR' },
}));

jest.mock('../database', () => ({
  database: { get: () => ({ query: () => ({ fetchIds: async () => [] }) }) },
}));
jest.mock('../../packages/data/src/remoteCatalog', () => ({
  upsertRemoteTracks: jest.fn(),
  markMissingRemoteTracks: jest.fn(),
}));
jest.mock('react-native-mmkv', () => {
  const values = new Map();
  return { createMMKV: () => ({
    getString: (key: string) => values.get(key),
    set: (key: string, value: string) => values.set(key, value),
  }) };
});
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

test('stores Android cloud credentials through SecureStore and catalog metadata separately', async () => {
  const fetchMock = jest.spyOn(global, 'fetch');
  const { CloudLibraryService, resolveCloudMedia } = await import('../services/CloudLibraryService');
  await expect(CloudLibraryService.listSources()).resolves.toEqual([]);
  fetchMock.mockResolvedValueOnce({ status: 200, ok: true, json: async () => ({ id: 'server', name: 'Music' }) } as Response);
  try {
    useSettingsStore.setState({ cloudWifiOnly: true });
    jest.mocked(getNetworkStateAsync).mockResolvedValueOnce({ isConnected: true, type: NetworkStateType.CELLULAR });
    await expect(CloudLibraryService.addSource('https://music.test', 'explicit-test-credential')).rejects.toThrow('cloud.wifi_required');
    expect(fetchMock).not.toHaveBeenCalled();
    jest.mocked(getNetworkStateAsync).mockResolvedValueOnce({ isConnected: true, type: NetworkStateType.WIFI });
    await CloudLibraryService.addSource('https://music.test', 'explicit-test-credential');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('cloud.token.server', 'explicit-test-credential');
    expect(createMMKV().getString('cloud-sources')).not.toContain('explicit-test-credential');
    expect((await resolveCloudMedia('server', 'file'))?.headers.Authorization).toBe('Bearer explicit-test-credential');
    await CloudLibraryService.disconnectSource('server');
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith('cloud.token.server');
    await expect(resolveCloudMedia('server', 'file')).resolves.toBeNull();
  } finally {
    useSettingsStore.setState({ cloudWifiOnly: false });
    fetchMock.mockRestore();
  }
});
