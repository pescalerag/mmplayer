import { openAlbumMenu, openArtistMenu, openFolderMenu, openLibraryTabsOrder, openPlaylistMenu, openPlaylistSelectorCreate, openSortModal } from '@/store/useUIStore';
import type { Subscription } from 'rxjs';
import { HeaderHistoryControls } from '../../components/layouts/HeaderHistoryControls';
import { InvisibleScreenContent } from '../../components/layouts/InvisibleScreenContent';
import { ThemeHeaderAccent } from '../../components/layouts/ThemeHeaderAccent';
import { useArtistRanking } from '../../hooks/useArtistRanking';
import { useLibraryGridLayout, useScreenWidth } from '../../hooks/useScreenWidth';
import { libraryAlbums, libraryTracks } from '../../services/LibraryDataSources';
import { LIBRARY_TABS } from '../../../packages/core/src/appTabs';
import CloudLibrarySection from '../cloud/CloudScreen';
import { sortRatedArtists } from '../../utils/artistRanking';
import { observeScreenData } from '../../utils/observeScreenData';
import { scheduleScreenRefresh } from '../../utils/scheduleScreenRefresh';
import { RatingSummary } from '../../utils/trackRatings';

import LibraryCard from '@/components/cards/LibraryCard';
import { AlbumRatingCaption } from '@/components/library/AlbumRatingCaption';
import { RankingLoadState } from '@/components/library/RankingLoadState';
import ContextualSpotlightTutorial from '@/components/modals/ContextualSpotlightTutorial';
import { TutorialHelpButton } from '@/components/common/TutorialHelpButton';
import PlaylistCover from '@/components/player/PlaylistCover';
import TrackRow from '@/components/player/TrackRow';
import { useAlbumRanking } from '@/hooks/useAlbumRanking';
import { useCascadeEntry } from '@/hooks/useCascadeEntry';
import { LibraryFilterSectionContext, useLibraryFilters } from '@/hooks/useLibraryFilters';
import { AlbumFilters, AlbumTrackStats, hasAlbumFilters, matchesAlbumFilters, needsAlbumTrackStats, sortLibraryAlbums, summarizeAlbumTracks } from '@/utils/albumFilters';
import { RankedAlbum, sortAlbumRatings } from '@/utils/albumRanking';
import { filteredTrackContext, hasSectionFilters, matchesArtistFilters, matchesFolderFilters, matchesPlaylistFilters, matchesTrackFilters } from '@/utils/libraryFilters';
import { Ionicons } from '@expo/vector-icons';
import { Q } from '@nozbe/watermelondb';
import { trackFolderPath } from '@/utils/libraryFolder';
import withObservables from '@nozbe/with-observables';
import { RouteProp, useFocusEffect, useIsFocused, useNavigation, useRoute, useScrollToTop } from '@react-navigation/native';
import { FlashList } from '@shopify/flash-list';
import { LinearGradient } from 'expo-linear-gradient';
import React, { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dimensions, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ContextMenuTouchableOpacity as TouchableOpacity } from '@/components/common/ContextMenuTouchables';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TabView } from 'react-native-tab-view';
import TrackPlayer, { State } from 'react-native-track-player';
import { combineLatest, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import { database } from '../../database';
import Album from '../../database/models/Album';
import Artist from '../../database/models/Artist';
import PlaybackHistory from '../../database/models/PlaybackHistory';
import Playlist from '../../database/models/Playlist';
import Track from '../../database/models/Track';
import { usePlaybackState } from '../../hooks/usePlaybackState';
import { LibraryNavigationProp, LibraryStackParamList } from '../../navigation/types';
import { getRequestedLibraryTab } from '../../navigation/tabNavigation';
import { LibraryRefreshService } from '../../services/LibraryRefreshService';
import { SmartList, SmartListService } from '../../services/SmartListService';



import { SortOption, useLibraryStore } from '../../store/useLibraryStore';
import { usePlayerStore } from '../../store/usePlayerStore';


import { useSettingsStore } from '../../store/useSettingsStore';

import { useAppTheme } from '../../hooks/useAppTheme';
import { Layout } from '../../theme/theme';

import { safeDecodeURIComponent } from '../../utils/safeDecode';


// ----- CONSTANTES COMPARTIDAS -----
const nameCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const { width } = Dimensions.get('window');
type GridAlignment = 'flex-start' | 'center' | 'flex-end';
const cardWidth = (width - 70) / 3;
const getGridAlignment = (colIndex: number, numColumns: number): GridAlignment => {
    if (Platform.OS === 'web' || numColumns !== 3) return 'center';
    const rem = colIndex % 3;
    if (rem === 0) return 'flex-start';
    if (rem === 1) return 'center';
    return 'flex-end';
};

// ----- SUB-COMPONENTES DE ESTADO VACÍO -----
const LibraryEmptyState = ({ icon, title, description }: { icon: string; title: string; description: string }) => (
    <View style={styles.emptyContainer}>
        <Ionicons name={icon as any} size={48} color="#444" style={styles.emptyIcon} />
        <Text style={styles.emptyTitle}>{title}</Text>
        <Text style={styles.emptySubtitle}>{description}</Text>
    </View>
);

// ----- TRACK ITEMS -----
const LibraryFilterPending = ({ status, topOffset }: { status: ReturnType<typeof useLibraryFilters>; topOffset: number }) => {
    const { colors } = useAppTheme();
    const { t } = useTranslation();
    return <View style={{ paddingTop: topOffset, paddingHorizontal: 20 }}>
        {status.error && <TouchableOpacity onPress={status.retry}><Text style={{ color: colors.text }}>{t('library_filters.load_error')}</Text></TouchableOpacity>}
    </View>;
};

const TrackCard = ({ track, album, artists }: { track: Track, album: Album | null, artists: any }) => {
    const { t } = useTranslation();
    const artistNames = (artists as Artist[]).length > 0
        ? (artists as Artist[]).map(a => a.name).join(', ')
        : t('actions.unknown');

    // Movemos la lógica aquí para evitar pasar funciones anidadas desde la FlatList
    const handlePress = () => {
        void usePlayerStore.getState().playSingleTrack(track, 'library-songs');
    };

    return (
        <TrackRow
            track={track}
            contextId="library-songs"
            coverUrl={album?.coverUrl}
            artistName={artistNames}
            onPress={handlePress}
        />
    );
};

// 1. CORRECCIÓN: Quitamos 'onPress' del array de dependencias. 
// Ahora solo escucha los cambios del modelo 'track'.
const EnhancedTrackCard = withObservables(['track'], ({ track }: { track: Track }) => ({
    track: track.observe(),
    album: track.album.observe().pipe(catchError(() => of(null))),
    artists: track.queryCollaborators.observeWithColumns(['name']),
}))(TrackCard);

const TrackList = ({ tracks, bottomOffset, topOffset, scrollRef, sortOption }: { tracks: Track[], bottomOffset: number, topOffset: number, scrollRef: any, sortOption?: SortOption }) => {
    const filtering = useLibraryFilters('tracks');
    const { t } = useTranslation();
    const { colors } = useAppTheme();
    const playbackState = usePlaybackState();
    const isPlaying = playbackState.state === State.Playing || playbackState.state === State.Buffering;
    const playbackContext = usePlayerStore(state => state.playbackContext);

    const contextId = filteredTrackContext(filtering.filters);
    const isCurrentContext = playbackContext === contextId;
    const isCurrentContextPlaying = isCurrentContext && isPlaying;

    const sortedTracks = React.useMemo(() => {
        if (sortOption === 'duration_asc' || sortOption === 'duration_desc') {
            return tracks.filter(track => matchesTrackFilters(track, filtering.filters, filtering.index));
        }
        const isDesc = sortOption === 'name_desc';
        return tracks.filter(track => matchesTrackFilters(track, filtering.filters, filtering.index)).sort((a, b) => {
            const titleA = a.title || '';
            const titleB = b.title || '';
            const cmp = nameCollator.compare(titleA, titleB);
            return isDesc ? -cmp : cmp;
        });
    }, [tracks, sortOption, filtering.filters, filtering.index]);

    const handlePlayPress = async () => {
        if (sortedTracks.length === 0) return;
        if (isCurrentContext) {
            if (isPlaying) {
                await TrackPlayer.pause();
            } else {
                await TrackPlayer.play();
            }
        } else {
            void usePlayerStore.getState().loadQueue(sortedTracks, 0, contextId);
        }
    };

    const handleShufflePress = () => {
        if (sortedTracks.length === 0) return;
        void usePlayerStore.getState().startShuffled(sortedTracks, contextId);
    };

    const renderHeader = () => {
        if (sortedTracks.length === 0) return null;
        return (
            <View style={styles.listHeaderButtons}>
                <TouchableOpacity style={[styles.shuffleBtn, { flex: 1 }]} onPress={handleShufflePress}>
                    <Ionicons name="shuffle" size={20} color="#FFFFFF" />
                    <Text style={styles.shuffleBtnText}>{t('actions.shuffle')}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={[styles.playBtn, { flex: 1, backgroundColor: colors.accent }]} onPress={handlePlayPress}>
                    <Ionicons name={isCurrentContextPlaying ? "pause" : "play"} size={22} color={colors.onAccent} style={isCurrentContextPlaying ? {} : { marginLeft: 4 }} />
                    <Text style={[styles.playBtnText, { color: colors.onAccent }]}>{isCurrentContextPlaying ? t('actions.pause') : t('actions.play')}</Text>
                </TouchableOpacity>
            </View>
        );
    };

    const cascade = useCascadeEntry();

    const renderItem = React.useCallback((info: { item: Track; index: number; target?: string }) => {
        const { item, index, target } = info;
        return (
            <Animated.View
                entering={target === 'Cell' ? cascade.item(index) : undefined}
                style={{ minHeight: 64, width: '100%' }}
            >
                <EnhancedTrackCard track={item} />
            </Animated.View>
        );
    }, [cascade]);

    if (!filtering.ready || filtering.error) return <LibraryFilterPending status={filtering} topOffset={topOffset} />;
    return (
        <FlashList
            ref={scrollRef}
            data={sortedTracks}
            keyExtractor={t => t.id}
            renderItem={renderItem}
            contentContainerStyle={[styles.trackListContainer, { paddingBottom: bottomOffset, paddingTop: topOffset }]}
            ListHeaderComponent={renderHeader()}
            ListEmptyComponent={
                <LibraryEmptyState
                    icon="musical-notes-outline"
                    title={t(filtering.active ? 'library_filters.empty' : 'library.empty_songs')}
                    description={t(filtering.active ? 'album_filters.empty_hint' : 'library.empty_songs_desc')}
                />
            }
        />
    );
};

const EnhancedTrackList = withObservables(['sortOption'], ({ sortOption }: { sortOption: SortOption }) => {
    let orderCol = 'title';
    let orderDir = Q.asc;
    if (sortOption === 'name_desc') orderDir = Q.desc;
    else if (sortOption === 'duration_asc') { orderCol = 'duration'; orderDir = Q.asc; }
    else if (sortOption === 'duration_desc') { orderCol = 'duration'; orderDir = Q.desc; }

    return {
        data: observeScreenData(() => database.collections
            .get<Track>('tracks')
            .query(Q.sortBy(orderCol, orderDir))
            .observeWithColumns(['title', 'duration', 'rating', 'genre', 'file_url', 'is_favorite', 'lyrics_lrc'])),
    };
})(function LoadedTracks({ data, ...props }: Omit<React.ComponentProps<typeof TrackList>, 'tracks'> & { data?: Track[] }) {
    return <InvisibleScreenContent ready={!!data}>{data && <TrackList {...props} tracks={data} />}</InvisibleScreenContent>;
});

// ----- ALBUM ITEMS -----
const AlbumCard = ({ album, artist, onPress, rating }: Readonly<{ album: Album; artist: Artist | null; onPress?: () => void; rating?: RankedAlbum }>) => {
    const { t } = useTranslation();
    const navigation = useNavigation<LibraryNavigationProp>();

    const handlePress = React.useCallback(() => {
        if (onPress) onPress();
        else navigation.navigate('AlbumDetail', { albumId: album.id }, { pop: true });
    }, [navigation, album.id, onPress]);

    return (
        <LibraryCard
            title={album.title}
            subtitle={artist?.name || t('actions.unknown')}
            imageUrl={album.coverUrl}
            placeholderIcon="albums"
            isPinned={album.isPinned}
            onPress={handlePress}
            onLongPress={() => openAlbumMenu(album)}
            footer={<AlbumRatingCaption rating={rating} />}
        />
    );
};

const EnhancedAlbumCard = withObservables(['album'], ({ album }: { album: Album }) => ({
    album: album.observe(),
    artist: album.artist.observe().pipe(catchError(() => of(null))),
}))(AlbumCard);

const AlbumList = ({ albums, albumTrackStats, albumFilters, bottomOffset, topOffset, scrollRef, sortOption }: { albums: Album[], albumTrackStats: Map<string, AlbumTrackStats>, albumFilters: AlbumFilters, bottomOffset: number, topOffset: number, scrollRef: any, sortOption?: SortOption }) => {
    const { cardWidth, numColumns } = useLibraryGridLayout();
    const { t } = useTranslation();
    const cascade = useCascadeEntry();

    const ratingOrder = sortOption === 'rating_desc' || sortOption === 'rating_asc';
    const needsRanking = ratingOrder || albumFilters.hideFullyRated;
    const ranking = useAlbumRanking(needsRanking);
    const ranked = React.useMemo(() => {
        if (sortOption !== 'rating_desc' && sortOption !== 'rating_asc') return [];
        return sortAlbumRatings(ranking.data, sortOption, true);
    }, [ranking.data, sortOption]);
    const ratingById = React.useMemo(() => new Map(ranking.data.map(item => [item.album.id, item])), [ranking.data]);
    const sortedAlbums = React.useMemo(() => {
        const ordered = ratingOrder ? ranked.map(item => item.album) : sortLibraryAlbums(albums, sortOption ?? 'name_asc');
        return ordered.filter(album => matchesAlbumFilters(album, albumTrackStats, albumFilters, ratingById.get(album.id)));
    }, [albums, sortOption, ratingOrder, ranked, albumTrackStats, albumFilters, ratingById]);

    if (needsRanking && (ranking.loading || ranking.error)) {
        return <RankingLoadState error={ranking.error} onRetry={ranking.retry} topOffset={topOffset} />;
    }
    return (
        <FlashList
            key={`album-list-${numColumns}`}
            ref={scrollRef}
            data={sortedAlbums}
            extraData={ratingOrder ? ranking.data : numColumns}
            keyExtractor={a => a.id}
            renderItem={({ item, index, target }) => {
                const alignItems = getGridAlignment(index, numColumns);
                return (
                    <Animated.View
                        entering={target === 'Cell' ? cascade.row(index, numColumns) : undefined}
                        style={{ minHeight: cardWidth + 45, width: '100%', alignItems }}
                    >
                        <EnhancedAlbumCard album={item} rating={ratingOrder ? ratingById.get(item.id) : undefined} />
                    </Animated.View>
                );
            }}
            numColumns={numColumns}
            contentContainerStyle={[styles.listContainer, { paddingBottom: bottomOffset, paddingTop: topOffset }]}
            ListEmptyComponent={
                <LibraryEmptyState
                    icon="albums-outline"
                    title={t(hasAlbumFilters(albumFilters) ? 'album_filters.empty' : 'library.empty_albums')}
                    description={t(hasAlbumFilters(albumFilters) ? 'album_filters.empty_hint' : 'library.empty_albums_desc')}
                />
            }
        />
    );
};

const EnhancedAlbumList = withObservables(['albumFilters'], ({ albumFilters }: { albumFilters: AlbumFilters }) => {
    return {
        data: observeScreenData(() => combineLatest({
            albums: libraryAlbums,
            albumTrackStats: needsAlbumTrackStats(albumFilters)
                ? libraryTracks.pipe(map(summarizeAlbumTracks))
                : of(new Map<string, AlbumTrackStats>()),
        })),
    };
})(function LoadedAlbums({ data, ...props }: Omit<React.ComponentProps<typeof AlbumList>, 'albums' | 'albumTrackStats'> & { data?: { albums: Album[]; albumTrackStats: Map<string, AlbumTrackStats> } }) {
    return <InvisibleScreenContent ready={!!data}>{data && <AlbumList {...props} {...data} />}</InvisibleScreenContent>;
});


// ----- ARTIST ITEMS -----
const ArtistCard = ({ artist, onPress, rating }: Readonly<{ artist: Artist; onPress?: () => void; rating?: RatingSummary }>) => {
    const navigation = useNavigation<LibraryNavigationProp>();

    const handlePress = React.useCallback(() => {
        if (onPress) onPress();
        else navigation.navigate('ArtistDetail', { artistId: artist.id }, { pop: true });
    }, [navigation, artist.id, onPress]);

    return (
        <LibraryCard
            title={artist.name}
            imageUrl={artist.imageUrl}
            placeholderIcon="person"
            isPinned={artist.isPinned}
            footer={<AlbumRatingCaption rating={rating} />}
            onPress={handlePress}
            onLongPress={() => {
                openArtistMenu(artist);
            }}
        />
    );
};

const EnhancedArtistCard = withObservables(['artist'], ({ artist }: { artist: Artist }) => ({
    artist: artist.observe(),
}))(ArtistCard);

const ArtistList = ({ artists, bottomOffset, topOffset, scrollRef, sortOption, selectorRef }: { artists: Artist[], bottomOffset: number, topOffset: number, scrollRef: any, sortOption?: SortOption, selectorRef?: any }) => {
    const { cardWidth, numColumns } = useLibraryGridLayout();
    const filtering = useLibraryFilters('artists');
    const section = React.useContext(LibraryFilterSectionContext);
    const ratingOrder = sortOption === 'rating_desc' || sortOption === 'rating_asc';
    const ranking = useArtistRanking(ratingOrder && (section === null || section === 'artists'));
    const { t } = useTranslation();
    const { colors } = useAppTheme();
    const artistFilter = useLibraryStore(state => state.artistFilter);
    const setArtistFilter = useLibraryStore(state => state.setArtistFilter);
    const cascade = useCascadeEntry();

    const sortedArtists = React.useMemo(() => {
        const isDesc = sortOption === 'name_desc';
        const filtered = artists.filter(artist => matchesArtistFilters(artist, filtering.filters, filtering.index));
        if (sortOption === 'rating_desc' || sortOption === 'rating_asc') return sortRatedArtists(filtered, ranking.data, sortOption);
        return filtered.sort((a, b) => {
            if (a.isPinned !== b.isPinned) {
                return a.isPinned ? -1 : 1;
            }
            const nameA = a.name || '';
            const nameB = b.name || '';
            const cmp = nameCollator.compare(nameA, nameB);
            return isDesc ? -cmp : cmp;
        });
    }, [artists, sortOption, filtering.filters, filtering.index, ranking.data]);

    if (ratingOrder && (ranking.loading || ranking.error)) return <RankingLoadState error={ranking.error} onRetry={ranking.retry} topOffset={topOffset} />;
    if (!filtering.ready || filtering.error) return <LibraryFilterPending status={filtering} topOffset={topOffset} />;
    return (
        <FlashList
            key={`artist-list-${artistFilter}-${numColumns}`}
            ref={scrollRef}
            data={sortedArtists}
            extraData={ratingOrder ? ranking.data : `${artistFilter}-${numColumns}`}
            keyExtractor={a => a.id}
            renderItem={({ item, index, target }) => {
                const alignItems = getGridAlignment(index, numColumns);
                return (
                    <Animated.View
                        entering={target === 'Cell' ? cascade.row(index, numColumns) : undefined}
                        style={{ minHeight: cardWidth + 45, width: '100%', alignItems }}
                    >
                        <EnhancedArtistCard
                            artist={item}
                            rating={ratingOrder ? ranking.data.get(item.id) ?? { average: null, ratedCount: 0, totalCount: 0 } : undefined}
                        />
                    </Animated.View>
                );
            }}
            numColumns={numColumns}
            contentContainerStyle={[styles.listContainer, { paddingBottom: bottomOffset, paddingTop: topOffset }]}
            ListHeaderComponent={
                <View ref={selectorRef} collapsable={false} style={styles.artistSelectorContainer}>
                    <TouchableOpacity
                        style={[
                            styles.artistSelectorBtn,
                            artistFilter === 'album' && [styles.artistSelectorBtnActive, { backgroundColor: colors.accent }],
                            { flex: 1 }
                        ]}
                        onPress={() => setArtistFilter('album')}
                        activeOpacity={0.8}
                    >
                        <Text style={[
                            styles.artistSelectorText,
                            artistFilter === 'album' && [styles.artistSelectorTextActive, { color: colors.onAccent }]
                        ]}>
                            {t('library.album_artists')}
                        </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[
                            styles.artistSelectorBtn,
                            artistFilter === 'all' && [styles.artistSelectorBtnActive, { backgroundColor: colors.accent }],
                            { flex: 1 }
                        ]}
                        onPress={() => setArtistFilter('all')}
                        activeOpacity={0.8}
                    >
                        <Text style={[
                            styles.artistSelectorText,
                            artistFilter === 'all' && [styles.artistSelectorTextActive, { color: colors.onAccent }]
                        ]}>
                            {t('library.all_artists')}
                        </Text>
                    </TouchableOpacity>
                </View>
            }
            ListEmptyComponent={
                <LibraryEmptyState
                    icon="people-outline"
                    title={t(filtering.active ? 'library_filters.empty' : 'library.empty_artists')}
                    description={t(filtering.active ? 'album_filters.empty_hint' : 'library.empty_artists_desc')}
                />
            }
        />
    );
};

