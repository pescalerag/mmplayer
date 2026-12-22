import * as FileSystem from 'expo-file-system/legacy';
import type { CloudCover, CloudTrack } from '../../packages/core/src/cloudLibrary';

const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function cacheCloudCovers(
    tracks: CloudTrack[],
    download: (trackId: string) => Promise<CloudCover | null>,
) {
    const pending = new Map<string, Promise<string | undefined>>();
    const directory = FileSystem.documentDirectory && `${FileSystem.documentDirectory}cloud-covers/`;
    if (!directory || !tracks.some(track => track.coverId)) return tracks;
    try {
        await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    } catch {
        return tracks;
    }

    async function cache(trackId: string, coverId: string) {
        const paths = Object.values(extensions).map(extension => `${directory}${coverId}.${extension}`);
        try {
            for (const path of paths) {
                if ((await FileSystem.getInfoAsync(path)).exists) return path;
            }
            const picture = await download(trackId);
            if (picture?.id !== coverId) return undefined;
            const path = `${directory}${coverId}.${extensions[picture.type]}`;
            await FileSystem.writeAsStringAsync(path, picture.base64, { encoding: FileSystem.EncodingType.Base64 });
            return path;
        } catch {
            return undefined;
        }
    }

    const result = [];
    for (let index = 0; index < tracks.length; index += 4) {
        result.push(...await Promise.all(tracks.slice(index, index + 4).map(async track => {
            if (!track.coverId) return track;
            let cover = pending.get(track.coverId);
            if (!cover) {
                cover = cache(track.id, track.coverId);
                pending.set(track.coverId, cover);
            }
            const coverUrl = await cover;
            return { ...track, coverUrl };
        })));
    }
    return result;
}
