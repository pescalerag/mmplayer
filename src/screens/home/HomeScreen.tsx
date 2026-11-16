import { HeaderHistoryControls } from '../../components/layouts/HeaderHistoryControls';
import Playlist from '../../database/models/Playlist';
import { SmartListSummaryService } from '../../services/SmartListSummaryService';
import { ThemeHeaderAccent } from '../../components/layouts/ThemeHeaderAccent';
import i18n from '../../constants/i18n';
import { getMediaDisplayTitle } from '../../utils/libraryMetadata';
import { TopRatedAlbumsSection } from '@/components/home/TopRatedAlbumsSection';
import { PlayingIndicator } from '@/components/common/PlayingIndicator';
import { useAppTheme } from '@/hooks/useAppTheme';
import { openAlbumMenu, openArtistMenu, openHomeSections, openPlaylistMenu, openTrackMenu } from '@/store/useUIStore';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Q } from '@nozbe/watermelondb';
import { useNavigation } from '@react-navigation/native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Dimensions, FlatList, Platform, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ContextMenuTouchableOpacity as TouchableOpacity } from '@/components/common/ContextMenuTouchables';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { State } from 'react-native-track-player';
import { database } from '../../database';
import Album from '../../database/models/Album';
import Artist from '../../database/models/Artist';
import Track from '../../database/models/Track';
import { usePlaybackState } from '../../hooks/usePlaybackState';
import { HistoryService } from '../../services/HistoryService';
import { SmartListService } from '../../services/SmartListService';
import { LibraryRefreshService } from '../../services/LibraryRefreshService';


import { usePlayerStore } from '../../store/usePlayerStore';

import { HomeSection, useSettingsStore } from '../../store/useSettingsStore';

import { MediaCard } from '@/components/cards/MediaCard';
import { StatsWidget } from '@/components/cards/StatsWidget';
import { GlobalShuffleButton } from '@/components/common/GlobalShuffleButton';
import { HorizontalCarousel } from '@/components/layouts/HorizontalCarousel';
import { NotificationService } from '../../services/NotificationService';
import { useNotificationStore } from '../../store/useNotificationStore';
import { useStatsStore } from '../../store/useStatsStore';
import { shuffleArray } from '../../utils/shuffle';
import Animated from 'react-native-reanimated';
import { useCascadeEntry } from '@/hooks/useCascadeEntry';
import { RetainedResource } from '@/utils/retainedResource';
import { useObservedRefresh } from '../../hooks/useObservedRefresh';
import { STAT_TABLES } from '../../services/ScreenDataChanges';
import { useLibraryGridLayout, useScreenWidth } from '../../hooks/useScreenWidth';
import { openLibraryTab } from '../../navigation/tabNavigation';
import type { RecentItem } from '../../store/usePlayerStore';

const { width } = Dimensions.get('window');

const recentIcons = {
    album: 'albums',
    artist: 'musical-note',
    track: 'musical-note',
    folder: 'folder',
} as const;
type MediaSelection = Pick<RecentItem, 'id' | 'type'> & { title?: string };

const RecentMediaCard = React.memo(({ item, isActuallyPlaying, activeTrack, onPress, onLongPress }: {
    item: RecentItem;
    isActuallyPlaying: boolean;
    activeTrack: Track | null;
    onPress: (item: RecentItem) => void;
    onLongPress: (item: RecentItem) => void;
}) => {
    const screenWidth = useScreenWidth();
    useTranslation();
    const { colors, fonts, layout, spacing, radii, fontWeights } = useAppTheme();
    const styles = React.useMemo(() => getStyles(colors, fonts, layout, spacing, radii, fontWeights, screenWidth), [colors, fonts, layout, spacing, radii, fontWeights, screenWidth]);
    const [imageError, setImageError] = React.useState(false);

    React.useEffect(() => {
        setImageError(false);
    }, [item.id, item.imageUrl]);

    const isCurrentTrack = item.type === 'track' && activeTrack?.id === item.id;
    const isActive = isCurrentTrack;

    const imageUrl = item.type === 'folder' || imageError ? undefined : item.imageUrl?.trim();

    const handlePress = React.useCallback(() => onPress(item), [item, onPress]);
    const handleLongPress = React.useCallback(() => onLongPress?.(item), [item, onLongPress]);

    return (
        <TouchableOpacity
            testID="home-recent-media-card"
            style={[styles.gridCard, isActive && styles.gridCardActive]}
            onPress={handlePress}
            onLongPress={handleLongPress}
            delayLongPress={300}
            activeOpacity={0.7}
        >
            {imageUrl && imageUrl !== 'null' ? (
                <Image
                    source={{ uri: imageUrl }}
                    style={styles.gridImage}
                    contentFit="cover"
                    onError={() => setImageError(true)}
                />
            ) : (
                <View style={[styles.gridImage, styles.placeholderGrid]}>
                    <Ionicons name={recentIcons[item.type]} size={24} color={colors.textSecondary} />
                </View>
            )}
            <View style={styles.gridInfo}>
                <Text style={[styles.gridTitle, isActive && styles.gridTitleActive]} numberOfLines={2}>
                    {getMediaDisplayTitle(item.type, item.title)}
                </Text>
                {isCurrentTrack && (
                    <PlayingIndicator isPaused={!isActuallyPlaying} color={colors.accentLight} />
                )}
            </View>
        </TouchableOpacity>
    );
});
RecentMediaCard.displayName = 'RecentMediaCard';

