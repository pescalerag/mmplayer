import { normalizeOpaqueColor } from '../utils/customColors';
import { DEFAULT_VISUALIZER_COLOR, VisualizerColorMode } from '../utils/visualizerColors';
import { normalizeCrossfadeSeconds } from '../utils/crossfadePolicy';
import { normalizeAppIcon } from '../utils/appIcon';
import { AppTheme, normalizeAppTheme } from '../theme/appTheme';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Localization from 'expo-localization';
import i18n from '../constants/i18n';
import { getDefaultLanguage } from '../constants/languages';
import { DEFAULT_APP_TAB_ORDER, DEFAULT_LIBRARY_TAB_ORDER, normalizeAppTabOrder, normalizeInitialAppTab, normalizeLibraryTabOrder } from '../../packages/core/src/appTabs';
import type { AppTabType, LibraryTabType } from '../../packages/core/src/appTabs';
export type { AppTabType, LibraryTabType } from '../../packages/core/src/appTabs';
export type { AppTheme } from '../theme/appTheme';

export type UserTier = 'USER' | 'SUPPORTER' | 'VIP';
export type StatsCardTheme = 'default' | 'glass' | 'holographic' | 'gold' | 'emerald' | 'sunset' | 'midnight' | 'crimson';
export type LocalCastTheme = 'cover' | 'custom' | 'default' | 'cyberpunk' | 'gold' | 'aurora' | 'emerald' | 'sunset' | 'midnight' | 'crimson';