const EnhancedArtistList = withObservables(['sortOption', 'artistFilter'], ({ sortOption, artistFilter }: { sortOption: SortOption, artistFilter: 'album' | 'all' }) => {
    let orderCol = 'name';
    let orderDir = Q.asc;
    if (sortOption === 'name_desc') orderDir = Q.desc;

    const conditions: any[] = [];
    if (artistFilter === 'album') {
        conditions.push(
            Q.experimentalJoinTables(['albums']),
            Q.on('albums', 'id', Q.notEq(null as any))
        );
    }
    conditions.push(
        Q.sortBy('is_pinned', Q.desc),
        Q.sortBy(orderCol, orderDir)
    );

    return {
        data: observeScreenData(() => database.collections.get<Artist>('artists').query(
            ...conditions
        ).observeWithColumns(['name', 'image_url', 'is_pinned'])),
    };
})(function LoadedArtists({ data, ...props }: Omit<React.ComponentProps<typeof ArtistList>, 'artists'> & { data?: Artist[] }) {
    return <InvisibleScreenContent ready={!!data}>{data && <ArtistList {...props} artists={data} />}</InvisibleScreenContent>;
});


// ----- PLAYLIST ITEMS -----
interface PlaylistCardProps {
    playlistId: string;
    isFavorites?: boolean;
    title: string;
    subtitle?: string;
    customCoverUrl?: string | null;
    isPinned?: boolean;
    onPress?: () => void;
    onLongPress?: () => void;
}