interface UserTierBadgeProps {
    userTier: string;
    onPress: () => void;
    styles: any;
}

const UserTierBadge = React.memo(({ userTier, onPress, styles }: UserTierBadgeProps) => {
    const isVip = userTier === 'VIP';
    const isSupporter = userTier === 'SUPPORTER';

    let tierLabel = 'USER';
    if (isVip) {
        tierLabel = 'VIP';
    } else if (isSupporter) {
        tierLabel = 'SUPPORTER';
    }

    return (
        <TouchableOpacity
            style={[
                styles.userTierBadge,
                isVip && styles.userTierBadgeVip,
                isSupporter && styles.userTierBadgeSupporter,
            ]}
            onPress={onPress}
            activeOpacity={0.7}
        >
            {isVip && <MaterialCommunityIcons name="crown" size={12} color="#FBBF24" />}
            {isSupporter && <Ionicons name="heart" size={11} color="#2DD4BF" />}
            <Text
                style={[
                    styles.userTierBadgeText,
                    isVip && styles.userTierBadgeTextVip,
                    isSupporter && styles.userTierBadgeTextSupporter,
                ]}
            >
                {tierLabel}
            </Text>
        </TouchableOpacity>
    );
});
UserTierBadge.displayName = 'UserTierBadge';


const getGreetingKey = (): string => {
    const hour = new Date().getHours();
    if (hour >= 6 && hour < 13) return 'home.welcome_morning';
    if (hour >= 13 && hour < 20) return 'home.welcome_afternoon';
    return 'home.welcome_evening';
};

const getCacheBustedAvatarUri = (uri: string) => {
    if (uri.startsWith('file://') && !uri.includes('?t=')) {
        return `${uri}?t=${Date.now()}`;
    }
    return uri;
};

const insertSectionAfterFirstMatch = (order: HomeSection[], item: HomeSection, targetKeys: HomeSection[]) => {
    if (order.includes(item)) return;
    for (const key of targetKeys) {
        const idx = order.indexOf(key);
        if (idx !== -1) {
            order.splice(idx + 1, 0, item);
            return;
        }
    }
    order.unshift(item);
};

const computeHomeSectionsOrder = (homeSectionsOrderRaw?: HomeSection[] | null): HomeSection[] => {
    const order = [...(homeSectionsOrderRaw || [])];
    insertSectionAfterFirstMatch(order, 'smart_playlists', ['recent_media', 'recent_playlists']);
    insertSectionAfterFirstMatch(order, 'stats', ['recent_media']);
    if (!order.includes('shuffle_button')) {
        order.push('shuffle_button');
    }
    return order;
};

const fetchSmartListData = async (t: (key: string) => string) => {
    const lists = await SmartListSummaryService.get();
    return lists.filter(list => list.trackCount > 0).map(list => ({
        id: `smart-list-${list.id}`, type: 'playlist' as const, title: list.name,
        subtitle: `${list.trackCount} ${list.trackCount === 1 ? t('library.song_singular') : t('library.song_plural')}`,
        trackCount: list.trackCount,
    }));
};

const mapAlbumToMediaItem = async (album: Album) => {
    const artist = await album.artist.fetch();
    return {
        id: album.id,
        type: 'album' as const,
        title: album.title,
        subtitle: artist?.name || i18n.t('metadata.unknown_artist'),
        imageUrl: album.coverUrl || '',
    };
};

const mapTrackToMediaItem = async (track: Track) => {
    const [artist, album] = await Promise.all([track.artist.fetch(), track.album.fetch()]);
    return {
        id: track.id,
        type: 'track' as const,
        title: track.title,
        subtitle: artist?.name || i18n.t('metadata.unknown_artist'),
        imageUrl: album?.coverUrl || '',
    };
};

const fetchRecentlyAddedViaSql = async (): Promise<Album[]> => {
    if (Platform.OS === 'web') return [];
    try {
        return await database.collections
            .get<Album>('albums')
            .query(
                Q.unsafeSqlQuery(
                    `SELECT "albums".* FROM "albums"
                     INNER JOIN "tracks" ON "tracks"."album_id" = "albums"."id"
                     WHERE "albums"."_status" is not 'deleted' AND "tracks"."_status" is not 'deleted'
                     GROUP BY "albums"."id"
                     ORDER BY MAX(COALESCE("tracks"."last_modified", 0)) DESC, "albums"."title" ASC
                     LIMIT 10`
                ),
                Q.experimentalJoinTables(['tracks'])
            )
            .fetch();
    } catch (e) {
        console.warn('[HomeScreen] Error fetching recently added albums via unsafeSqlQuery:', e);
        return [];
    }
};

const fetchRecentlyAddedViaFallback = async (): Promise<Album[]> => {
    try {
        const recentTracks = await database.collections
            .get<Track>('tracks')
            .query(
                Q.where('album_id', Q.notEq(null)),
                Q.sortBy('last_modified', Q.desc),
                Q.take(150)
            )
            .fetch();

        const seenAlbumIds = new Set<string>();
        const albumIds: string[] = [];
        for (const track of recentTracks) {
            const aId = (track as any).albumId || (track._raw as any).album_id || track.album?.id;
            if (aId && !seenAlbumIds.has(aId)) {
                seenAlbumIds.add(aId);
                albumIds.push(aId);
                if (albumIds.length >= 10) break;
            }
        }

        if (albumIds.length === 0) return [];

        const fetched = await database.collections
            .get<Album>('albums')
            .query(Q.where('id', Q.oneOf(albumIds)))
            .fetch();
        const map = new Map(fetched.map(a => [a.id, a]));
        return albumIds.map(id => map.get(id)).filter((a): a is Album => Boolean(a));
    } catch (e) {
        console.warn('[HomeScreen] Fallback for recently added albums failed:', e);
        return [];
    }
};