interface SettingsState {
    discordRichPresenceEnabled: boolean;
    setDiscordRichPresenceEnabled: (enabled: boolean) => void;
    userTier: UserTier;
    setUserTier: (tier: UserTier) => void;
    appIcon: string;
    setAppIcon: (iconName: string) => void;
    statsCardTheme: StatsCardTheme;
    setStatsCardTheme: (theme: StatsCardTheme) => void;
    localCastTheme: LocalCastTheme;
    localCastCustomColor: string;
    // null preserves the existing global choice until LocalCast is configured separately.
    localCastReplayGainEnabled: boolean | null;
    setLocalCastReplayGainEnabled: (enabled: boolean) => void;
    localCastHideRatings: boolean;
    localCastHideTags: boolean;
    setLocalCastHideRatings: (hidden: boolean) => void;
    setLocalCastHideTags: (hidden: boolean) => void;
    setLocalCastCustomColor: (color: string) => void;
    setLocalCastTheme: (theme: LocalCastTheme) => void;
    customAccentColor: string | null;
    setCustomAccentColor: (color: string | null) => void;
    activeAppTheme: AppTheme;
    setActiveAppTheme: (theme: AppTheme) => void;
    hasOrphanedUpgrade: boolean;
    setHasOrphanedUpgrade: (val: boolean) => void;
    showTagColors: boolean;
    setShowTagColors: (value: boolean) => void;
    excludedFolders: string[];
    excludeFolder: (folderPath: string) => void;
    includeFolder: (folderPath: string) => void;
    excludedSongs: string[];
    excludeSong: (songPath: string) => void;
    includeSong: (songPath: string) => void;
    lastSeenVersion: string | null;
    setLastSeenVersion: (version: string) => void;
    userAlias: string | null;
    setUserAlias: (alias: string) => void;
    userAvatarUri: string | null;
    setUserAvatarUri: (uri: string | null) => void;
    forceWelcomeModal: boolean;
    setForceWelcomeModal: (value: boolean) => void;
    hasSeenWelcomeModal: boolean;
    setHasSeenWelcomeModal: (value: boolean) => void;
    hasSeenLibraryTutorial: boolean;
    setHasSeenLibraryTutorial: (value: boolean) => void;
    hasSeenTagsTutorial: boolean;
    setHasSeenTagsTutorial: (value: boolean) => void;
    hasSeenPlayerTutorial: boolean;
    setHasSeenPlayerTutorial: (value: boolean) => void;
    hasSeenSearchTutorial: boolean;
    setHasSeenSearchTutorial: (value: boolean) => void;
    hasSeenActivityTutorial: boolean;
    setHasSeenActivityTutorial: (value: boolean) => void;
    hasAskedNotificationPermission: boolean;
    setHasAskedNotificationPermission: (value: boolean) => void;
    language: string | null;
    setLanguage: (lang: string) => void;
    portugueseLanguageOffer: 'unseen' | 'pending' | 'handled';
    setPortugueseLanguageOffer: (status: 'unseen' | 'pending' | 'handled') => void;
    hideSyncToastOnResume: boolean;
    setHideSyncToastOnResume: (value: boolean) => void;
    swipeLeftAction: SwipeAction;
    setSwipeLeftAction: (action: SwipeAction) => void;
    swipeRightAction: SwipeAction;
    setSwipeRightAction: (action: SwipeAction) => void;
    isNormalizationEnabled: boolean;
    queueAddBehavior: QueueAddBehavior;
    setQueueAddBehavior: (behavior: QueueAddBehavior) => void;
    preampLevel: number; // Ej: de 0 a +6 dB
    fallbackGainDB: number; // Ej: 0, -3, -5 o -10 dB
    setNormalizationEnabled: (enabled: boolean) => void;
    setPreampLevel: (level: number) => void;
    setFallbackGain: (level: number) => void;
    libraryTabsOrder: LibraryTabType[];
    cloudWifiOnly: boolean;
    setCloudWifiOnly: (enabled: boolean) => void;
    setLibraryTabsOrder: (order: LibraryTabType[]) => void;
    appTabsOrder: AppTabType[];
    setAppTabsOrder: (order: AppTabType[]) => void;
    initialAppRoute: AppTabType;
    setInitialAppRoute: (route: AppTabType) => void;
    homeSectionsOrder: HomeSection[];
    setHomeSectionsOrder: (order: HomeSection[]) => void;
    homeSectionsVisibility: Record<HomeSection, boolean>;
    setHomeSectionsVisibility: (visibility: Record<HomeSection, boolean>) => void;
    showHomeGreeting: boolean;
    setShowHomeGreeting: (value: boolean) => void;
    showGlobalShuffle: boolean;
    setShowGlobalShuffle: (value: boolean) => void;
    isCompactTags: boolean;
    setIsCompactTags: (value: boolean) => void;
    artistImageDownloadMode: 'disabled' | 'main' | 'all';
    setArtistImageDownloadMode: (value: 'disabled' | 'main' | 'all') => void;
    artistImageBackgroundDownload: boolean;
    albumCoverBackgroundDownload: boolean;
    setAlbumCoverBackgroundDownload: (value: boolean) => void;
    setArtistImageBackgroundDownload: (value: boolean) => void;
    crossfadeSeconds: number;
    setCrossfadeSeconds: (value: number) => void;
    isFadeEnabled: boolean;
    setIsFadeEnabled: (value: boolean) => void;
    isKeepAwakeEnabled: boolean;
    setIsKeepAwakeEnabled: (value: boolean) => void;
    isEqualizerEnabled: boolean;
    setIsEqualizerEnabled: (value: boolean) => void;
    equalizerBands: number[];
    setEqualizerBand: (index: number, levelMb: number) => void;
    setEqualizerBands: (bands: number[]) => void;
    bassBoostStrength: number;
    setBassBoostStrength: (value: number) => void;
    showPlayerVisualizer: boolean;
    setShowPlayerVisualizer: (value: boolean) => void;
    playerVisualizerType: 'bars' | 'wave' | 'spectrum' | 'circle';
    setPlayerVisualizerType: (value: 'bars' | 'wave' | 'spectrum' | 'circle') => void;
    playerVisualizerColorMode: VisualizerColorMode;
    playerVisualizerCustomColor: string;
    setPlayerVisualizerCustomColor: (value: string) => void;
    setPlayerVisualizerColorMode: (value: VisualizerColorMode) => void;
    playerCoverStyle: 'cover' | 'cd' | 'vinyl' | 'cassette';
    setPlayerCoverStyle: (value: 'cover' | 'cd' | 'vinyl' | 'cassette') => void;
    showCassetteAlbumName: boolean;
    setShowCassetteAlbumName: (value: boolean) => void;
    playerBackgroundStyle: 'cover' | 'gradient';
    setPlayerBackgroundStyle: (value: 'cover' | 'gradient') => void;
    showCanvas: boolean;
    setShowCanvas: (value: boolean) => void;
    showPlayerLyrics: boolean;
    setShowPlayerLyrics: (value: boolean) => void;
    homeProfilePosition: 'left' | 'right';
    setHomeProfilePosition: (position: 'left' | 'right') => void;
    /** Legacy value used only to migrate the first queue's autoplay preference. */
    shuffleOnQueueEnd: boolean;
    homeSectionsVersion: number;
    setHomeSectionsVersion: (version: number) => void;
    notificationPreferences: NotificationPreferences;
    setNotificationPreferences: (prefs: NotificationPreferences) => void;
}

