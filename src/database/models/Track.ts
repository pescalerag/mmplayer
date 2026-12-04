import { Model, Q } from '@nozbe/watermelondb';
import { children, field, lazy, relation, text } from '@nozbe/watermelondb/decorators';


export default class Track extends Model {
    static readonly table = 'tracks';

    static readonly associations = {
        albums: { type: 'belongs_to' as const, key: 'album_id' },
        artists: { type: 'belongs_to' as const, key: 'artist_id' },
        track_tags: { type: 'has_many' as const, foreignKey: 'track_id' },
        track_collaborators: { type: 'has_many' as const, foreignKey: 'track_id' },
    };

    @text('title') title: string;
    @text('normalized_title') normalizedTitle: string;
    @text('file_url') fileUrl: string;
    @field('source_id') sourceId: string | null;
    @field('remote_id') remoteId: string | null;
    @field('remote_folder_id') remoteFolderId: string | null;
    @field('remote_folder_name') remoteFolderName: string | null;
    @field('remote_format') remoteFormat: string | null;
    @field('remote_revision') remoteRevision: string | null;
    @field('remote_unavailable') remoteUnavailable: boolean | null;
    @field('duration') duration: number;
    @field('is_favorite') isFavorite: boolean;
    @field('track_number') trackNumber: number | null;
    @field('disc_number') discNumber: number | null;
    @field('last_modified') lastModified: number;
    @field('replay_gain') replayGain: number | null;
    @field('replay_peak') replayPeak: number | null;
    @field('lyrics_lrc') lyricsLRC: string | null;
    @text('skip_segments') skipSegments: string | null;
    @field('lyrics_fetch_failed') lyricsFetchFailed: boolean;
    @text('bg_video') bgVideo: string | null;
    @field('rating') rating: number | null;
    @field('genre') genre: string | null;
    @field('is_excluded_from_shuffle') isExcludedFromShuffle: boolean;

    @relation('albums', 'album_id') album: any;
    @relation('artists', 'artist_id') artist: any;

    @children('track_tags') trackTags: any;
    @children('track_collaborators') trackCollaboratorsRelation: any;

    @lazy queryCollaborators = this.collections.get('artists').query(
        Q.on('track_collaborators', 'track_id', this.id)
    );

    @lazy queryTags = this.collections.get('tags').query(
        Q.on('track_tags', 'track_id', this.id),
        Q.sortBy('name', Q.asc)
    );

    async toggleLike(): Promise<void> {
        await this.database.write(async () => {
            await this.update(t => {
                t.isFavorite = !t.isFavorite;
            });
        });
    }

    async updateRating(value: number | null): Promise<void> {
        await this.database.write(async () => {
            await this.update(t => {
                t.rating = value;
            });
        });
    }

    async updateBgVideo(uri: string | null): Promise<void> {
        await this.database.write(async () => {
            await this.update(t => {
                t.bgVideo = uri;
            });
        });
    }

    async toggleExcludeFromShuffle(): Promise<void> {
        await this.database.write(async () => {
            await this.update(t => {
                t.isExcludedFromShuffle = !t.isExcludedFromShuffle;
            });
        });
    }

    async setExcludeFromShuffle(excluded: boolean): Promise<void> {
        await this.database.write(async () => {
            await this.update(t => {
                t.isExcludedFromShuffle = excluded;
            });
        });
    }
}
