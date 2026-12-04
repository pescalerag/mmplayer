import { appSchema, tableSchema, type ColumnSchema } from '@nozbe/watermelondb';

export const sourceColumn: ColumnSchema = { name: 'source_id', type: 'string', isOptional: true, isIndexed: true };
export const remoteMediaColumns: ColumnSchema[] = [
    { name: 'remote_folder_name', type: 'string', isOptional: true },
    { name: 'remote_format', type: 'string', isOptional: true },
];
export const remoteTrackColumns: ColumnSchema[] = [
    sourceColumn,
    { name: 'remote_id', type: 'string', isOptional: true },
    { name: 'remote_folder_id', type: 'string', isOptional: true },
    { name: 'remote_revision', type: 'string', isOptional: true },
    { name: 'remote_unavailable', type: 'boolean', isOptional: true },
];

export const mySchema = appSchema({
    version: 25,
    tables: [
        tableSchema({
            name: 'tracks',
            columns: [
                { name: 'title', type: 'string' },
                { name: 'normalized_title', type: 'string' },
                { name: 'file_url', type: 'string' },
                ...remoteTrackColumns,
                ...remoteMediaColumns,
                { name: 'duration', type: 'number' },
                { name: 'is_favorite', type: 'boolean' },
                { name: 'album_id', type: 'string', isIndexed: true },
                { name: 'artist_id', type: 'string', isIndexed: true },
                { name: 'track_number', type: 'number', isOptional: true },
                { name: 'disc_number', type: 'number', isOptional: true },
                { name: 'last_modified', type: 'number', isOptional: true },
                { name: 'replay_gain', type: 'number', isOptional: true },
                { name: 'replay_peak', type: 'number', isOptional: true },
                { name: 'lyrics_lrc', type: 'string', isOptional: true },
                { name: 'skip_segments', type: 'string', isOptional: true },
                { name: 'lyrics_fetch_failed', type: 'boolean', isOptional: true },
                { name: 'bg_video', type: 'string', isOptional: true },
                { name: 'rating', type: 'number', isOptional: true },
                { name: 'genre', type: 'string', isOptional: true },
                { name: 'is_excluded_from_shuffle', type: 'boolean', isOptional: true, isIndexed: true },
            ],
        }),
        tableSchema({
            name: 'albums',
            columns: [
                { name: 'title', type: 'string' },
                { name: 'normalized_title', type: 'string' },
                sourceColumn,
                { name: 'year', type: 'number', isOptional: true },
                { name: 'cover_url', type: 'string', isOptional: true }, // Portada local
                { name: 'cover_color', type: 'string', isOptional: true },
                { name: 'cover_color_source', type: 'string', isOptional: true },
                { name: 'cd_art_url', type: 'string', isOptional: true },
                { name: 'artist_id', type: 'string', isIndexed: true },
                { name: 'is_pinned', type: 'boolean', isOptional: true },
                { name: 'is_excluded_from_shuffle', type: 'boolean', isOptional: true, isIndexed: true },
            ],
        }),
        tableSchema({
            name: 'artists',
            columns: [
                { name: 'name', type: 'string' },
                { name: 'normalized_name', type: 'string' },
                { name: 'image_url', type: 'string', isOptional: true },
                { name: 'is_pinned', type: 'boolean', isOptional: true },
            ],
        }),
        tableSchema({
            name: 'search_history',
            columns: [
                { name: 'query', type: 'string', isIndexed: true },
                { name: 'updated_at', type: 'number' },
            ],
        }),
        tableSchema({
            name: 'playlists',
            columns: [
                { name: 'name', type: 'string' },
                { name: 'description', type: 'string', isOptional: true },
                { name: 'cover_custom_url', type: 'string', isOptional: true }, // Tu cover custom (MVP)
                { name: 'cover_url', type: 'string', isOptional: true },
                { name: 'cover_initialized', type: 'boolean', isOptional: true },
                { name: 'header_custom_url', type: 'string', isOptional: true }, // Tu header custom (MVP)
                { name: 'created_at', type: 'number' },
                { name: 'is_pinned', type: 'boolean', isOptional: true },
            ],
        }),
        tableSchema({
            name: 'tags',
            columns: [
                { name: 'name', type: 'string' },           // Original con acentos/mayúsculas (UI)
                { name: 'normalized_name', type: 'string' }, // Limpio para búsquedas
                { name: 'color', type: 'string' },
                { name: 'is_auto', type: 'boolean' },
            ],
        }),
        // Tablas pivote para las relaciones Muchos a Muchos
        tableSchema({
            name: 'playlist_tracks',
            columns: [
                { name: 'playlist_id', type: 'string', isIndexed: true },
                { name: 'track_id', type: 'string', isIndexed: true },
                { name: 'order', type: 'number' }, // Para saber el orden de la canción en la lista
            ],
        }),
        tableSchema({
            name: 'track_tags',
            columns: [
                { name: 'track_id', type: 'string', isIndexed: true },
                { name: 'tag_id', type: 'string', isIndexed: true },
            ],
        }),
        tableSchema({
            name: 'album_tags',
            columns: [
                { name: 'album_id', type: 'string', isIndexed: true },
                { name: 'tag_id', type: 'string', isIndexed: true },
            ],
        }),
        tableSchema({
            name: 'track_collaborators',
            columns: [
                { name: 'track_id', type: 'string', isIndexed: true },
                { name: 'artist_id', type: 'string', isIndexed: true },
            ],
        }),
        tableSchema({
            name: 'playback_history',
            columns: [
                { name: 'item_id', type: 'string', isIndexed: true },
                { name: 'item_type', type: 'string', isIndexed: true },
                { name: 'play_context', type: 'string' },
                { name: 'duration_played', type: 'number', isOptional: true },
                { name: 'played_at', type: 'number', isIndexed: true },
                { name: 'tags_captured', type: 'boolean', isOptional: true },
            ],
        }),
        tableSchema({
            name: 'playback_history_tags',
            columns: [
                { name: 'history_id', type: 'string', isIndexed: true },
                { name: 'tag_id', type: 'string', isIndexed: true },
                { name: 'scope', type: 'string', isIndexed: true },
            ],
        }),
        tableSchema({
            name: 'notifications',
            columns: [
                { name: 'type', type: 'string' },
                { name: 'title', type: 'string' },
                { name: 'description', type: 'string', isOptional: true },
                { name: 'created_at', type: 'number', isIndexed: true },
                { name: 'is_read', type: 'boolean', isIndexed: true },
                { name: 'action_type', type: 'string', isOptional: true },
                { name: 'action_payload', type: 'string', isOptional: true },
            ],
        }),
    ],
});