export type NotificationType =
  | 'songs_added'
  | 'songs_moved'
  | 'songs_deleted'
  | 'summary_weekly'
  | 'summary_monthly'
  | 'summary_yearly'
  | 'app_update';

export type NotificationPreferences = Record<NotificationType, boolean>;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  songs_added: false,
  songs_moved: false,
  songs_deleted: false,
  summary_weekly: true,
  summary_monthly: true,
  summary_yearly: true,
  app_update: true,
};

export type QueueAddBehavior = 'user_queue' | 'context_queue';
export type SwipeAction = 'add_next' | 'add_last' | 'toggle_favorite' | 'add_to_playlist' | 'none';
export type HomeSection = 'recent_media' | 'stats' | 'smart_playlists' | 'recent_playlists' | 'recently_added' | 'most_played' | 'top_rated_albums' | 'explore' | 'shuffle_button';

function initLanguage(state: SettingsState): void {
    const systemLanguage = Localization.getLocales()[0]?.languageCode ?? 'es';
    const isExistingInstallation = state.hasSeenWelcomeModal || !!state.lastSeenVersion;
    const offerPortuguese = isExistingInstallation && getDefaultLanguage(systemLanguage) === 'pt'
        && !!state.language && !state.language.startsWith('pt');
    if (!state.language) {
        state.setLanguage(getDefaultLanguage(systemLanguage));
    } else {
        void i18n.changeLanguage(state.language);
    }
    if (!state.portugueseLanguageOffer || state.portugueseLanguageOffer === 'unseen') {
        state.setPortugueseLanguageOffer(offerPortuguese ? 'pending' : 'handled');
    }
}

function initTheme(state: SettingsState): void {
    const theme = normalizeAppTheme(state.activeAppTheme);
    if (theme !== state.activeAppTheme) {
        state.setActiveAppTheme(theme);
    }
}

function initAppTabs(state: SettingsState): void {
    const order = normalizeAppTabOrder(state.appTabsOrder);
    if (state.appTabsOrder?.length !== order.length || order.some((tab, index) => state.appTabsOrder[index] !== tab)) {
        state.setAppTabsOrder(order);
    }
    const initial = normalizeInitialAppTab(state.initialAppRoute);
    if (initial !== state.initialAppRoute) {
        state.setInitialAppRoute(initial);
    }
    const libraryOrder = normalizeLibraryTabOrder(state.libraryTabsOrder);
    if (state.libraryTabsOrder?.length !== libraryOrder.length || libraryOrder.some((tab, index) => state.libraryTabsOrder[index] !== tab)) {
        state.setLibraryTabsOrder(libraryOrder);
    }
}

function insertStatsSection(order: HomeSection[]): void {
    const recentIdx = order.indexOf('recent_media');
    if (recentIdx !== -1) {
        order.splice(recentIdx + 1, 0, 'stats');
    } else {
        order.unshift('stats');
    }
}

function insertAlbumRankingSection(order: HomeSection[]): boolean {
    if (order.includes('top_rated_albums')) return false;
    order.splice(order.indexOf('most_played') + 1, 0, 'top_rated_albums');
    return true;
}

