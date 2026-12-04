import * as FileSystem from 'expo-file-system/legacy';
import { cacheCloudCovers } from '../services/cloudCovers';

jest.mock('expo-file-system/legacy', () => ({
    documentDirectory: 'file:///documents/',
    makeDirectoryAsync: jest.fn(),
    getInfoAsync: jest.fn(),
    writeAsStringAsync: jest.fn(),
    EncodingType: { Base64: 'base64' },
}));

const track = { id: 'track', title: 'Pista', artist: 'Artista', album: 'Álbum', duration: 1 };
const coverId = 'a'.repeat(64);
const destination = `file:///documents/cloud-covers/${coverId}.png`;

test('downloads once for duplicate embedded covers and reuses the saved image', async () => {
    const tracks = [{ ...track, coverId }, { ...track, id: 'second', coverId }, track];
    const download = jest.fn(async () => ({ id: coverId, type: 'image/png' as const, base64: 'AA==' }));
    jest.mocked(FileSystem.getInfoAsync).mockResolvedValue({ exists: false, isDirectory: false, uri: '' });
    await expect(cacheCloudCovers(tracks, download)).resolves.toEqual([
        { ...tracks[0], coverUrl: destination },
        { ...tracks[1], coverUrl: destination },
        track,
    ]);
    expect(download).toHaveBeenCalledTimes(1);
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(destination, 'AA==', { encoding: 'base64' });
    jest.mocked(FileSystem.getInfoAsync).mockImplementation(async uri => (
        uri === destination
            ? { exists: true, isDirectory: false, size: 1, modificationTime: 0, uri }
            : { exists: false, isDirectory: false, uri }
    ));
    download.mockClear();
    await cacheCloudCovers(tracks, download);
    expect(download).not.toHaveBeenCalled();
});

test('keeps importing the catalogue when a cover is absent, wrong or cannot be saved', async () => {
    const input = [{ ...track, coverId }];
    jest.mocked(FileSystem.getInfoAsync).mockResolvedValue({ exists: false, isDirectory: false, uri: '' });
    const download = jest.fn().mockResolvedValueOnce({ id: 'wrong' }).mockRejectedValueOnce(Error('offline'));
    await expect(cacheCloudCovers([track], download)).resolves.toEqual([track]);
    await expect(cacheCloudCovers(input, download)).resolves.toEqual(input);
    await expect(cacheCloudCovers(input, download)).resolves.toEqual(input);
    jest.mocked(FileSystem.makeDirectoryAsync).mockRejectedValueOnce(Error('no write access'));
    await expect(cacheCloudCovers(input, download)).resolves.toEqual(input);
});