const fetchRecentlyAddedAlbums = async (): Promise<Album[]> => {
    let addedAlbums = await fetchRecentlyAddedViaSql();
    if (!addedAlbums || addedAlbums.length === 0) {
        addedAlbums = await fetchRecentlyAddedViaFallback();
    }
    if (!addedAlbums || addedAlbums.length === 0) {
        addedAlbums = await database.collections
            .get<Album>('albums')
            .query(Q.take(10))
            .fetch();
    }
    return addedAlbums;
};

const fetchExploreAlbums = async (): Promise<Album[]> => {
    const allAlbumIds = await database.collections.get<Album>('albums').query().fetchIds();
    if (allAlbumIds.length === 0) return [];

    const shuffled = shuffleArray(allAlbumIds);
    const randomIds = shuffled.slice(0, 6);
    return database.collections
        .get<Album>('albums')
        .query(Q.where('id', Q.oneOf(randomIds)))
        .fetch();
};

interface HomeData {
    recentlyAdded: Awaited<ReturnType<typeof mapAlbumToMediaItem>>[];
    mostPlayed: Awaited<ReturnType<typeof mapTrackToMediaItem>>[];
    explore: Awaited<ReturnType<typeof mapAlbumToMediaItem>>[];
    smartLists: Awaited<ReturnType<typeof fetchSmartListData>>;
}

const homeResources = {
    recentlyAdded: new RetainedResource<HomeData['recentlyAdded']>(2),
    mostPlayed: new RetainedResource<HomeData['mostPlayed']>(2),
    explore: new RetainedResource<HomeData['explore']>(2),
    smartLists: new RetainedResource<HomeData['smartLists']>(2),
};
const EMPTY_HOME_DATA: HomeData = { recentlyAdded: [], mostPlayed: [], explore: [], smartLists: [] };