function migrateHomeSectionsV2(state: SettingsState): void {
    let newOrder = state.homeSectionsOrder ? [...state.homeSectionsOrder] : [];
    newOrder = newOrder.filter((s) => s !== 'stats' && s !== 'shuffle_button');
    insertStatsSection(newOrder);
    insertAlbumRankingSection(newOrder);
    newOrder.push('shuffle_button');
    state.setHomeSectionsOrder(newOrder);

    const newVis = { ...state.homeSectionsVisibility };
    newVis.stats = true;
    newVis.shuffle_button = state.showGlobalShuffle ?? true;
    state.setHomeSectionsVisibility(newVis);

    state.setHomeSectionsVersion(2);
}

function ensureHomeSections(state: SettingsState): void {
    if (!state.homeSectionsOrder) return;

    const currentOrder = [...state.homeSectionsOrder];
    let changed = insertAlbumRankingSection(currentOrder);

    if (!currentOrder.includes('stats')) {
        insertStatsSection(currentOrder);
        changed = true;
    }
    if (!currentOrder.includes('shuffle_button')) {
        currentOrder.push('shuffle_button');
        changed = true;
    }
    if (changed) {
        state.setHomeSectionsOrder(currentOrder);
    }
}

function initHomeSections(state: SettingsState): void {
    state.showHomeGreeting ??= true;
    state.homeSectionsVisibility = { ...state.homeSectionsVisibility, top_rated_albums: state.homeSectionsVisibility.top_rated_albums ?? true };
    if (state.homeSectionsVersion !== 2) {
        migrateHomeSectionsV2(state);
    } else {
        ensureHomeSections(state);
    }
}

function initNotifications(state: SettingsState): void {
    state.notificationPreferences = {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        ...state.notificationPreferences,
    };
}

