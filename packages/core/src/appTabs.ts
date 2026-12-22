export const APP_TABS = [
    { id: 'Inicio', labelKey: 'navigation.home', icon: 'home', desktopSection: 'home' },
    { id: 'Biblioteca', labelKey: 'navigation.library', icon: 'library', desktopSection: 'library' },
    { id: 'Buscar', labelKey: 'navigation.search', icon: 'search', desktopSection: 'search' },
    { id: 'Etiquetas', labelKey: 'navigation.tags', icon: 'pricetags', desktopSection: 'tags' },
    { id: 'Actividad', labelKey: 'navigation.activity', icon: 'stats-chart', desktopSection: 'stats' },
] as const;

export type AppTabType = typeof APP_TABS[number]['id'];
export const DEFAULT_APP_TAB_ORDER = APP_TABS.map(tab => tab.id);

function appTabId(value: unknown): AppTabType | undefined {
    const current = value === 'Configuración' ? 'Actividad' : value;
    return APP_TABS.find(tab => tab.id === current)?.id;
}

export function normalizeAppTabOrder(value: unknown): AppTabType[] {
    const order = new Set<AppTabType>();
    if (Array.isArray(value)) {
        for (const entry of value) {
            const id = appTabId(entry);
            if (id) order.add(id);
        }
    }
    for (const id of DEFAULT_APP_TAB_ORDER) order.add(id);
    return [...order];
}

export function normalizeInitialAppTab(value: unknown): AppTabType {
    if (value === 'Nube') return 'Biblioteca';
    return appTabId(value) ?? 'Inicio';
}

export const LIBRARY_TABS = [
    { id: 'albums', labelKey: 'library.albums', icon: 'albums' },
    { id: 'playlists', labelKey: 'library.playlists', icon: 'list' },
    { id: 'artists', labelKey: 'library.artists', icon: 'people' },
    { id: 'folders', labelKey: 'library.folders', icon: 'folder' },
    { id: 'tracks', labelKey: 'library.songs', icon: 'musical-notes' },
    { id: 'cloud', labelKey: 'navigation.cloud', icon: 'cloud' },
] as const;

export type LibraryTabType = typeof LIBRARY_TABS[number]['id'];
export const DEFAULT_LIBRARY_TAB_ORDER = LIBRARY_TABS.map(tab => tab.id);

export function normalizeLibraryTabOrder(value: unknown): LibraryTabType[] {
    const saved = Array.isArray(value)
        ? value.filter((tab): tab is LibraryTabType => DEFAULT_LIBRARY_TAB_ORDER.includes(tab))
        : [];
    return [...new Set([...saved, ...DEFAULT_LIBRARY_TAB_ORDER])];
}
