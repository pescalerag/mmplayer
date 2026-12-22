export function remoteTrackUrl(id: string): string {
    return `mmplayer-remote://track/${encodeURIComponent(id)}`;
}