const PlaylistCard = memo(function PlaylistCard({
    playlistId,
    isFavorites = false,
    title,
    subtitle,
    customCoverUrl,
    isPinned,
    onPress,
    onLongPress
}: PlaylistCardProps) {
    const { colors } = useAppTheme();
    const { cardWidth } = useLibraryGridLayout();
    return (
        <TouchableOpacity style={[styles.playlistCard, { width: cardWidth }]} onPress={onPress} onLongPress={onLongPress} activeOpacity={0.7}>
            <View style={[styles.playlistImageContainer, { width: cardWidth, height: cardWidth }]}>
                <PlaylistCover
                    playlistId={playlistId}
                    isFavorites={isFavorites}
                    customCoverUrl={customCoverUrl}
                    size={cardWidth}
                />
            </View>
            <View style={styles.titleContainer}>
                {isPinned && (
                    <Ionicons name="pin" size={13} color={colors.accent} style={styles.pinIconInline} />
                )}
                <Text style={styles.playlistTitle} numberOfLines={1}>{title}</Text>
            </View>
            {subtitle && (
                <Text style={styles.playlistSubtitle} numberOfLines={1}>{subtitle}</Text>
            )}
        </TouchableOpacity>
    );
});

const EnhancedPlaylistCard = withObservables(['playlist'], ({ playlist }: { playlist: Playlist }) => ({
    playlist: playlist && typeof playlist.observe === 'function' ? playlist.observe().pipe(catchError(() => of(playlist))) : of(playlist),
}))(({ playlist, onPress }: { playlist: Playlist, onPress?: () => void }) => {
    const { t } = useTranslation();
    const navigation = useNavigation<LibraryNavigationProp>();

    if (!playlist || typeof playlist.observe !== 'function') {
        return null;
    }

    const handlePress = React.useCallback(() => {
        if (onPress) onPress();
        else navigation.navigate('PlaylistDetail', { playlistId: playlist.id }, { pop: true });
    }, [navigation, playlist.id, onPress]);

    return (
        <PlaylistCard
            playlistId={playlist.id}
            title={playlist.name}
            subtitle={playlist.description || t('library.playlist_singular')}
            customCoverUrl={playlist.coverCustomUrl || playlist.coverUrl}
            isPinned={playlist.isPinned}
            onPress={handlePress}
            onLongPress={() => {
                openPlaylistMenu(playlist);
            }}
        />
    );
});

