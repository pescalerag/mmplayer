import * as SecureStore from 'expo-secure-store';
import { createMMKV } from 'react-native-mmkv';
import { createCloudConnections, type CloudSource } from '../../packages/core/src/cloudLibrary';
import { createCloudCatalogController } from './cloudCatalogController';
import { useSettingsStore } from '../store/useSettingsStore';

const storage = createMMKV();
const sourcesKey = 'cloud-sources';
const keyForSource = (id: string) => `cloud.token.${id}`;
const connections = createCloudConnections({
  read: async () => JSON.parse(storage.getString(sourcesKey) ?? '[]') as CloudSource[],
  write: async sources => { storage.set(sourcesKey, JSON.stringify(sources)); },
  getToken: id => SecureStore.getItemAsync(keyForSource(id)),
  setToken: (id, token) => SecureStore.setItemAsync(keyForSource(id), token),
  deleteToken: id => SecureStore.deleteItemAsync(keyForSource(id)),
}, fetch, async (...args) => (await import('./driveMetadata')).readDriveMetadata(...args));

export const CloudLibraryService = createCloudCatalogController(connections, async () => {
  if (!useSettingsStore.getState().cloudWifiOnly) return;
  const { getNetworkStateAsync, NetworkStateType } = await import('expo-network');
  const network = await getNetworkStateAsync();
  if (!network.isConnected || (network.type !== NetworkStateType.WIFI && network.type !== NetworkStateType.ETHERNET)) {
    throw new Error('cloud.wifi_required');
  }
});

export const resolveCloudMedia = connections.media;