export default function HomeScreen({ showTierBadge = true }: { showTierBadge?: boolean } = {}) {
    const screenWidth = useScreenWidth();
    const { cardWidth } = useLibraryGridLayout();
    const mediaCardSize = Platform.OS === 'web' ? cardWidth : 120;
    const { colors, gradients, headerTitleStyle, headerGlow, fonts, layout, spacing, radii, fontWeights } = useAppTheme();
    const styles = React.useMemo(() => getStyles(colors, fonts, layout, spacing, radii, fontWeights, screenWidth), [colors, fonts, layout, spacing, radii, fontWeights, screenWidth]);
    const insets = useSafeAreaInsets();
    const navigation = useNavigation<any>();
    const { t, i18n } = useTranslation();
    const cascade = useCascadeEntry();
    const [headerHeight, setHeaderHeight] = React.useState(100);

    const recentMediaRaw = usePlayerStore(state => state.recentMedia);
    const recentMedia = React.useMemo(() => recentMediaRaw || [], [recentMediaRaw]);
    const recentPlaylistsRaw = usePlayerStore(state => state.recentPlaylists);
    const recentPlaylists = React.useMemo(() => recentPlaylistsRaw || [], [recentPlaylistsRaw]);
    const userAlias = useSettingsStore(state => state.userAlias);
    const userAvatarUri = useSettingsStore(state => state.userAvatarUri);
    const userTier = useSettingsStore(state => state.userTier);
    const homeProfilePosition = useSettingsStore(state => state.homeProfilePosition) || 'left';
    const isProfileRight = homeProfilePosition === 'right';

    const homeSectionsOrderRaw = useSettingsStore(state => state.homeSectionsOrder);
    const homeSectionsVisibilityRaw = useSettingsStore(state => state.homeSectionsVisibility);

    const homeSectionsOrder = React.useMemo(
        () => computeHomeSectionsOrder(homeSectionsOrderRaw),
        [homeSectionsOrderRaw]
    );

    const showHomeGreeting = useSettingsStore(state => state.showHomeGreeting ?? true);
    const showGlobalShuffle = useSettingsStore(state => state.showGlobalShuffle);

    const homeSectionsVisibility = React.useMemo(() => {
        return {
            ...homeSectionsVisibilityRaw,
            smart_playlists: homeSectionsVisibilityRaw?.smart_playlists ?? true,
            stats: homeSectionsVisibilityRaw?.stats ?? true,
            shuffle_button: homeSectionsVisibilityRaw?.shuffle_button ?? showGlobalShuffle ?? true,
        };
    }, [homeSectionsVisibilityRaw, showGlobalShuffle]);

    const activeTrack = usePlayerStore(state => state.activeTrack);
    const playbackStateRN = usePlaybackState();
    const isActuallyPlaying = playbackStateRN.state === State.Playing || playbackStateRN.state === State.Buffering;
    const unreadNotificationsCount = useNotificationStore((state) => state.unreadCount);

    const dataKey = i18n.language;
    const [homeData, setHomeData] = React.useState<HomeData>(() => ({
        recentlyAdded: homeResources.recentlyAdded.read(dataKey) ?? [],
        mostPlayed: homeResources.mostPlayed.read(dataKey) ?? [],
        explore: homeResources.explore.read(dataKey) ?? [],
        smartLists: homeResources.smartLists.read(dataKey) ?? [],
    }));
    const { recentlyAdded, mostPlayed, explore, smartLists } = homeData;
    const isMounted = React.useRef(true);
    useEffect(() => { isMounted.current = true; return () => { isMounted.current = false; }; }, []);
    const currentDataKey = React.useRef(dataKey);
    currentDataKey.current = dataKey;
    const loadSection = React.useCallback(async <K extends keyof HomeData,>(section: K, fetch: () => Promise<HomeData[K]>) => {
        const data = await (homeResources[section] as RetainedResource<HomeData[K]>).load(dataKey, fetch);
        if (isMounted.current && currentDataKey.current === dataKey) setHomeData(previous => ({ ...previous, [section]: data }));
    }, [dataKey]);
    const loadAdded = React.useCallback(() => loadSection('recentlyAdded', async () => Promise.all((await fetchRecentlyAddedAlbums()).map(mapAlbumToMediaItem))), [loadSection]);
    const loadPopular = React.useCallback(() => loadSection('mostPlayed', async () => Promise.all((await HistoryService.getMostPlayedTracks(10)).map(mapTrackToMediaItem))), [loadSection]);
    const exploreIds = React.useRef<string[] | null>(null);
    const loadExplore = React.useCallback(() => loadSection('explore', async () => {
        let albums: Album[];
        if (exploreIds.current === null) albums = await fetchExploreAlbums();
        else {
            albums = await database.get<Album>('albums').query(Q.where('id', Q.oneOf(exploreIds.current))).fetch();
            if (albums.length < Math.min(6, exploreIds.current.length)) {
                const replacements = await fetchExploreAlbums();
                const seen = new Set(albums.map(album => album.id));
                albums.push(...replacements.filter(album => !seen.has(album.id)).slice(0, 6 - albums.length));
            }
        }
        exploreIds.current = albums.map(album => album.id);
        return Promise.all(albums.map(mapAlbumToMediaItem));
    }), [loadSection]);
    const loadSmart = React.useCallback(() => loadSection('smartLists', () => fetchSmartListData(t)), [loadSection, t]);
    const loadStats = React.useCallback(() => useStatsStore.getState().fetchStats(), []);
    const loadRecents = React.useCallback(async () => {
        await HistoryService.initializeDefaultsIfNeeded();
        await usePlayerStore.getState().refreshRecentsFromDatabase();
        const ids = usePlayerStore.getState().recentPlaylists.map(item => item.id).filter(id => id !== 'favorites' && !id.startsWith('smart-list-'));
        if (!ids.length) return;
        const playlists = await database.get<Playlist>('playlists').query(Q.where('id', Q.oneOf(ids))).fetch();
        const byId = new Map(playlists.map(playlist => [playlist.id, playlist]));
        const requested = new Set(ids);
        let changed = false;
        usePlayerStore.setState(state => {
            const updated = state.recentPlaylists.flatMap(item => {
                if (!requested.has(item.id)) return [item];
                const playlist = byId.get(item.id);
                if (!playlist) { changed = true; return []; }
                const imageUrl = playlist.coverCustomUrl || playlist.coverUrl || null;
                if (item.name === playlist.name && item.description === playlist.description && item.imageUrl === imageUrl) return [item];
                changed = true;
                return [{ ...item, name: playlist.name, description: playlist.description, imageUrl }];
            });
            return changed ? { recentPlaylists: updated } : state;
        });
        if (changed) await usePlayerStore.getState().saveRecentsState();
    }, []);
    const loadUnread = React.useCallback(async () => { await NotificationService.getUnreadCount(); }, []);
    useObservedRefresh(loadAdded, ['tracks', 'albums', 'artists'], homeSectionsVisibility.recently_added !== false);
    useObservedRefresh(loadPopular, ['playback_history', 'tracks', 'albums', 'artists'], homeSectionsVisibility.most_played !== false);
    useObservedRefresh(loadExplore, ['albums', 'artists'], homeSectionsVisibility.explore !== false);
    useObservedRefresh(loadSmart, ['tracks', 'playback_history'], homeSectionsVisibility.smart_playlists !== false);
    useObservedRefresh(loadStats, STAT_TABLES, homeSectionsVisibility.stats !== false);
    useObservedRefresh(loadRecents, ['tracks', 'albums', 'artists', 'playlists']);
    useObservedRefresh(loadUnread, ['notifications']);
    const fetchHomeData = React.useCallback(() => Promise.all([loadAdded(), loadPopular(), loadExplore(), loadSmart()]), [loadAdded, loadPopular, loadExplore, loadSmart]);

    const [isRefreshing, setIsRefreshing] = React.useState(false);

    const handleRefresh = React.useCallback(async () => {
        setIsRefreshing(true);
        try {
            exploreIds.current = null;
            await LibraryRefreshService.refresh();
            await Promise.all([
                fetchHomeData(),
                useStatsStore.getState().fetchStats(),
                usePlayerStore.getState().refreshRecentsFromDatabase(),
            ]);
        } catch (e) {
            console.error('[HomeScreen] Error refreshing home data:', e);
        } finally {
            if (isMounted.current) setIsRefreshing(false);
        }
    }, [fetchHomeData]);

    const handleMediaPress = React.useCallback(async (item: MediaSelection) => {
        if (item.type === 'album') {
            navigation.navigate('AlbumDetail', { albumId: item.id }, { pop: true });
        } else if (item.type === 'artist') {
            navigation.navigate('ArtistDetail', { artistId: item.id }, { pop: true });
        } else if (item.type === 'folder') {
            const folderPath = await HistoryService.resolveRecentFolder(item.id, item.title).catch(error => {
                console.warn('Error al buscar la carpeta reciente:', error);
                return null;
            });
            if (folderPath) navigation.navigate('FolderDetail', { folderPath, folderName: item.title }, { pop: true });
            else openLibraryTab(navigation, 'folders');
        } else if (item.type === 'track') {
            try {
                const track = await database.get<Track>('tracks').find(item.id);
                await usePlayerStore.getState().playSingleTrack(track, 'home-recents');
            } catch (error) {
                console.error('Error al reproducir track reciente:', error);
            }
        }
    }, [navigation]);

    const handleMediaLongPress = React.useCallback(async (item: MediaSelection) => {
        try {
            if (item.type === 'album') {
                const album = await database.get<Album>('albums').find(item.id);
                openAlbumMenu(album);
            } else if (item.type === 'artist') {
                const artist = await database.get<Artist>('artists').find(item.id);
                openArtistMenu(artist);
            } else if (item.type === 'track') {
                const track = await database.get<Track>('tracks').find(item.id);
                openTrackMenu(track, {
                    album: (albumId: string) => navigation.navigate('AlbumDetail', { albumId }, { pop: true }),
                    artist: (artistId: string) => navigation.navigate('ArtistDetail', { artistId }, { pop: true })
                });
            }
        } catch (error) {
            console.error('Error al abrir menu contextual de reciente:', error);
        }
    }, [navigation]);

    const handlePlaylistPress = React.useCallback((id: string) => {
        if (id === 'favorites') {
            navigation.navigate('FavoritesDetail');
        } else if (id.startsWith('smart-list-')) {
            const smartListId = id.replace('smart-list-', '');
            navigation.navigate('SmartListDetail', { smartListId }, { pop: true });
        } else {
            navigation.navigate('PlaylistDetail', { playlistId: id }, { pop: true });
        }
    }, [navigation]);

    const handlePlaylistLongPress = React.useCallback((id: string) => {
        if (id.startsWith('smart-list-')) return;
        const playlist = recentPlaylists.find(p => p.id === id);
        if (playlist) {
            openPlaylistMenu(playlist as any);
        }
    }, [recentPlaylists]);

    const handleCardPress = React.useCallback((id: string, type: 'track' | 'album' | 'playlist' | 'artist') => {
        if (type === 'playlist') {
            handlePlaylistPress(id);
        } else {
            void handleMediaPress({ id, type });
        }
    }, [handlePlaylistPress, handleMediaPress]);

    const handleCardLongPress = React.useCallback((id: string, type: 'track' | 'album' | 'playlist' | 'artist') => {
        if (type === 'playlist') {
            handlePlaylistLongPress(id);
        } else {
            void handleMediaLongPress({ id, type });
        }
    }, [handlePlaylistLongPress, handleMediaLongPress]);

    const renderSectionContent = React.useCallback((section: HomeSection) => {
        switch (section) {
            case 'stats':
                return <StatsWidget />;

            case 'recent_media':
                return (
                    <View style={{ marginVertical: 12 }}>
                        <Text style={styles.sectionTitle}>
                            {t('home.recently_played') || "Escuchado recientemente"}
                        </Text>
                        {recentMedia.length > 0 ? (
                            <View testID="home-recent-media-grid" style={styles.gridContainer}>
                                {recentMedia.map((item) => (
                                    <RecentMediaCard
                                        key={`${item.id}-${item.type}`}
                                        item={item}
                                        isActuallyPlaying={isActuallyPlaying}
                                        activeTrack={activeTrack}
                                        onPress={handleMediaPress}
                                        onLongPress={handleMediaLongPress}
                                    />
                                ))}
                            </View>
                        ) : (
                            <View style={styles.emptyState}>
                                <Text style={styles.emptyText}>{t('home.empty_recents')}</Text>
                            </View>
                        )}
                    </View>
                );

            case 'smart_playlists':
                return (
                    <HorizontalCarousel itemGap={Platform.OS === 'web' ? 24 : 12}
                        cardSize={mediaCardSize}
                        title={t('home.smart_playlists_title') || "Listas inteligentes"}
                        data={smartLists}
                        emptyText={t('home.empty_smart_playlists')}
                        renderItem={({ item }) => (
                            <MediaCard size={mediaCardSize}
                                id={item.id}
                                type="playlist"
                                title={item.title}
                                subtitle={item.subtitle}
                                onPress={handleCardPress}
                                onLongPress={handleCardLongPress}
                            />
                        )}
                        keyExtractor={(item) => `home-smart-list-${item.id}`}
                    />
                );

            case 'recent_playlists':
                return (
                    <HorizontalCarousel itemGap={Platform.OS === 'web' ? 24 : 12}
                        cardSize={mediaCardSize}
                        title={t('home.my_playlists') || "Mis listas de reproducción"}
                        data={recentPlaylists}
                        emptyText={t('home.empty_playlists')}
                        renderItem={({ item }) => (
                            <MediaCard size={mediaCardSize}
                                id={item.id}
                                type="playlist"
                                title={item.id === 'favorites' ? t('home.your_favourites') : item.name}
                                subtitle={item.id === 'favorites' ? t('home.most_liked_songs') : (item.description || '')}
                                customCoverUrl={item.imageUrl}
                                onPress={handleCardPress}
                                onLongPress={handleCardLongPress}
                            />
                        )}
                        keyExtractor={(item) => `recent-playlist-${item.id}`}
                    />
                );

            case 'recently_added':
                return (
                    <HorizontalCarousel itemGap={Platform.OS === 'web' ? 24 : 12}
                        cardSize={mediaCardSize}
                        title={t('home.recently_added_albums') || "Álbumes añadidos recientemente"}
                        data={recentlyAdded}
                        emptyText={t('home.empty_added') || "No hay álbumes añadidos"}
                        renderItem={({ item }) => (
                            <MediaCard size={mediaCardSize}
                                id={item.id}
                                type="album"
                                title={item.title}
                                subtitle={item.subtitle}
                                imageUrl={item.imageUrl}
                                onPress={handleCardPress}
                                onLongPress={handleCardLongPress}
                            />
                        )}
                        keyExtractor={(item) => `added-album-${item.id}`}
                    />
                );

            case 'most_played':
                return (
                    <HorizontalCarousel itemGap={Platform.OS === 'web' ? 24 : 12}
                        cardSize={mediaCardSize}
                        title={t('home.most_played_songs') || "Tus más escuchadas"}
                        data={mostPlayed}
                        emptyText={t('home.empty_most_played') || "Escucha música para ver tus canciones más escuchadas"}
                        renderItem={({ item }) => (
                            <MediaCard size={mediaCardSize}
                                id={item.id}
                                type="track"
                                title={item.title}
                                subtitle={item.subtitle}
                                imageUrl={item.imageUrl}
                                onPress={handleCardPress}
                                onLongPress={handleCardLongPress}
                            />
                        )}
                        keyExtractor={(item) => `most-played-${item.id}`}
                    />
                );

            case 'top_rated_albums':
                return <TopRatedAlbumsSection cardSize={mediaCardSize} itemGap={Platform.OS === 'web' ? 24 : 12} />;

            case 'explore':
                return (
                    <HorizontalCarousel itemGap={Platform.OS === 'web' ? 24 : 12}
                        cardSize={mediaCardSize}
                        title={t('home.explore_albums') || "Explorar álbumes aleatorios"}
                        data={explore}
                        emptyText={t('home.empty_explore') || "No hay álbumes para explorar"}
                        renderItem={({ item }) => (
                            <MediaCard size={mediaCardSize}
                                id={item.id}
                                type="album"
                                title={item.title}
                                subtitle={item.subtitle}
                                imageUrl={item.imageUrl}
                                onPress={handleCardPress}
                                onLongPress={handleCardLongPress}
                            />
                        )}
                        keyExtractor={(item) => `explore-album-${item.id}`}
                    />
                );

            case 'shuffle_button':
                return <GlobalShuffleButton />;

            default:
                return null;
        }
    }, [
        t,
        styles.sectionTitle,
        styles.gridContainer,
        styles.emptyState,
        styles.emptyText,
        recentMedia,
        isActuallyPlaying,
        activeTrack,
        handleMediaPress,
        handleMediaLongPress,
        smartLists,
        recentPlaylists,
        recentlyAdded,
        mostPlayed,
        explore,
        handleCardPress,
        handleCardLongPress,
        mediaCardSize,
    ]);

    const visibleSections = React.useMemo(() => {
        return homeSectionsOrder.filter((section) => homeSectionsVisibility[section]);
    }, [homeSectionsOrder, homeSectionsVisibility]);

    return (
        <View style={styles.container}>
            <ThemeHeaderAccent />
            {/* CAPA DEL HUMO */}
            <LinearGradient
                colors={gradients.header}
                locations={[0, 0.45, 0.8, 1]}
                style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    height: headerHeight + 30,
                    zIndex: 1,
                }}
                pointerEvents="none"
            />

            {/* CAPA DE ILUMINACIÓN MORADA */}
            <LinearGradient
                colors={headerGlow}
                style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 200, zIndex: 2 }}
                pointerEvents="none"
            />

            {/* CAPA DE LA INTERFAZ (HEADER) */}
            <View
                onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}
                style={{
                    paddingTop: insets.top + 16,
                    paddingBottom: 12,
                    paddingHorizontal: 20,
                    zIndex: 10,
                }}
            >
                <View style={styles.headerRow}>
                    <HeaderHistoryControls />
                    {isProfileRight ? (
                        <>
                            <View style={styles.headerActionsCluster}>
                                <TouchableOpacity
                                    style={styles.settingsButton}
                                    onPress={openHomeSections}
                                    activeOpacity={0.7}
                                    accessibilityLabel={t('settings.home_sections') || 'Personalizar'}
                                >
                                    <Ionicons name="color-palette-outline" size={20} color={colors.text} />
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={styles.settingsButton}
                                    onPress={() => navigation.navigate('Notifications')}
                                    activeOpacity={0.7}
                                    accessibilityLabel={t('home.notifications') || 'Notificaciones'}
                                >
                                    <Ionicons name={unreadNotificationsCount > 0 ? "notifications" : "notifications-outline"} size={20} color={colors.text} />
                                    {unreadNotificationsCount > 0 && (
                                        <View style={styles.notificationBadgeDot} />
                                    )}
                                </TouchableOpacity>
                            </View>

                            <View style={styles.profileCluster}>
                                {showTierBadge && <UserTierBadge
                                    userTier={userTier}
                                    onPress={() => navigation.navigate('Support')}
                                    styles={styles}
                                />}

                                <TouchableOpacity
                                    style={styles.profileBadge}
                                    onPress={() => navigation.navigate('UserProfile')}
                                    activeOpacity={0.7}
                                >
                                    {userAvatarUri ? (
                                        <Image
                                            source={{ uri: getCacheBustedAvatarUri(userAvatarUri) }}
                                            style={styles.profileAvatar}
                                            contentFit="cover"
                                            cachePolicy="memory-disk"
                                        />
                                    ) : (
                                        <View style={styles.profileAvatarPlaceholder}>
                                            <Ionicons name="person" size={18} color={colors.onAccent} />
                                        </View>
                                    )}
                                    <Text
                                        style={styles.profileAliasText}
                                        numberOfLines={1}
                                        ellipsizeMode="tail"
                                    >
                                        {userAlias || t('profile.default_user', 'Usuario')}
                                    </Text>
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={styles.settingsButton}
                                    onPress={() => navigation.navigate('Settings')}
                                    activeOpacity={0.7}
                                    accessibilityLabel={t('settings.title') || 'Configuración'}
                                >
                                    <Ionicons name="settings-outline" size={20} color={colors.text} />
                                </TouchableOpacity>
                            </View>
                        </>
                    ) : (
                        <>
                            <View style={styles.profileCluster}>
                                <TouchableOpacity
                                    style={styles.settingsButton}
                                    onPress={() => navigation.navigate('Settings')}
                                    activeOpacity={0.7}
                                    accessibilityLabel={t('settings.title') || 'Configuración'}
                                >
                                    <Ionicons name="settings-outline" size={20} color={colors.text} />
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={styles.profileBadge}
                                    onPress={() => navigation.navigate('UserProfile')}
                                    activeOpacity={0.7}
                                >
                                    {userAvatarUri ? (
                                        <Image
                                            source={{ uri: getCacheBustedAvatarUri(userAvatarUri) }}
                                            style={styles.profileAvatar}
                                            contentFit="cover"
                                            cachePolicy="memory-disk"
                                        />
                                    ) : (
                                        <View style={styles.profileAvatarPlaceholder}>
                                            <Ionicons name="person" size={18} color={colors.onAccent} />
                                        </View>
                                    )}
                                    <Text
                                        style={styles.profileAliasText}
                                        numberOfLines={1}
                                        ellipsizeMode="tail"
                                    >
                                        {userAlias || t('profile.default_user', 'Usuario')}
                                    </Text>
                                </TouchableOpacity>

                                {showTierBadge && <UserTierBadge
                                    userTier={userTier}
                                    onPress={() => navigation.navigate('Support')}
                                    styles={styles}
                                />}
                            </View>

                            <View style={styles.headerActionsCluster}>
                                <TouchableOpacity
                                    style={styles.settingsButton}
                                    onPress={() => navigation.navigate('Notifications')}
                                    activeOpacity={0.7}
                                    accessibilityLabel={t('home.notifications') || 'Notificaciones'}
                                >
                                    <Ionicons name={unreadNotificationsCount > 0 ? "notifications" : "notifications-outline"} size={20} color={colors.text} />
                                    {unreadNotificationsCount > 0 && (
                                        <View style={styles.notificationBadgeDot} />
                                    )}
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={styles.settingsButton}
                                    onPress={openHomeSections}
                                    activeOpacity={0.7}
                                    accessibilityLabel={t('settings.home_sections') || 'Personalizar'}
                                >
                                    <Ionicons name="color-palette-outline" size={20} color={colors.text} />
                                </TouchableOpacity>
                            </View>
                        </>
                    )}
                </View>
            </View>

            {/* Mount the visible sections first; refresh after the first paint. */}
            <FlatList
                data={visibleSections}
                keyExtractor={section => `home-section-${section}`}
                initialNumToRender={2}
                maxToRenderPerBatch={2}
                updateCellsBatchingPeriod={32}
                windowSize={5}
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingTop: 16, paddingBottom: 200 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                refreshControl={
                    <RefreshControl
                        refreshing={isRefreshing}
                        onRefresh={handleRefresh}
                        tintColor={colors.accentLight || colors.accent}
                        colors={[colors.accent]}
                    />
                }
                ListHeaderComponent={
                    <View>
                        {showHomeGreeting && (
                            <View style={styles.greetingContainer}>
                                <Text style={[styles.welcomeText, headerTitleStyle]}>{t(getGreetingKey())}</Text>
                            </View>
                        )}
                    </View>
                }
                renderItem={({ item: section, index }) => {
                    const content = renderSectionContent(section);
                    if (!content) return null;
                    return (
                        <Animated.View entering={cascade.section(index)}>
                            {content}
                        </Animated.View>
                    );
                }}
            />
        </View>
    );
}