// ─── REACTIVE SMART LIST CARD COMPONENTS ───
const getRatingQuery = (id: string) => {
    const coll = database.collections.get<Track>('tracks');
    if (id === 'rating_1_2') {
        return coll.query(Q.where('rating', Q.oneOf([1.0, 1.5, 2.0])));
    }
    if (id === 'rating_2_3') {
        return coll.query(Q.where('rating', Q.oneOf([2.0, 2.5, 3.0])));
    }
    if (id === 'rating_3_4') {
        return coll.query(Q.where('rating', Q.oneOf([3.0, 3.5, 4.0])));
    }
    if (id === 'rating_4_5') {
        return coll.query(Q.where('rating', Q.oneOf([4.0, 4.5, 5.0])));
    }
    if (id === 'rating_unrated') {
        return coll.query(
            Q.or(
                Q.where('rating', Q.eq(null as any)),
                Q.where('rating', 0)
            )
        );
    }
    if (id === 'rating_5') {
        return coll.query(Q.where('rating', 5.0));
    }
    if (id === 'rating_4') {
        return coll.query(Q.where('rating', Q.oneOf([4.0, 4.5])));
    }
    return coll.query(Q.where('rating', Q.oneOf([4.0, 4.5, 5.0])));
};

interface SmartListCardBaseProps {
    smartList: SmartList;
    tracks: Track[];
    colIndex: number;
    onPress: () => void;
}

const SmartListCardBase = memo(function SmartListCardBase({
    smartList,
    tracks,
    colIndex,
    onPress,
}: SmartListCardBaseProps) {
    const { t } = useTranslation();
    const { cardWidth, numColumns } = useLibraryGridLayout();
    const count = tracks ? tracks.length : 0;

    const alignItems = getGridAlignment(colIndex, numColumns);

    const subtitle = `${count} ${count === 1 ? t('library.song_singular') : t('library.song_plural')}`;

    return (
        <View style={{ minHeight: cardWidth + 45, width: '100%', alignItems }}>
            <PlaylistCard
                playlistId={`smart-list-${smartList.id}`}
                title={smartList.name}
                subtitle={subtitle}
                onPress={onPress}
            />
        </View>
    );
});

// Resolve each complete group before exposing its heading and cards to the grid.
// History is observed once, and switchMap discards an outdated asynchronous load.
function useSmartPlaylistTracks(lists: SmartList[], enabled: boolean) {
    const focused = useIsFocused();
    const section = React.useContext(LibraryFilterSectionContext);
    const visible = focused && (section === null || section === 'playlists');
    const [tracksByList, setTracksByList] = useState<Record<string, Track[]>>({});
    useEffect(() => {
        if (!enabled || !visible) return;
        let ratingsSubscription: Subscription | undefined;
        let historySubscription: Subscription | undefined;
        const cancel = scheduleScreenRefresh(() => {
            const listening = lists.filter(list => list.group === 'listening');
            const ratings = lists.filter(list => list.group === 'rating');
            const publish = (group: SmartList[], tracks: Track[][]) => {
                const resolved = Object.fromEntries(group.map((list, index) => [list.id, tracks[index]]));
                setTracksByList(previous => ({ ...previous, ...resolved }));
            };
            ratingsSubscription = combineLatest(ratings.map(list =>
                getRatingQuery(list.id).observe().pipe(catchError(() => of([] as Track[])))
            )).subscribe(tracks => publish(ratings, tracks));
            historySubscription = database.collections.get<PlaybackHistory>('playback_history')
                .query().observeWithColumns(['duration_played', 'played_at', 'item_id', 'item_type']).pipe(
                    catchError(() => of([])),
                    switchMap(() => Promise.all(listening.map(list => list.getTracks().catch(() => [] as Track[]))))
                ).subscribe(tracks => publish(listening, tracks));
        });
        return () => {
            cancel();
            ratingsSubscription?.unsubscribe();
            historySubscription?.unsubscribe();
        };
    }, [lists, enabled, visible]);
    return tracksByList;
}

