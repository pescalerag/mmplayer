import type { TFunction } from 'i18next';
import { Alert } from 'react-native';
import type Track from '../../database/models/Track';
import { LyricsService } from '../../services/LyricsService';
import { LyricsApiError } from '../../services/lyricsRequests';

export function getLyricsSearchErrorMessage(t: TFunction, error: unknown): string {
    if (!(error instanceof LyricsApiError)) return t('lyrics.search_error');
    return error.status === undefined
        ? t('lyrics.search_api_unavailable')
        : t('lyrics.search_api_http_error', { status: error.status });
}

export async function searchLyricsWithFeedback(track: Track, t: TFunction, options?: {
    onStart?: () => void;
    onFound?: (lyrics: string) => void;
}) {
    if (LyricsService.isFetching()) {
        Alert.alert(t('actions.warning'), t('lyrics.search_in_progress'));
        return;
    }

    options?.onStart?.();
    try {
        const lyrics = await LyricsService.fetchLyrics(track, true);
        if (lyrics) {
            options?.onFound?.(lyrics);
            Alert.alert(t('actions.success'), t('lyrics.search_success'));
        } else {
            Alert.alert(t('actions.error'), t('lyrics.search_not_found'));
        }
    } catch (error) {
        Alert.alert(t('actions.error'), getLyricsSearchErrorMessage(t, error));
    }
}