export const useSettingsStore = create<SettingsState>()(
    persist(
        (set) => ({
            notificationPreferences: DEFAULT_NOTIFICATION_PREFERENCES,
            setNotificationPreferences: (prefs) => set({ notificationPreferences: prefs }),
            showTagColors: true,
            setShowTagColors: (value) => set({ showTagColors: value }),
            isNormalizationEnabled: true,
            queueAddBehavior: 'user_queue',
            setQueueAddBehavior: (behavior) => set({ queueAddBehavior: behavior }),
            preampLevel: 0,
            fallbackGainDB: -5,
            setNormalizationEnabled: (enabled) => set({ isNormalizationEnabled: enabled }),
            setPreampLevel: (level) => set({ preampLevel: level }),
            setFallbackGain: (level) => set({ fallbackGainDB: level }),
            hideSyncToastOnResume: true,
            setHideSyncToastOnResume: (value) => set({ hideSyncToastOnResume: value }),
            swipeLeftAction: 'add_last',
            setSwipeLeftAction: (action) => set({ swipeLeftAction: action }),
            swipeRightAction: 'add_next',
            setSwipeRightAction: (action) => set({ swipeRightAction: action }),
            libraryTabsOrder: DEFAULT_LIBRARY_TAB_ORDER,
            cloudWifiOnly: false,
            setCloudWifiOnly: (enabled) => set({ cloudWifiOnly: enabled }),
            setLibraryTabsOrder: (order) => set({ libraryTabsOrder: normalizeLibraryTabOrder(order) }),
            appTabsOrder: [...DEFAULT_APP_TAB_ORDER],
            setAppTabsOrder: (order) => set({ appTabsOrder: normalizeAppTabOrder(order) }),
            initialAppRoute: 'Inicio',
            setInitialAppRoute: (route) => set({ initialAppRoute: normalizeInitialAppTab(route) }),
            homeSectionsOrder: ['recent_media', 'stats', 'smart_playlists', 'recent_playlists', 'recently_added', 'most_played', 'top_rated_albums', 'explore', 'shuffle_button'],
            setHomeSectionsOrder: (order) => set({ homeSectionsOrder: order }),
            homeSectionsVersion: 2,
            setHomeSectionsVersion: (version) => set({ homeSectionsVersion: version }),
            homeSectionsVisibility: {
                recent_media: true,
                stats: true,
                smart_playlists: true,
                recent_playlists: true,
                recently_added: true,
                most_played: true,
                top_rated_albums: true,
                explore: true,
                shuffle_button: true,
            },
            setHomeSectionsVisibility: (visibility) => set({ homeSectionsVisibility: visibility }),
            showHomeGreeting: true,
            setShowHomeGreeting: (value) => set({ showHomeGreeting: value }),
            showGlobalShuffle: true,
            setShowGlobalShuffle: (value) => set((state) => ({
                showGlobalShuffle: value,
                homeSectionsVisibility: {
                    ...state.homeSectionsVisibility,
                    shuffle_button: value,
                },
            })),
            isCompactTags: true,
            setIsCompactTags: (value) => set({ isCompactTags: value }),
            artistImageDownloadMode: 'disabled',
            setArtistImageDownloadMode: (value) => set({ artistImageDownloadMode: value }),
            artistImageBackgroundDownload: false,
            albumCoverBackgroundDownload: false,
            setAlbumCoverBackgroundDownload: (value) => set({ albumCoverBackgroundDownload: value }),
            setArtistImageBackgroundDownload: (value) => set({ artistImageBackgroundDownload: value }),
            crossfadeSeconds: 0,
            setCrossfadeSeconds: value => set({ crossfadeSeconds: normalizeCrossfadeSeconds(value) }),
            isFadeEnabled: true,
            setIsFadeEnabled: (value) => set({ isFadeEnabled: value }),
            isKeepAwakeEnabled: false,
            setIsKeepAwakeEnabled: (value) => set({ isKeepAwakeEnabled: value }),
            isEqualizerEnabled: false,
            setIsEqualizerEnabled: (value) => set({ isEqualizerEnabled: value }),
            equalizerBands: [0, 0, 0, 0, 0, 0],
            setEqualizerBand: (index, levelMb) => set((state) => {
                const bands = [...state.equalizerBands];
                bands[index] = levelMb;
                return { equalizerBands: bands };
            }),
            setEqualizerBands: (bands) => set({ equalizerBands: bands }),
            bassBoostStrength: 0,
            setBassBoostStrength: (value) => set({ bassBoostStrength: value }),
            showPlayerVisualizer: false,
            setShowPlayerVisualizer: (value) => set({ showPlayerVisualizer: value }),
            playerVisualizerType: 'bars',
            setPlayerVisualizerType: (value) => set({ playerVisualizerType: value }),
            playerVisualizerCustomColor: DEFAULT_VISUALIZER_COLOR,
            setPlayerVisualizerCustomColor: (value) => set({ playerVisualizerCustomColor: normalizeOpaqueColor(value), playerVisualizerColorMode: 'custom' }),
            playerVisualizerColorMode: 'cover',
            setPlayerVisualizerColorMode: (value) => set({ playerVisualizerColorMode: value }),
            playerCoverStyle: 'cover',
            setPlayerCoverStyle: (value) => set({ playerCoverStyle: value }),
            showCassetteAlbumName: false,
            setShowCassetteAlbumName: (value) => set({ showCassetteAlbumName: value }),
            playerBackgroundStyle: 'cover',
            setPlayerBackgroundStyle: (value) => set({ playerBackgroundStyle: value }),
            showCanvas: true,
            setShowCanvas: (value) => set({ showCanvas: value }),
            showPlayerLyrics: true,
            setShowPlayerLyrics: (value) => set({ showPlayerLyrics: value }),
            discordRichPresenceEnabled: false,
            setDiscordRichPresenceEnabled: (enabled) => set({ discordRichPresenceEnabled: enabled }),
            userTier: 'USER',
            setUserTier: (tier) => set({ userTier: tier }),
            appIcon: 'DEFAULT',
            setAppIcon: (iconName) => set({ appIcon: normalizeAppIcon(iconName) }),
            statsCardTheme: 'default',
            setStatsCardTheme: (theme) => set({ statsCardTheme: theme }),
            localCastCustomColor: '#8B5CF6',
            localCastReplayGainEnabled: null,
            localCastHideRatings: false,
            localCastHideTags: false,
            setLocalCastHideRatings: hidden => set({ localCastHideRatings: hidden }),
            setLocalCastHideTags: hidden => set({ localCastHideTags: hidden }),
            setLocalCastReplayGainEnabled: enabled => set({ localCastReplayGainEnabled: enabled }),
            setLocalCastCustomColor: (color) => set({ localCastCustomColor: normalizeOpaqueColor(color), localCastTheme: 'custom' }),
            localCastTheme: 'default',
            setLocalCastTheme: (theme) => set({ localCastTheme: theme }),
            customAccentColor: null,
            setCustomAccentColor: (color) => set({ customAccentColor: color }),
            activeAppTheme: 'none',
            setActiveAppTheme: (theme) => set({ activeAppTheme: normalizeAppTheme(theme) }),
            hasOrphanedUpgrade: false,
            setHasOrphanedUpgrade: (val) => set({ hasOrphanedUpgrade: val }),
            excludedFolders: [],
            excludedSongs: [],
            excludeFolder: (folderPath) => set((state) => {
                if (state.excludedFolders.includes(folderPath)) return state;
                return { excludedFolders: [...state.excludedFolders, folderPath] };
            }),
            includeFolder: (folderPath) => set((state) => ({
                excludedFolders: state.excludedFolders.filter((f) => f !== folderPath),
            })),
            excludeSong: (songPath) => set((state) => {
                const songs = state.excludedSongs || [];
                if (songs.includes(songPath)) return state;
                return { excludedSongs: [...songs, songPath] };
            }),
            includeSong: (songPath) => set((state) => ({
                excludedSongs: (state.excludedSongs || []).filter((s) => s !== songPath),
            })),
            lastSeenVersion: null,
            setLastSeenVersion: (version) => set({ lastSeenVersion: version }),
            userAlias: null,
            setUserAlias: (alias) => set({ userAlias: alias }),
            userAvatarUri: null,
            setUserAvatarUri: (uri) => set({ userAvatarUri: uri }),
            forceWelcomeModal: false,
            setForceWelcomeModal: (value) => set({ forceWelcomeModal: value }),
            hasSeenWelcomeModal: false,
            setHasSeenWelcomeModal: (value) => set({ hasSeenWelcomeModal: value }),
            hasSeenLibraryTutorial: false,
            setHasSeenLibraryTutorial: (value) => set({ hasSeenLibraryTutorial: value }),
            hasSeenTagsTutorial: false,
            setHasSeenTagsTutorial: (value) => set({ hasSeenTagsTutorial: value }),
            hasSeenPlayerTutorial: false,
            setHasSeenPlayerTutorial: (value) => set({ hasSeenPlayerTutorial: value }),
            hasSeenSearchTutorial: false,
            setHasSeenSearchTutorial: (value) => set({ hasSeenSearchTutorial: value }),
            hasSeenActivityTutorial: false,
            setHasSeenActivityTutorial: (value) => set({ hasSeenActivityTutorial: value }),
            hasAskedNotificationPermission: false,
            setHasAskedNotificationPermission: (value) => set({ hasAskedNotificationPermission: value }),
            language: null,
            portugueseLanguageOffer: 'unseen',
            setPortugueseLanguageOffer: (status) => set({ portugueseLanguageOffer: status }),
            setLanguage: (lang) => {
                set({ language: lang, portugueseLanguageOffer: 'handled' });
                void i18n.changeLanguage(lang);
            },
            homeProfilePosition: 'left',
            setHomeProfilePosition: (position) => set({ homeProfilePosition: position }),
            shuffleOnQueueEnd: false,
        }),
        {
            name: 'mmplayer-settings',
            storage: createJSONStorage(() => AsyncStorage),
            onRehydrateStorage: () => (state) => {
                if (!state) return;

                const appIcon = normalizeAppIcon(state.appIcon);
                if (appIcon !== state.appIcon) state.setAppIcon(appIcon);
                initLanguage(state);
                initTheme(state);
                initAppTabs(state);
                initHomeSections(state);
                initNotifications(state);
                void import('./useMultipleQueuesStore').then(({ migrateQueueShuffleOnEnd }) => migrateQueueShuffleOnEnd(state.shuffleOnQueueEnd)).catch(() => {});
            }
        }
    )
);