const PlaylistsList = ({ playlists, genreTracks, bottomOffset, topOffset, scrollRef, sortOption, selectorRef }: { playlists: Playlist[], genreTracks?: Track[], bottomOffset: number, topOffset: number, scrollRef: any, sortOption?: SortOption, selectorRef?: any }) => {
    const { cardWidth, numColumns } = useLibraryGridLayout();
    const filtering = useLibraryFilters('playlists');
    const { t, i18n } = useTranslation();
    const { colors } = useAppTheme();
    const navigation = useNavigation<LibraryNavigationProp>();
    const playlistFilter = useLibraryStore(state => state.playlistFilter);
    const setPlaylistFilter = useLibraryStore(state => state.setPlaylistFilter);
    const cascade = useCascadeEntry(playlistFilter);

    const handleCreatePlaylist = React.useCallback(() => {
        openPlaylistSelectorCreate();
    }, []);

    const handleNavFavorites = React.useCallback(() => {
        navigation.navigate('FavoritesDetail');
    }, [navigation]);

    const genreLists = React.useMemo<SmartList[]>(() => {
        if (!genreTracks || genreTracks.length === 0) return [];
        const genreSet = new Set<string>();
        for (const trk of genreTracks) {
            const g = trk.genre?.trim();
            if (g) {
                genreSet.add(g);
            }
        }
        const sortedGenres = Array.from(genreSet).sort((a, b) => a.localeCompare(b));
        return sortedGenres.map(genre => ({
            id: `genre_${encodeURIComponent(genre)}`,
            name: genre,
            description: t('library.smart_genre_desc', { genre }) || `Canciones del género ${genre}`,
            placeholderIcon: 'disc-outline',
            group: 'genre' as const,
            genre,
            getTracks: async () => {
                return database.collections.get<Track>('tracks').query(
                    Q.where('genre', genre),
                    Q.sortBy('title', Q.asc)
                ).fetch();
            }
        }));
    }, [genreTracks, t]);

    const smartLists = React.useMemo(() => SmartListService.getSmartLists(i18n.language), [i18n.language]);
    const smartTracks = useSmartPlaylistTracks(smartLists, playlistFilter === 'smart');
    const genreTracksByList = React.useMemo(() => {
        const groups: Record<string, Track[]> = {};
        for (const track of genreTracks || []) {
            const genre = track.genre?.trim();
            if (genre) (groups[`genre_${encodeURIComponent(genre)}`] ??= []).push(track);
        }
        return groups;
    }, [genreTracks]);

    const sortedPlaylists = React.useMemo(() => {
        if (sortOption !== 'name_asc' && sortOption !== 'name_desc') {
            return playlists.filter(playlist => matchesPlaylistFilters(playlist, filtering.filters, filtering.index));
        }
        const isDesc = sortOption === 'name_desc';
        return playlists.filter(playlist => matchesPlaylistFilters(playlist, filtering.filters, filtering.index)).sort((a, b) => {
            if (a.isPinned !== b.isPinned) {
                return a.isPinned ? -1 : 1;
            }
            const nameA = a.name || '';
            const nameB = b.name || '';
            const cmp = nameCollator.compare(nameA, nameB);
            return isDesc ? -cmp : cmp;
        });
    }, [playlists, sortOption, filtering.filters, filtering.index]);

    const data = React.useMemo(() => {
        if (playlistFilter === 'smart') {
            // Publish the initial grid in its final order, without inserting late groups above it.
            if (smartLists.some(list => smartTracks[list.id] === undefined)) return [];
            const allSmartLists = smartLists;
            const listeningLists = allSmartLists.filter(l => l.group === 'listening');
            const ratingLists = allSmartLists.filter(l => l.group === 'rating');

            const smartItems: any[] = [];
            let currentRow = 0;

            const appendSmartGroup = (headerId: string, headerTitle: string, lists: SmartList[]) => {
                if (lists.length === 0) return;
                const tracksByList = lists[0].group === 'genre' ? genreTracksByList : smartTracks;
                if (lists.some(list => tracksByList[list.id] === undefined)) return;
                lists = lists.filter(list => matchesPlaylistFilters({ id: list.id }, filtering.filters, filtering.index, tracksByList[list.id]));
                if (!lists.length) return;
                smartItems.push({
                    id: headerId,
                    isHeader: true,
                    title: headerTitle,
                    rowIndex: currentRow++,
                });
                lists.forEach((list, idx) => {
                    const groupRow = Math.floor(idx / numColumns);
                    smartItems.push({
                        id: `smart_${list.id}`,
                        smartList: list,
                        tracks: tracksByList[list.id],
                        colIndex: idx % numColumns,
                        isSmart: true,
                        rowIndex: currentRow + groupRow,
                    });
                });
                currentRow += Math.ceil(lists.length / numColumns);
            };

            appendSmartGroup('header_listening', t('library.smart_listening_title'), listeningLists);
            appendSmartGroup('header_rating', t('library.smart_rating_title'), ratingLists);
            appendSmartGroup('header_genre', t('library.smart_genre_title') || "Playlists por género", genreLists);

            return smartItems;
        }
        return [
            { id: 'create_new', isCreateNew: true, name: t('library.create_playlist') },
            ...(matchesPlaylistFilters({ id: 'favorites' }, filtering.filters, filtering.index, [...filtering.index.tracks.values()].filter(track => track.isFavorite)) ? [{ id: 'favorites', name: t('home.your_favourites'), isFavorites: true, coverCustomUrl: null, description: t('home.most_liked_songs') }] : []),
            ...sortedPlaylists
        ];
    }, [playlistFilter, sortedPlaylists, genreLists, smartLists, smartTracks, genreTracksByList, t, filtering.filters, filtering.index, numColumns]);

    const renderSmartCard = (list: SmartList, colIndex: number, tracks: Track[]) => (
        <SmartListCardBase
            smartList={list}
            tracks={tracks}
            colIndex={colIndex}
            onPress={() => navigation.navigate('SmartListDetail', { smartListId: list.id }, { pop: true })}
        />
    );

    const renderPlaylistContent = (item: any) => {
        if ('isCreateNew' in item) {
            return (
                <TouchableOpacity
                    style={[styles.playlistCard, { width: cardWidth }]}
                    onPress={handleCreatePlaylist}
                    activeOpacity={0.7}
                >
                    <View style={[styles.playlistImageContainer, { width: cardWidth, height: cardWidth, justifyContent: 'center', alignItems: 'center' }]}>
                        <Ionicons name="add" size={48} color="#7d7d7dff" />
                    </View>
                    <Text style={styles.playlistTitle} numberOfLines={1}>{item.name}</Text>
                </TouchableOpacity>
            );
        }

        if ('isFavorites' in item && !!item.isFavorites) {
            return (
                <PlaylistCard
                    playlistId="favorites"
                    isFavorites={true}
                    title={item.name}
                    subtitle={t('actions.special')}
                    onPress={handleNavFavorites}
                    onLongPress={() => {
                        openPlaylistMenu(item as any);
                    }}
                />
            );
        }

        if (item && typeof (item as any).observe === 'function') {
            return (
                <EnhancedPlaylistCard
                    playlist={item as Playlist}
                />
            );
        }

        return null;
    };

    const getAlignment = (index: number): GridAlignment => {
        return getGridAlignment(index, numColumns);
    };

    if (!filtering.ready || filtering.error) return <LibraryFilterPending status={filtering} topOffset={topOffset} />;
    return (
        <FlashList
            key={`playlist-list-${playlistFilter}-${numColumns}`}
            ref={scrollRef}
            data={data}
            extraData={`${playlistFilter}-${numColumns}`}
            keyExtractor={(item: any, index: number) => {
                if (!item) return `item_${index}`;
                if (item.id) return String(item.id);
                return `item_${index}`;
            }}
            getItemType={(item: any) => {
                if (!item) return 'item';
                if (item.isHeader) return 'header';
                if (item.isSmart) return 'smart';
                if (item.isCreateNew) return 'create';
                if (item.isFavorites) return 'favorites';
                return 'playlist';
            }}
            overrideItemLayout={(layout: any, item: any) => {
                if (!layout) return;
                if (item?.isHeader) {
                    layout.span = numColumns;
                } else {
                    layout.span = 1;
                }
            }}
            renderItem={({ item, index, target }) => {
                if (!item) return null;

                if ('isHeader' in item && item.isHeader) {
                    const rowIndex = item.rowIndex ?? Math.floor(index / numColumns);
                    return (
                        <Animated.View
                            entering={target === 'Cell' ? cascade.row(rowIndex, 1) : undefined}
                            style={styles.smartSectionHeaderContainer}
                        >
                            <Text style={styles.smartSectionHeaderTitle}>{item.title}</Text>
                        </Animated.View>
                    );
                }

                if ('isSmart' in item && item.isSmart) {
                    const rowIndex = item.rowIndex ?? Math.floor(index / numColumns);
                    return (
                        <Animated.View entering={target === 'Cell' ? cascade.row(rowIndex, 1) : undefined}>
                            {renderSmartCard(item.smartList, item.colIndex, item.tracks)}
                        </Animated.View>
                    );
                }

                return (
                    <Animated.View
                        entering={target === 'Cell' ? cascade.row(index, numColumns) : undefined}
                        style={{ minHeight: cardWidth + 45, width: '100%', alignItems: getAlignment(index) }}
                    >
                        {renderPlaylistContent(item)}
                    </Animated.View>
                );
            }}
            numColumns={numColumns}
            contentContainerStyle={[styles.listContainer, { paddingBottom: bottomOffset, paddingTop: topOffset }]}
            ListHeaderComponent={
                <View ref={selectorRef} collapsable={false} style={styles.artistSelectorContainer}>
                    <TouchableOpacity
                        style={[
                            styles.artistSelectorBtn,
                            playlistFilter === 'user' && [styles.artistSelectorBtnActive, { backgroundColor: colors.accent }],
                            { flex: 1 }
                        ]}
                        onPress={() => setPlaylistFilter('user')}
                        activeOpacity={0.8}
                    >
                        <Text style={[
                            styles.artistSelectorText,
                            playlistFilter === 'user' && [styles.artistSelectorTextActive, { color: colors.onAccent }]
                        ]}>
                            {t('library.user_playlists')}
                        </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[
                            styles.artistSelectorBtn,
                            playlistFilter === 'smart' && [styles.artistSelectorBtnActive, { backgroundColor: colors.accent }],
                            { flex: 1 }
                        ]}
                        onPress={() => setPlaylistFilter('smart')}
                        activeOpacity={0.8}
                    >
                        <Text style={[
                            styles.artistSelectorText,
                            playlistFilter === 'smart' && [styles.artistSelectorTextActive, { color: colors.onAccent }]
                        ]}>
                            {t('library.smart_playlists')}
                        </Text>
                    </TouchableOpacity>
                </View>
            }
            ListFooterComponent={filtering.active && (playlistFilter !== 'smart' || smartLists.every(list => smartTracks[list.id] !== undefined)) && data.every(item => item.isCreateNew || item.isHeader) ? <LibraryEmptyState icon="filter-outline" title={t('library_filters.empty')} description={t('album_filters.empty_hint')} /> : null}
            ListEmptyComponent={playlistFilter === 'smart' ? null : (
                <LibraryEmptyState
                    icon="list-outline"
                    title={t('library.empty_playlists')}
                    description={t('library.empty_playlists_desc')}
                />
            )}
        />
    );
};

