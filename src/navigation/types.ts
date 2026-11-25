import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RouteProp, NavigatorScreenParams } from '@react-navigation/native';
import type { LibraryTabType } from '../store/useSettingsStore';
export type HomeStackParamList = {
    Home: undefined;
    ArtistDetail: { artistId: string; fromPlayer?: boolean };
    AlbumDetail: { albumId: string; fromPlayer?: boolean };
    PlaylistDetail: { playlistId: string };
    FavoritesDetail: undefined;
    WeeklyActivity: { fromProfile?: boolean } | undefined;
    TagDetail: { tagId: string; tagName: string; tagColor: string };
    SmartListDetail: { smartListId: string };
    UserProfile: undefined;
    Support: undefined;
    Settings: undefined;
    ActivityHistory: undefined;
    FolderDetail: { folderPath: string; folderName?: string };
    Notifications: undefined;
};

export type ActivityStackParamList = {
    Activity: undefined;
    TagDetail: { tagId: string; tagName: string; tagColor: string };
    ArtistDetail: { artistId: string; fromPlayer?: boolean };
    AlbumDetail: { albumId: string; fromPlayer?: boolean };
    SmartListDetail: { smartListId: string };
    ActivityHistory: undefined;
};

export type LibraryStackParamList = {
    Library: { tab?: LibraryTabType } | undefined;
    ArtistDetail: { artistId: string; fromPlayer?: boolean };
    AlbumDetail: { albumId: string; fromPlayer?: boolean };
    TagDetail: { tagId: string; tagName: string; tagColor: string };
    FavoritesDetail: undefined;
    PlaylistDetail: { playlistId: string };
    SmartListDetail: { smartListId: string };
    Support: undefined;
    FolderDetail: { folderPath: string; folderName?: string };
};

export type SearchStackParamList = {
    Search: undefined;
    ArtistDetail: { artistId: string; fromPlayer?: boolean };
    AlbumDetail: { albumId: string; fromPlayer?: boolean };
    TagDetail: { tagId: string; tagName: string; tagColor: string };
    PlaylistDetail: { playlistId: string };
    SmartListDetail: { smartListId: string };
    FolderDetail: { folderPath: string; folderName?: string };
};

export type TagsStackParamList = {
    Tags: undefined;
    TagDetail: { tagId: string; tagName: string; tagColor: string };
    ArtistDetail: { artistId: string; fromPlayer?: boolean };
    AlbumDetail: { albumId: string; fromPlayer?: boolean };
};

export interface ShareSongParams {
    trackId: string;
    title: string;
    artist: string;
    album?: string;
    coverUrl?: string | null;
    fileUrl: string;
    duration?: number;
}

export interface ShareLyricsParams {
    trackId: string;
    title: string;
    artist: string;
    album?: string;
    coverUrl?: string | null;
    lyricsLines: { time?: number; text: string }[];
    initialIndex?: number;
}

export type PlayerStackParamList = {
    PlayerHome: undefined;
    ArtistDetail: { artistId: string; fromPlayer?: boolean };
    AlbumDetail: { albumId: string; fromPlayer?: boolean };
    Lyrics: undefined;
    LyricsEditor: { trackId: string };
    LyricsSync: { trackId: string };
    ShareSong: ShareSongParams;
    ShareLyrics: ShareLyricsParams;
};

export type RootStackParamList = {
    TimestampsEditor: { trackId: string };
    Main: NavigatorScreenParams<MainTabParamList> | undefined;
    Player: undefined | NavigatorScreenParams<PlayerStackParamList>;
    DebugHistory: undefined;
    ShareStats: {
        formattedPeriodText: string;
        metric: 'duration' | 'plays';
        totalHours: number;
        totalPlays: number;
        topArtists: any[];
        topSongs: any[];
    };
    ShareSong: ShareSongParams;
    ShareLyrics: ShareLyricsParams;
};

export type MainTabParamList = {
    Inicio: NavigatorScreenParams<HomeStackParamList> | undefined;
    Biblioteca: NavigatorScreenParams<LibraryStackParamList> | undefined;
    Buscar: NavigatorScreenParams<SearchStackParamList> | undefined;
    Etiquetas: NavigatorScreenParams<TagsStackParamList> | undefined;
    Actividad: NavigatorScreenParams<ActivityStackParamList> | undefined;
};

export type HomeNavigationProp = NativeStackNavigationProp<HomeStackParamList>;
export type LibraryNavigationProp = NativeStackNavigationProp<LibraryStackParamList>;
export type SearchNavigationProp = NativeStackNavigationProp<SearchStackParamList>;
export type TagsNavigationProp = NativeStackNavigationProp<TagsStackParamList>;
export type ActivityNavigationProp = NativeStackNavigationProp<ActivityStackParamList>;
export type ArtistDetailRouteProp = RouteProp<LibraryStackParamList, 'ArtistDetail'>;
export type AlbumDetailRouteProp = RouteProp<LibraryStackParamList, 'AlbumDetail'>;
export type TagDetailRouteProp = RouteProp<SearchStackParamList, 'TagDetail'>;
export type FolderDetailRouteProp = RouteProp<LibraryStackParamList, 'FolderDetail'>;
export type FolderDetailNavigationProp = NativeStackNavigationProp<LibraryStackParamList, 'FolderDetail'>;

export type MainNavigationProp = NativeStackNavigationProp<RootStackParamList>;
