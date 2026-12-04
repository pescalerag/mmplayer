import React from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useTranslation } from 'react-i18next';
import type { useAppTheme } from '@/hooks/useAppTheme';
import { Radii, Spacing, Typography } from '@/theme/theme';
import enableApi from '../../assets/images/cloud-guide/enable-api.webp';
import createKey from '../../assets/images/cloud-guide/create-key.webp';
import connectDrive from '../../assets/images/cloud-guide/connect-drive.webp';
import connectServer from '../../assets/images/cloud-guide/connect-server.webp';

const startServer = `$env:MMPLAYER_SERVER_TOKEN = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
$env:MMPLAYER_SERVER_TOKEN
npm run server`;
const serverCommands = String.raw`$env:MMPLAYER_SERVER_ROOT = 'C:\Music'
${startServer}`;
const driveServerCommands = `$env:MMPLAYER_SERVER_DRIVE_URL = Read-Host 'Drive URL'
$env:MMPLAYER_SERVER_DRIVE_API_KEY = Read-Host 'Drive API key'
${startServer}`;

interface GuideStep {
    id: string;
    screenshot?: { source: typeof enableApi; ratio: number };
    link?: { label: string; url: string };
    command?: string;
}

const guides: { id: string; steps: GuideStep[] }[] = [
    {
        id: 'drive',
        steps: [
            { id: 'share' },
            { id: 'enable', screenshot: { source: enableApi, ratio: 440 / 52 },
                link: { label: 'console', url: 'https://console.cloud.google.com/apis/library/drive.googleapis.com' } },
            { id: 'key', screenshot: { source: createKey, ratio: 812 / 182 },
                link: { label: 'credits', url: 'https://codelabs.developers.google.com/call-apis-from-a-google-cloud-project' } },
            { id: 'drive', screenshot: { source: connectDrive, ratio: 600 / 366 } },
        ],
    },
    {
        id: 'server',
        steps: [
            { id: 'prepare', command: serverCommands },
            { id: 'source', command: driveServerCommands },
            { id: 'network', link: { label: 'proxy', url: 'https://caddyserver.com/docs/quick-starts/reverse-proxy' } },
            { id: 'server', screenshot: { source: connectServer, ratio: 600 / 366 } },
        ],
    },
];

export default function CloudSetupGuide({ colors }: Readonly<{ colors: ReturnType<typeof useAppTheme>['colors'] }>) {
    const { t } = useTranslation();
    const heading = { color: colors.text };
    const body = { color: colors.textSecondary };

    return (
        <>
            <Text accessibilityRole="header" style={[Typography.subtitle, heading]}>{t('cloud.setup_guide')}</Text>
            <Text style={[Typography.default, body]}>{t('cloud.guide.intro')}</Text>
            {guides.map(guide => (
                <View key={guide.id} testID={`cloud-guide-${guide.id}`} style={[styles.section, { borderColor: colors.border }]}>
                    <Text accessibilityRole="header" style={[Typography.subtitle, heading]}>{t(`cloud.${guide.id}_setup`)}</Text>
                    {guide.steps.map(({ id, command, screenshot, link }) => (
                        <View key={id} style={styles.step}>
                            <Text accessibilityRole="header" style={[Typography.defaultSemiBold, heading]}>{t(`cloud.guide.${id}_title`)}</Text>
                            <Text style={[Typography.default, body]}>{t(`cloud.guide.${id}`)}</Text>
                            {command && <Text selectable style={[styles.command, heading, { backgroundColor: colors.inputBackground }]}>
                                {command}
                            </Text>}
                            {screenshot && <Image source={screenshot.source} contentFit="contain" accessible
                                accessibilityLabel={t(`cloud.guide.${id}_title`)} testID={`cloud-guide-shot-${id}`}
                                style={[styles.screenshot, { aspectRatio: screenshot.ratio }]} />}
                            {link && <Text accessibilityRole="link" style={[Typography.default, styles.link, { color: colors.accent }]}
                                onPress={() => Linking.openURL(link.url)}>{t(`cloud.guide.${link.label}`)}</Text>}
                        </View>
                    ))}
                </View>
            ))}
        </>
    );
}

const styles = StyleSheet.create({
    section: { borderTopWidth: 1, paddingTop: Spacing.md, gap: Spacing.md },
    step: { gap: Spacing.xs },
    screenshot: { width: '100%', borderRadius: Radii.md, overflow: 'hidden' },
    command: { ...Typography.default, padding: Spacing.sm, borderRadius: Radii.md },
    link: { alignSelf: 'flex-start', textDecorationLine: 'underline', paddingVertical: Spacing.xs },
});