const EnhancedPlaylistsList = withObservables(['sortOption', 'playlistFilter'], ({ sortOption, playlistFilter }: { sortOption: SortOption, playlistFilter: 'user' | 'smart' }) => {
    let orderCol = 'created_at';
    let orderDir = Q.desc;
    if (sortOption === 'name_asc') {
        orderCol = 'name';
        orderDir = Q.asc;
    } else if (sortOption === 'name_desc') {
        orderCol = 'name';
        orderDir = Q.desc;
    } else if (sortOption === 'recent_asc') {
        orderDir = Q.asc;
    }

    return {
        data: observeScreenData(() => combineLatest({
            playlists: database.collections.get<Playlist>('playlists').query(
                Q.sortBy('is_pinned', Q.desc),
                Q.sortBy(orderCol, orderDir)
            ).observeWithColumns(['name', 'created_at', 'cover_custom_url', 'is_pinned']),
            genreTracks: database.collections.get<Track>('tracks').query(
                Q.where('genre', Q.notEq(null)),
                Q.where('genre', Q.notEq(''))
            ).observeWithColumns(['genre', 'duration']).pipe(catchError(() => of([]))),
        })),
    };
})(function LoadedPlaylists({ data, ...props }: Omit<React.ComponentProps<typeof PlaylistsList>, 'playlists' | 'genreTracks'> & { data?: { playlists: Playlist[]; genreTracks: Track[] } }) {
    return <InvisibleScreenContent ready={!!data}>{data && <PlaylistsList {...props} {...data} />}</InvisibleScreenContent>;
});


type Folder = { path: string; name: string; trackCount: number };

const FolderCard = React.memo(function FolderCard({ folder, onOpen, onMenu }: { folder: Folder, onOpen: (folder: Folder) => void, onMenu: (path: string, name: string) => void }) {
    const { t } = useTranslation();
    const handlePress = React.useCallback(() => onOpen(folder), [folder, onOpen]);
    const handleLongPress = React.useCallback(() => onMenu(folder.path, folder.name), [folder.path, folder.name, onMenu]);

    return (
        <LibraryCard
            title={folder.name}
            subtitle={`${folder.trackCount} ${folder.trackCount === 1 ? t('library.song_singular') : t('library.song_plural')}`}
            placeholderIcon="folder"
            onPress={handlePress}
            onLongPress={handleLongPress}
        />
    );
});

const FolderList = ({ tracks, bottomOffset, topOffset, scrollRef }: { tracks: Track[], bottomOffset: number, topOffset: number, scrollRef: any }) => {
    const { cardWidth, numColumns } = useLibraryGridLayout();
    const filtering = useLibraryFilters('folders');
    const { t } = useTranslation();
    const navigation = useNavigation<any>();
    const cascade = useCascadeEntry();

    // Get unique leaf folders that directly contain tracks
    const folders = React.useMemo(() => {
        const map = new Map<string, { path: string; name: string; trackCount: number; tracks: Track[] }>();
        for (const track of tracks) {
            const dirPath = trackFolderPath(track);
            if (dirPath === null) continue;

            const existing = map.get(dirPath);
            if (existing) {
                existing.trackCount++;
                existing.tracks.push(track);
            } else {
                const name = track.sourceId ? track.remoteFolderName || t('navigation.cloud')
                    : safeDecodeURIComponent(dirPath.substring(dirPath.lastIndexOf('/') + 1));
                map.set(dirPath, {
                    path: dirPath,
                    name,
                    trackCount: 1,
                    tracks: [track],
                });
            }
        }
        return Array.from(map.values()).filter(folder => matchesFolderFilters(folder.tracks, filtering.filters, filtering.index)).sort((a, b) => nameCollator.compare(a.name, b.name));
    }, [tracks, filtering.filters, filtering.index, t]);

    const handleOpenFolder = React.useCallback((folder: Folder) => {
        navigation.navigate('FolderDetail', { folderPath: folder.path, folderName: folder.name }, { pop: true });
    }, [navigation]);

    if (!filtering.ready || filtering.error) return <LibraryFilterPending status={filtering} topOffset={topOffset} />;
    return (
        <FlashList
            key={`folders-grid-${numColumns}`}
            ref={scrollRef}
            data={folders}
            extraData={numColumns}
            keyExtractor={f => f.path}
            renderItem={({ item, index, target }) => {
                const alignItems = getGridAlignment(index, numColumns);
                return (
                    <Animated.View
                        entering={target === 'Cell' ? cascade.row(index, numColumns) : undefined}
                        style={{ minHeight: cardWidth + 45, width: '100%', alignItems }}
                    >
                        <FolderCard
                            folder={item}
                            onOpen={handleOpenFolder}
                            onMenu={(path, name) => openFolderMenu(path, name)}
                        />
                    </Animated.View>
                );
            }}
            numColumns={numColumns}
            contentContainerStyle={[styles.listContainer, { paddingBottom: bottomOffset, paddingTop: topOffset }]}
            ListEmptyComponent={
                <LibraryEmptyState
                    icon="folder-open-outline"
                    title={t(filtering.active ? 'library_filters.empty' : 'library.empty_folders')}
                    description={t(filtering.active ? 'album_filters.empty_hint' : 'library.empty_folders_desc')}
                />
            }
        />
    );
};

