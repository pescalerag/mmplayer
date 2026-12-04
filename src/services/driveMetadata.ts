import { File, Paths } from 'expo-file-system';
import { readMetadata } from '../../modules/native-audio-scanner';
import type { DriveMetadataReader } from '../../packages/core/src/driveSource';

const positive = (value: string) => {
    const number = Number.parseInt(value, 10);
    return Number.isFinite(number) && number > 0 ? number : undefined;
};

let sequence = 0;
// Jaudiotagger locates mdat even when it only reads the movie metadata.
const emptyMdat = Uint8Array.of(0, 0, 0, 8, 0x6d, 0x64, 0x61, 0x74);
export const readDriveMetadata: DriveMetadataReader = async (audio, extension, size, legacyTag) => {
    const temp = new File(Paths.cache, `drive-tags-${Date.now()}-${sequence++}.${extension}`);
    try {
        temp.create();
        const suffix = extension === 'm4a' ? emptyMdat : legacyTag;
        if (suffix) {
            const tagged = new Uint8Array(audio.length + suffix.length);
            tagged.set(audio);
            tagged.set(suffix, audio.length);
            temp.write(tagged);
        } else {
            temp.write(audio);
        }
        const metadata = await readMetadata(temp.uri, true);
        const duration = size === audio.length || extension !== 'mp3' ? metadata.duration : undefined;
        return {
            tags: {
                ...(metadata.title ? { title: metadata.title } : {}),
                artist: metadata.artist, albumArtist: metadata.albumArtist, album: metadata.album,
                duration: duration && duration > 0 ? duration : 0,
                year: positive(metadata.year), trackNumber: positive(metadata.trackNumber),
                discNumber: positive(metadata.discNumber), genre: metadata.genre,
            },
            cover: metadata.cloudCover,
        };
    } finally {
        if (temp.exists) temp.delete();
    }
};
