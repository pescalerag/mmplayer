import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { useAppTheme } from '@/hooks/useAppTheme';
import { CloudLibraryService } from '@/services/CloudLibraryService';
import { useCloudAvailability } from '@/store/useCloudAvailability';
import { useSettingsStore } from '@/store/useSettingsStore';
import { Radii, Spacing, Typography } from '@/theme/theme';
import type { CloudProvider } from '../../../packages/core/src/cloudLibrary';
import CloudSetupGuide from './CloudSetupGuide';

type Source = Awaited<ReturnType<typeof CloudLibraryService.addSource>>;
type Status = { key: string; count?: number };
type ThemeColors = ReturnType<typeof useAppTheme>['colors'];

const providers = [
    { id: 'server', label: 'cloud.server_setup', icon: 'server-outline' },
    { id: 'drive', label: 'cloud.drive_setup', icon: 'logo-google' },
] as const;

interface CloudActionProps {
    readonly label: string;
    readonly icon: React.ComponentProps<typeof Ionicons>['name'];
    readonly colors: ThemeColors;
    readonly onPress: () => void;
    readonly disabled: boolean;
    readonly selected?: boolean;
    readonly variant?: 'primary' | 'destructive';
}

function CloudAction({ label, icon, colors, onPress, disabled, selected, variant }: CloudActionProps) {
    const primary = variant === 'primary';
    const color = primary ? colors.onAccent : selected ? colors.accent : variant === 'destructive' ? colors.heartIcon : colors.text;
    const backgroundColor = primary ? colors.accent : selected ? colors.accentAlpha15 : colors.overlayAlpha05;
    const borderColor = primary || selected ? colors.accent : colors.border;

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            aria-selected={selected}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => [
                styles.action,
                primary && styles.primaryAction,
                selected !== undefined && styles.providerAction,
                { backgroundColor, borderColor, opacity: disabled ? 0.5 : pressed ? 0.75 : 1 },
            ]}
        >
            <Ionicons name={icon} size={18} color={color} accessible={false} />
            <Text style={[styles.actionLabel, { color }]}>{label}</Text>
        </Pressable>
    );
}

const serviceErrors = new Set([
    'cloud.invalid_url',
    'cloud.invalid_drive_url',
    'cloud.invalid_token',
    'cloud.access_denied',
    'cloud.server_error',
    'cloud.invalid_catalog',
    'cloud.connection_failed',
    'cloud.catalog_changed',
    'cloud.rate_limited',
    'cloud.refresh_cancelled',
    'cloud.wifi_required',
]);

function errorKey(error: unknown, fallback: string) {
    return error instanceof Error && serviceErrors.has(error.message) ? error.message : fallback;
}

