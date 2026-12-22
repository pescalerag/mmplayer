import { File } from 'expo-file-system';
import { readMetadata } from '../../modules/native-audio-scanner';
import { readDriveMetadata } from '../services/driveMetadata';

const mockDelete = jest.fn();
const mockWrite = jest.fn();
jest.mock('expo-file-system', () => ({
    Paths: { cache: 'file:///cache/' },
    File: jest.fn(function (_root, name) {
        Object.assign(this, { uri: `file:///cache/${name}`, exists: true, create: jest.fn(), write: mockWrite, delete: mockDelete });
    }),
}));
jest.mock('../../modules/native-audio-scanner', () => ({ readMetadata: jest.fn() }));

test('reads the tags of the bounded temporary file and removes it after reading', async () => {
    const image = { id: 'a'.repeat(64), type: 'image/png' as const, base64: 'AQ==' };
    jest.mocked(readMetadata).mockResolvedValue({
        title: 'Title', artist: 'Artist', album: 'Album', albumArtist: 'Album Artist',
        trackNumber: '4/8', discNumber: '0', duration: 49, year: '2024', genre: 'Rock', cloudCover: image,
    });
    const bytes = new Uint8Array([1, 2]);
    const result = await readDriveMetadata(bytes, 'mp3', 2);
    expect(File).toHaveBeenCalledWith('file:///cache/', expect.stringMatching(/\.mp3$/));
    expect(mockWrite).toHaveBeenCalledWith(bytes);
    expect(readMetadata).toHaveBeenCalledWith(expect.stringMatching(/\.mp3$/), true);
    expect(result).toMatchObject({ tags: { title: 'Title', artist: 'Artist', duration: 49, trackNumber: 4, year: 2024 }, cover: image });
    expect((await readDriveMetadata(bytes, 'mp3', 3)).tags.duration).toBe(0);
    expect((await readDriveMetadata(bytes, 'mp3', 4, new Uint8Array([3, 4]))).tags.duration).toBe(0);
    expect(mockWrite).toHaveBeenLastCalledWith(new Uint8Array([1, 2, 3, 4]));
    expect((await readDriveMetadata(bytes, 'flac', 3)).tags.duration).toBe(49);
    expect((await readDriveMetadata(bytes, 'm4a', 3)).tags.duration).toBe(49);
    expect(mockWrite).toHaveBeenLastCalledWith(Uint8Array.of(1, 2, 0, 0, 0, 8, 109, 100, 97, 116));
    jest.mocked(readMetadata).mockRejectedValueOnce(Error('invalid tags'));
    await expect(readDriveMetadata(bytes, 'flac', 3)).rejects.toThrow('invalid tags');
    expect(mockDelete).toHaveBeenCalledTimes(6);
});