const EnhancedFolderList = withObservables([], () => ({
    data: observeScreenData(() => database.collections.get<Track>('tracks').query()
        .observeWithColumns(['file_url', 'last_modified', 'source_id', 'remote_folder_id', 'remote_folder_name'])),
}))(function LoadedFolders({ data, ...props }: Omit<React.ComponentProps<typeof FolderList>, 'tracks'> & { data?: Track[] }) {
    return <InvisibleScreenContent ready={!!data}>{data && <FolderList {...props} tracks={data} />}</InvisibleScreenContent>;
});


export default function LibraryScreen() {
    const screenWidth = useScreenWidth();
    const insets = useSafeAreaInsets();
    const { t } = useTranslation();
    const libraryTabsOrder = useSettingsStore(state => state.libraryTabsOrder);
    const hasSeenLibraryTutorial = useSettingsStore(state => state.hasSeenLibraryTutorial);
    const setHasSeenLibraryTutorial = useSettingsStore(state => state.setHasSeenLibraryTutorial);

    const [isTutorialVisible, setIsTutorialVisible] = useState(false);
    const rootRef = useRef<View>(null);
    const headerToolsRef = useRef<View>(null);
    const tabRefs = useRef<{ [key: string]: any }>({});
    const tabsScrollViewRef = useRef<ScrollView>(null);
    const tabLayouts = useRef<{ [key: string]: { x: number; y: number; width: number; height: number } }>({});
    const playlistSelectorRef = useRef<View>(null);
    const artistSelectorRef = useRef<View>(null);

    // Abrir automáticamente el tutorial la primera vez que el usuario entre a la Biblioteca
    useFocusEffect(React.useCallback(() => {
        if (!hasSeenLibraryTutorial && Platform.OS !== 'web') setIsTutorialVisible(true);
    }, [hasSeenLibraryTutorial]));

    const handleCloseTutorial = () => {
        setIsTutorialVisible(false);
        if (!hasSeenLibraryTutorial) {
            setHasSeenLibraryTutorial(true);
        }
    };

    const navigation = useNavigation<LibraryNavigationProp>();
    const { params } = useRoute<RouteProp<LibraryStackParamList, 'Library'>>();
    const handledParams = useRef<typeof params>(undefined);
    const routes = React.useMemo(() => libraryTabsOrder.flatMap(key =>
        LIBRARY_TABS.filter(tab => tab.id === key).map(tab => ({ key, title: t(tab.labelKey) }))
    ), [libraryTabsOrder, t]);

    const requestedTab = getRequestedLibraryTab(params);
    const requestedIndex = routes.findIndex(item => item.key === requestedTab);
    const [index, setIndex] = useState(() => Math.max(0, requestedIndex));
    useEffect(() => {
        if (!requestedTab || handledParams.current === params) return;
        handledParams.current = params;
        if (requestedIndex >= 0) setIndex(requestedIndex);
        navigation.setParams({ tab: undefined });
    }, [params, requestedTab, requestedIndex, navigation]);
    const activeTab = routes[index]?.key || 'albums';
    const isCloud = activeTab === 'cloud';

    // Estado para guardar la altura dinámica del Título + Selectores
    const [headerHeight, setHeaderHeight] = useState(130);

    const albumSort = useLibraryStore(state => state.albumSort);
    const albumFilters = useLibraryStore(state => state.albumFilters);
    const sectionFilters = useLibraryStore(state => state.sectionFilters);
    const hasActiveFilters = activeTab === 'albums' ? hasAlbumFilters(albumFilters)
        : !isCloud && hasSectionFilters(sectionFilters[activeTab]);
    const artistSort = useLibraryStore(state => state.artistSort);
    const playlistSort = useLibraryStore(state => state.playlistSort);
    const trackSort = useLibraryStore(state => state.trackSort);
    const artistFilter = useLibraryStore(state => state.artistFilter);
    const playlistFilter = useLibraryStore(state => state.playlistFilter);

    const getActiveSortOption = (): SortOption => {
        if (activeTab === 'albums') return albumSort;
        if (activeTab === 'artists') return artistSort;
        if (activeTab === 'tracks') return trackSort;
        return playlistSort;
    };

    // bottomOffset reajustado para subir la última fila sobre el mini reproductor y la tab bar
    const bottomOffset = Layout.MINI_PLAYER_HEIGHT + Layout.TAB_BAR_HEIGHT + Layout.PLAYER_MARGIN + insets.bottom;

    const flatListRef = useRef<any>(null);
    useScrollToTop(flatListRef);

    useEffect(() => {
        const tabNavigator: any = navigation.getParent();
        if (!tabNavigator) return;

        const unsubscribe = tabNavigator.addListener('tabPress', (e: any) => {
            const state = tabNavigator.getState();
            const currentRoute = state.routes[state.index];

            if (currentRoute.key === e.target) {
                // Ir al primer tab
                setIndex(0);
            }
        });

        return unsubscribe;
    }, [navigation]);

    const renderScene = ({ route }: { route: { key: string } }) => {
        switch (route.key) {
            case 'albums': return <EnhancedAlbumList sortOption={albumSort} albumFilters={albumFilters} bottomOffset={bottomOffset} topOffset={headerHeight + 20} scrollRef={flatListRef} />;
            case 'artists': return <EnhancedArtistList artistFilter={artistFilter} sortOption={artistSort} bottomOffset={bottomOffset} topOffset={headerHeight + 20} scrollRef={flatListRef} selectorRef={artistSelectorRef} />;
            case 'folders': return <EnhancedFolderList bottomOffset={bottomOffset} topOffset={headerHeight + 20} scrollRef={flatListRef} />;
            case 'tracks': return <EnhancedTrackList sortOption={trackSort} bottomOffset={bottomOffset} topOffset={headerHeight + 20} scrollRef={flatListRef} />;
            case 'playlists': return <EnhancedPlaylistsList playlistFilter={playlistFilter} sortOption={playlistSort} bottomOffset={bottomOffset} topOffset={headerHeight + 20} scrollRef={flatListRef} selectorRef={playlistSelectorRef} />;
            case 'cloud': return <CloudLibrarySection topOffset={headerHeight + 20} bottomOffset={bottomOffset} />;
            default: return <InvisibleScreenContent />;
        }
    };

    const { colors, gradients, headerTitleStyle, headerGlow } = useAppTheme();

    return (
        <View
            ref={rootRef}
            collapsable={false}
            style={[styles.container, { backgroundColor: colors.background }]}
        >

            {/* 1. CAPA DE LISTAS (AL FONDO) */}
            <View style={StyleSheet.absoluteFill}>
                <LibraryFilterSectionContext.Provider value={isCloud ? null : activeTab}>
                    <TabView
                        navigationState={{ index, routes }}
                        renderScene={renderScene}
                        onIndexChange={setIndex}
                        initialLayout={{ width: screenWidth }}
                        renderTabBar={() => null}
                        swipeEnabled={false}
                        lazy={true}
                    />
                </LibraryFilterSectionContext.Provider>
            </View>

            {/* 2. CAPA DEL HUMO (INTERMEDIO) */}
            <ThemeHeaderAccent />
            <LinearGradient
                colors={gradients.header}
                locations={[0, 0.45, 0.8, 1]}
                style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    // Altura dinámica: Envuelve los selectores y baja 30px extra para crear el humo
                    height: headerHeight + 30,
                }}
                pointerEvents="none"
            />

            {/* 2.5 CAPA DE ILUMINACIÓN DE ACENTO (SOBRE EL HUMO) */}
            <LinearGradient
                colors={headerGlow}
                style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 200, zIndex: 2 }}
                pointerEvents="none"
            />

            {/* 3. CAPA DE LA INTERFAZ (FRENTE) */}
            <View
                onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}
                style={{ paddingTop: insets.top + 10 }}
            >
                <View style={styles.header}>
                    <HeaderHistoryControls />
                    <Text style={[styles.title, headerTitleStyle]}>{t('library.title')}</Text>
                    <View
                        ref={headerToolsRef}
                        collapsable={false}
                        style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}
                    >
                        <TutorialHelpButton
                            onPress={() => setIsTutorialVisible(true)}
                            style={styles.filterButton}
                            accessibilityLabel={t('library_tutorial.help_btn')}
                        />
                        {!isCloud && <TouchableOpacity
                            onPress={() => { void LibraryRefreshService.refresh().catch(error => console.error('Manual library scan failed:', error)); }}
                            style={styles.filterButton}
                            activeOpacity={0.7}
                            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        >
                            <Ionicons
                                name="refresh"
                                size={20}
                                color={colors.text}
                            />
                        </TouchableOpacity>}
                        {!isCloud && (
                            <TouchableOpacity
                                onPress={() => openSortModal({ activeTab, activeSort: getActiveSortOption() })}
                                style={styles.filterButton}
                                activeOpacity={0.7}
                                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                            >
                                <Ionicons
                                    name="filter"
                                    size={20}
                                    color={hasActiveFilters ? colors.accent : colors.text}
                                />
                            </TouchableOpacity>
                        )}
                        <TouchableOpacity
                            onPress={openLibraryTabsOrder}
                            style={styles.filterButton}
                            activeOpacity={0.7}
                            accessibilityLabel={t('settings.library_tabs_title') || 'Personalizar pestañas'}
                            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        >
                            <Ionicons
                                name="color-palette-outline"
                                size={20}
                                color={colors.text}
                            />
                        </TouchableOpacity>
                    </View>
                </View>


                <ScrollView
                    ref={tabsScrollViewRef}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    scrollEnabled={!isTutorialVisible}
                    contentContainerStyle={[
                        styles.tabsContainer,
                        isTutorialVisible && { paddingRight: width },
                    ]}
                    keyboardShouldPersistTaps="handled"
                >
                    {routes.map((route, i) => (
                        <View
                            key={route.key}
                            ref={(el) => { tabRefs.current[route.key] = el; }}
                            collapsable={false}
                            onLayout={(e) => {
                                tabLayouts.current[route.key] = e.nativeEvent.layout;
                            }}
                        >
                            <TouchableOpacity
                                testID={`library-tab-${route.key}`}
                                accessibilityRole="tab"
                                aria-selected={index === i}
                                style={[
                                    styles.tabButton,
                                    index === i && { backgroundColor: colors.accent },
                                ]}
                                onPress={() => setIndex(i)}
                            >
                                <Text style={[styles.tabText, index === i && [styles.activeTabText, { color: colors.onAccent }]]}>
                                    {route.title}
                                </Text>
                            </TouchableOpacity>
                        </View>
                    ))}
                </ScrollView>
            </View>

            {/* 4. TUTORIAL CONTEXTUAL SPOTLIGHT */}
            <ContextualSpotlightTutorial
                visible={isTutorialVisible}
                onClose={handleCloseTutorial}
                routes={routes}
                currentTabIndex={index}
                onSelectTab={(newIndex) => setIndex(newIndex)}
                bottomOffset={bottomOffset}
                rootRef={rootRef}
                headerToolsRef={headerToolsRef}
                tabRefs={tabRefs}
                tabsScrollViewRef={tabsScrollViewRef}
                tabLayouts={tabLayouts}
                headerHeight={headerHeight}
                playlistSelectorRef={playlistSelectorRef}
                artistSelectorRef={artistSelectorRef}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: 20,
        marginBottom: 10,
    },
    filterButton: {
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
    title: {
        fontSize: 28,
        fontFamily: 'Montserrat',
        fontWeight: '900',
        color: '#FFFFFF',
    },
    tabsContainer: {
        flexDirection: 'row',
        paddingHorizontal: 20,
        marginBottom: 10,
        gap: 10,
    },
    tabButton: {
        paddingVertical: 8,
        paddingHorizontal: 16,
        borderRadius: 20,
        backgroundColor: '#282828',
    },
    activeTab: {
        backgroundColor: '#8B5CF6',
    },
    tabText: {
        color: '#B3B3B3',
        fontFamily: 'Montserrat',
        fontWeight: '700',
    },
    activeTabText: {
        color: '#FFFFFF',
    },
    listContainer: {
        paddingHorizontal: 20,
    },
    trackListContainer: {
    },
    columnWrapper: {
        justifyContent: 'flex-start',
        gap: 15,
    },
    emptyContainer: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 80,
        paddingHorizontal: 32,
        width: '100%',
    },
    emptyIcon: {
        marginBottom: 16,
    },
    emptyTitle: {
        color: '#E0E0E0',
        fontSize: 16,
        fontFamily: 'Montserrat',
        fontWeight: '700',
        textAlign: 'center',
    },
    emptySubtitle: {
        color: '#666',
        fontSize: 13,
        fontFamily: 'Montserrat',
        fontWeight: '700',
        textAlign: 'center',
        marginTop: 8,
        lineHeight: 18,
    },
    listHeaderButtons: {
        flexDirection: 'row',
        width: '100%',
        paddingHorizontal: 20,
        marginBottom: 16,
        gap: 12,
    },
    shuffleBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255,255,255,0.1)',
        paddingVertical: 12,
        borderRadius: 24,
        gap: 8,
    },
    playBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#8B5CF6',
        paddingVertical: 12,
        borderRadius: 24,
        gap: 8,
    },
    shuffleBtnText: {
        color: '#FFFFFF',
        fontFamily: 'Montserrat',
        fontWeight: '700',
        fontSize: 14,
    },
    playBtnText: {
        color: '#FFFFFF',
        fontFamily: 'Montserrat',
        fontWeight: '800',
        fontSize: 14,
    },
    playlistCard: {
        width: cardWidth,
        marginBottom: 20,
    },
    playlistImageContainer: {
        width: cardWidth,
        height: cardWidth,
        borderRadius: 8,
        overflow: 'hidden',
        backgroundColor: '#282828',
        marginBottom: 8,
    },
    titleContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        width: '100%',
        paddingHorizontal: 4,
    },
    pinIconInline: {
        marginRight: 2,
    },
    playlistTitle: {
        color: '#FFFFFF',
        fontSize: 13,
        fontFamily: 'Montserrat',
        fontWeight: '700',
        textAlign: 'center',
        flexShrink: 1,
    },
    playlistSubtitle: {
        color: '#CCCCCC',
        fontSize: 11,
        fontFamily: 'Montserrat',
        fontWeight: '700',
        textAlign: 'center',
        marginTop: 2,
    },
    sectionTitle: {
        fontSize: 16,
        fontFamily: 'Montserrat',
        fontWeight: '800',
        color: '#B3B3B3',
        marginTop: 10,
        marginBottom: 10,
    },
    artistSelectorContainer: {
        flexDirection: 'row',
        backgroundColor: 'rgba(255, 255, 255, 0.05)',
        borderRadius: 20,
        padding: 3,
        marginBottom: 16,
        alignSelf: 'center',
        width: '100%',
        maxWidth: 320,
    },
    artistSelectorBtn: {
        flex: 1,
        paddingVertical: 8,
        alignItems: 'center',
        borderRadius: 17,
    },
    artistSelectorBtnActive: {
        backgroundColor: '#8B5CF6',
    },
    artistSelectorText: {
        color: '#A0A0A0',
        fontSize: 13,
        fontFamily: 'Montserrat',
        fontWeight: '700',
    },
    artistSelectorTextActive: {
        color: '#FFFFFF',
    },
    smartSectionHeaderContainer: {
        width: '100%',
        marginTop: 12,
        marginBottom: 12,
        paddingHorizontal: 4,
    },
    smartSectionHeaderTitle: {
        color: '#FFFFFF',
        fontSize: 16,
        fontFamily: 'Montserrat',
        fontWeight: '800',
    },
    loadingContainer: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 280,
    },
});