export default function CloudLibrarySection({ topOffset, bottomOffset }: Readonly<{ topOffset: number; bottomOffset: number }>) {
    const { t } = useTranslation();
    const { colors } = useAppTheme();
    const [sources, setSources] = useState<Source[]>([]);
    const availability = useCloudAvailability();
    const cloudWifiOnly = useSettingsStore(state => state.cloudWifiOnly);
    const setCloudWifiOnly = useSettingsStore(state => state.setCloudWifiOnly);
    const [url, setUrl] = useState('');
    const [provider, setProvider] = useState<CloudProvider>('server');
    const [token, setToken] = useState('');
    const [busy, setBusy] = useState(true);
    const [status, setStatus] = useState<Status>();
    const [progress, setProgress] = useState<number>();
    const refreshAbort = useRef<AbortController | null>(null);
    const tokenInput = useRef<TextInput>(null);
    const canConnect = !busy && Boolean(url.trim() && token.trim());
    const addressLabel = provider === 'drive' ? 'cloud.drive_url' : 'cloud.server_url';
    const credentialLabel = provider === 'drive' ? 'cloud.drive_key' : 'cloud.token';
    const surface = { backgroundColor: colors.cardBackground, borderColor: colors.border };
    const inputColors = { backgroundColor: colors.inputBackground, borderColor: colors.border, color: colors.text };
    const secondaryText = { color: colors.textSecondary };

    useEffect(() => {
        let mounted = true;
        void CloudLibraryService.listSources()
            .then(result => { if (mounted) setSources(result); })
            .catch(() => { if (mounted) setStatus({ key: 'cloud.load_error' }); })
            .finally(() => { if (mounted) setBusy(false); });
        return () => { mounted = false; };
    }, []);

    const run = async (operation: () => Promise<void>, fallback: string) => {
        setBusy(true);
        setStatus(undefined);
        try {
            await operation();
        } catch (error) {
            setStatus({ key: errorKey(error, fallback) });
        } finally {
            setBusy(false);
        }
    };

    const refresh = async (id: string) => {
        const abort = new AbortController();
        refreshAbort.current = abort;
        setProgress(0);
        try {
            const count = await CloudLibraryService.refreshSource(id, { signal: abort.signal, onProgress: setProgress });
            setStatus({ key: 'cloud.refresh_complete', count });
        } finally {
            refreshAbort.current = null;
            setProgress(undefined);
        }
    };

    const add = async () => {
        const source = await CloudLibraryService.addSource(url.trim(), token.trim(), provider);
        setSources(await CloudLibraryService.listSources());
        setUrl('');
        setToken('');
        try {
            await refresh(source.id);
        } catch (error) {
            setStatus({ key: errorKey(error, 'cloud.refresh_error') });
        }
    };

    const confirmRemoval = (source: Source, removeSource: boolean) => {
        const label = removeSource ? 'cloud.remove_source' : 'cloud.remove_music';
        Alert.alert(t(label), t('cloud.remove_confirm', { name: source.label }), [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t(label), style: 'destructive', onPress: () => void run(async () => {
                const remove = removeSource ? CloudLibraryService.removeSource : CloudLibraryService.removeSourceMusic;
                await remove(source.id);
                setSources(await CloudLibraryService.listSources());
            }, 'cloud.remove_error') },
        ]);
    };

    return (
        <ScrollView
            contentContainerStyle={[styles.content, { paddingTop: topOffset, paddingBottom: bottomOffset + Spacing.md }]}
            keyboardShouldPersistTaps="handled"
            testID="cloud-screen"
        >
            <View style={[styles.card, surface]}>
                <View style={styles.actions}>
                    {providers.map(option => (
                        <CloudAction key={option.id} label={t(option.label)} icon={option.icon} colors={colors}
                            selected={provider === option.id} disabled={busy}
                            onPress={() => {
                                setProvider(option.id);
                                setUrl('');
                                setToken('');
                            }} />
                    ))}
                </View>
                <Text style={[Typography.default, secondaryText]}>{t(provider === 'drive' ? 'cloud.drive_help' : 'cloud.server_help')}</Text>
                <View style={styles.field}>
                    <Text style={[styles.actionLabel, { color: colors.text }]}>{t(addressLabel)}</Text>
                    <TextInput accessibilityLabel={t(addressLabel)} autoCapitalize="none" autoCorrect={false}
                        editable={!busy} keyboardType="url" style={[styles.input, inputColors]} value={url} onChangeText={setUrl} />
                </View>
                <View style={styles.field}>
                    <Text style={[styles.actionLabel, { color: colors.text }]}>{t(credentialLabel)}</Text>
                    <TextInput ref={tokenInput} accessibilityLabel={t(credentialLabel)} autoCapitalize="none" autoCorrect={false}
                        editable={!busy} secureTextEntry style={[styles.input, inputColors]} value={token} onChangeText={setToken} />
                </View>
                <CloudAction label={t('cloud.connect')} icon="link-outline" colors={colors} variant="primary"
                    disabled={!canConnect} onPress={() => void run(add, 'cloud.connect_error')} />
            </View>
            {busy && <ActivityIndicator accessibilityLabel={t('cloud.working')} color={colors.accent} />}
            {progress !== undefined && (
                <View style={[styles.card, surface]}>
                    <Text accessibilityLiveRegion="polite" style={[Typography.default, { color: colors.text }]}>
                        {t('cloud.refresh_progress', { count: progress })}
                    </Text>
                    <CloudAction label={t('common.cancel')} icon="close-outline" colors={colors}
                        disabled={false} onPress={() => refreshAbort.current?.abort()} />
                </View>
            )}
            {status && <Text accessibilityLiveRegion="polite" style={[styles.card, surface, Typography.default, { color: colors.text }]}>
                {t(status.key, { count: status.count })}
            </Text>}
            {sources.map(source => (
                <View key={source.id} style={[styles.card, surface]}>
                    <View style={styles.sourceHeader}>
                        <View style={[styles.sourceIcon, { backgroundColor: colors.accentAlpha15 }]}>
                            <Ionicons name={source.provider === 'drive' ? 'logo-google' : 'server-outline'} size={20} color={colors.accent} accessible={false} />
                        </View>
                        <View style={styles.sourceText}>
                            <Text style={[Typography.subtitle, { color: colors.text }]}>{source.label}</Text>
                            <Text style={[Typography.default, secondaryText]}>{t(source.connected
                                ? (availability[source.id] === false ? 'cloud.unreachable' : 'cloud.connected')
                                : 'cloud.disconnected')}</Text>
                        </View>
                    </View>
                    <View style={styles.actions}>
                        {source.connected ? (
                            <>
                                <CloudAction label={t('cloud.refresh')} icon="refresh-outline" colors={colors} disabled={busy}
                                    onPress={() => void run(() => refresh(source.id), 'cloud.refresh_error')} />
                                <CloudAction label={t('cloud.disconnect')} icon="unlink-outline" colors={colors} disabled={busy}
                                    onPress={() => void run(async () => {
                                        await CloudLibraryService.disconnectSource(source.id);
                                        setSources(await CloudLibraryService.listSources());
                                    }, 'cloud.disconnect_error')} />
                            </>
                        ) : (
                            <CloudAction label={t('cloud.reconnect')} icon="link-outline" colors={colors} disabled={busy}
                                onPress={() => {
                                    setUrl(source.url);
                                    setProvider(source.provider ?? 'server');
                                    setToken('');
                                    tokenInput.current?.focus();
                                }} />
                        )}
                    </View>
                    <View style={[styles.actions, styles.sourceMaintenance, { borderColor: colors.border }]}>
                        <CloudAction label={t('cloud.remove_music')} icon="musical-notes-outline" colors={colors} variant="destructive"
                            disabled={busy} onPress={() => confirmRemoval(source, false)} />
                        <CloudAction label={t('cloud.remove_source')} icon="trash-outline" colors={colors} variant="destructive"
                            disabled={busy} onPress={() => confirmRemoval(source, true)} />
                    </View>
                </View>
            ))}
            {Platform.OS === 'android' && (
                <View style={[styles.card, surface]}>
                    <View style={styles.sourceHeader}>
                        <Text style={[styles.sourceText, Typography.defaultSemiBold, { color: colors.text }]}>{t('cloud.wifi_only')}</Text>
                        <Switch value={cloudWifiOnly} onValueChange={setCloudWifiOnly} accessibilityLabel={t('cloud.wifi_only')}
                            trackColor={{ false: colors.border, true: colors.accent }} />
                    </View>
                    <Text style={[Typography.default, secondaryText]}>{t('cloud.wifi_help')}</Text>
                </View>
            )}
            <View style={[styles.card, surface]}>
                <CloudSetupGuide colors={colors} />
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    content: { paddingHorizontal: Spacing.md, gap: Spacing.md },
    card: { alignSelf: 'center', width: '100%', maxWidth: 600, borderRadius: Radii.lg, borderWidth: 1, padding: Spacing.md, gap: Spacing.md },
    field: { gap: Spacing.xs },
    input: { ...Typography.default, borderWidth: 1, borderRadius: Radii.lg, paddingHorizontal: Spacing.md, minHeight: 48 },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
    action: {
        minHeight: 48, maxWidth: '100%', borderRadius: Radii.lg, borderWidth: 1,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
        paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, gap: Spacing.sm,
    },
    primaryAction: { alignSelf: 'stretch' },
    providerAction: { flexGrow: 1, borderRadius: Radii.full },
    actionLabel: { ...Typography.defaultSemiBold, fontSize: Typography.default.fontSize, flexShrink: 1 },
    sourceHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
    sourceIcon: { width: 40, height: 40, borderRadius: Radii.full, justifyContent: 'center', alignItems: 'center' },
    sourceText: { flex: 1 },
    sourceMaintenance: { borderTopWidth: 1, paddingTop: Spacing.md },
});
