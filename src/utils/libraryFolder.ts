import { Q } from '@nozbe/watermelondb';
import type Track from '../database/models/Track';
import { safeDecodeURIComponent } from './safeDecode';

const remotePrefix = 'mmplayer-folder://';

export function trackFolderPath(track: Pick<Track, 'sourceId' | 'remoteFolderId' | 'fileUrl'>): string | null {
    if (track.sourceId) {
        return track.remoteFolderId
            ? `${remotePrefix}${encodeURIComponent(track.sourceId)}/${encodeURIComponent(track.remoteFolderId)}`
            : null;
    }
    const separator = track.fileUrl.lastIndexOf('/');
    return separator < 0 ? null : track.fileUrl.slice(0, separator);
}

export function isRemoteFolder(path: string) {
    return path.startsWith(remotePrefix);
}

export function libraryFolderQuery(path: string): Q.Clause[] {
    if (isRemoteFolder(path)) {
        const [source, folder, tail] = path.slice(remotePrefix.length).split('/').map(safeDecodeURIComponent);
        if (source && folder && tail === undefined) return [Q.where('source_id', source), Q.where('remote_folder_id', folder)];
        return [Q.where('id', '')];
    }
    return [Q.where('file_url', Q.like(`${Q.sanitizeLikeString(path)}%`))];
}