const DEFAULT_SPACING = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 };
const DEFAULT_RADII = { sm: 4, md: 8, lg: 12, full: 9999 };
const DEFAULT_FONT_WEIGHTS = { regular: '400', semiBold: '600', bold: '700' };

const getStyles = (colors: any, fonts: any, layout: any, spacing: any = DEFAULT_SPACING, radii: any = DEFAULT_RADII, fontWeights: any = DEFAULT_FONT_WEIGHTS, screenWidth = width) => {
    const horizPadding = spacing.lg || 20;
    const gapSize = spacing.sm || 8;
    const computedItemWidth = (screenWidth - (horizPadding * 2) - gapSize) / 2;

    return StyleSheet.create({
        container: {
            flex: 1,
            backgroundColor: colors.background,
        },
        headerRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
        },
        profileCluster: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            flexShrink: 1,
        },
        headerActionsCluster: {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            flexShrink: 0,
        },
        settingsButton: {
            width: 38,
            height: 38,
            borderRadius: 19,
            backgroundColor: 'rgba(255, 255, 255, 0.08)',
            borderWidth: 1,
            borderColor: 'rgba(255, 255, 255, 0.14)',
            justifyContent: 'center',
            alignItems: 'center',
            flexShrink: 0,
        },
        notificationBadgeDot: {
            position: 'absolute',
            top: 5,
            right: 5,
            width: 9,
            height: 9,
            borderRadius: 4.5,
            backgroundColor: colors.heartIcon || '#EF4444',
            borderWidth: 1.5,
            borderColor: colors.background || '#121212',
        },
        profileBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: 'rgba(255, 255, 255, 0.08)',
            paddingVertical: 5,
            paddingHorizontal: 7,
            paddingRight: 14,
            borderRadius: 28,
            borderWidth: 1,
            borderColor: 'rgba(255, 255, 255, 0.14)',
            gap: 8,
            flexShrink: 1,
        },
        profileAvatar: {
            width: 34,
            height: 34,
            borderRadius: 17,
            backgroundColor: colors.cardBackground,
        },
        profileAvatarPlaceholder: {
            width: 34,
            height: 34,
            borderRadius: 17,
            backgroundColor: colors.accent || '#8B5CF6',
            justifyContent: 'center',
            alignItems: 'center',
        },
        profileAliasText: {
            color: colors.text,
            fontSize: 14,
            fontFamily: fonts.regular,
            fontWeight: fontWeights.bold,
            flexShrink: 1,
        },
        userTierBadge: {
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: 'rgba(255, 255, 255, 0.08)',
            paddingHorizontal: 7,
            paddingVertical: 3,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: 'rgba(255, 255, 255, 0.16)',
            gap: 4,
            flexShrink: 0,
        },
        userTierBadgeSupporter: {
            backgroundColor: 'rgba(20, 184, 166, 0.18)',
            borderColor: '#14B8A6',
        },
        userTierBadgeVip: {
            backgroundColor: 'rgba(245, 158, 11, 0.2)',
            borderColor: '#F59E0B',
        },
        userTierBadgeText: {
            color: colors.textSecondary,
            fontSize: 9,
            fontWeight: '900',
            letterSpacing: 0.8,
        },
        userTierBadgeTextSupporter: {
            color: '#2DD4BF',
        },
        userTierBadgeTextVip: {
            color: '#FBBF24',
        },
        greetingContainer: {
            paddingHorizontal: horizPadding,
            marginBottom: 12,
            marginTop: 4,
        },
        welcomeText: {
            color: colors.text,
            fontSize: 26,
            fontFamily: fonts.regular,
            fontWeight: '800',
            letterSpacing: -0.5,
        },
        sectionTitle: {
            color: colors.text,
            fontSize: 20,
            fontFamily: fonts.regular,
            fontWeight: fontWeights.bold,
            paddingHorizontal: horizPadding,
            marginTop: 0,
            marginBottom: 12,
        },
        gridContainer: {
            flexDirection: 'row',
            flexWrap: 'wrap',
            paddingHorizontal: horizPadding,
            gap: gapSize,
            justifyContent: 'space-between'
        },
        gridCard: {
            width: computedItemWidth,
            height: 56,
            backgroundColor: colors.cardBackground,
            borderRadius: radii.md || 8,
            flexDirection: 'row',
            alignItems: 'center',
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: 'transparent',
        },
        gridCardActive: {
            backgroundColor: colors.accentAlpha18,
            borderWidth: 1,
            borderColor: colors.accentLightAlpha35,
        },
        gridImage: {
            width: 56,
            height: 56,
            backgroundColor: colors.cardBackground
        },
        placeholderGrid: {
            justifyContent: 'center',
            alignItems: 'center',
        },
        gridInfo: {
            flex: 1,
            paddingHorizontal: 10,
            justifyContent: 'center',
        },
        gridTitle: {
            color: colors.text,
            fontSize: 12,
            fontFamily: fonts.regular,
            fontWeight: fontWeights.bold,
            lineHeight: 16,
        },
        gridTitleActive: {
            color: colors.accentLight,
        },
        emptyState: {
            paddingHorizontal: horizPadding,
            paddingVertical: spacing.sm || 10,
        },
        emptyText: {
            color: colors.textSecondary,
            fontSize: 14,
            fontFamily: fonts.regular,
            fontWeight: fontWeights.bold,
        },
        loadingContainer: {
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 280,
        },
    });
};
