import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import DraggableFlatList, { RenderItemParams } from 'react-native-draggable-flatlist';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Ionicons } from '@expo/vector-icons';
import { useSheetProps } from '@/hooks/useSheetProps';
import { useSettingsStore } from '../../store/useSettingsStore';
import { LIBRARY_TABS } from '../../../packages/core/src/appTabs';
import { saveSettingsAndRestart } from '../../utils/restartHelper';
import { DraggableTabItem } from '@/components/common/DraggableTabItem';
import { useAppTheme } from '@/hooks/useAppTheme';

type LibraryTab = typeof LIBRARY_TABS[number];

export default function LibraryTabsOrderSheet() {
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const { height } = useWindowDimensions();
  const { close: closeSheet } = useSheetProps('library-tabs-order');
  const { libraryTabsOrder } = useSettingsStore();

  const [data, setData] = useState<LibraryTab[]>([...LIBRARY_TABS]);
  const [isRestarting, setIsRestarting] = useState(false);

  // Sync initially
  useEffect(() => {
    setData(libraryTabsOrder.flatMap(id => LIBRARY_TABS.filter(tab => tab.id === id)));
  }, [libraryTabsOrder]);

  const onDragEnd = ({ data }: { data: LibraryTab[] }) => {
    setData(data);
  };

  const handleConfirmAndRestart = async () => {
    if (isRestarting) return;
    setIsRestarting(true);

    await saveSettingsAndRestart({
      libraryTabsOrder: data.map(t => t.id)
    });

    closeSheet();
  };

  const renderItem = ({ item, drag, isActive }: RenderItemParams<LibraryTab>) => {
    return (
      <DraggableTabItem
        icon={item.icon}
        label={t(item.labelKey)}
        drag={drag}
        isActive={isActive}
      />
    );
  };

  return (
    <View style={[styles.container, { height: Math.min(height * 0.7, 520) }]}>
      <View style={styles.header}>
        <Text style={styles.title}>{t('settings.library_tabs_title') || 'Pestañas de la biblioteca'}</Text>
        <Text style={styles.subtitle}>{t('settings.library_tabs_subtitle') || 'Personaliza la biblioteca'}</Text>
      </View>

      <Text style={styles.sectionTitle}>
        {t('settings.drag_to_reorder_library_tabs') || 'Orden de las pestañas (Mantén presionado para mover)'}
      </Text>

      <GestureHandlerRootView style={styles.list}>
        <DraggableFlatList
          data={data}
          containerStyle={styles.list}
          onDragEnd={onDragEnd}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        />
      </GestureHandlerRootView>

      <View style={styles.footer}>
        <TouchableOpacity
          accessibilityRole="button"
          style={[styles.confirmButton, { backgroundColor: colors.accent }, isRestarting && { opacity: 0.7 }]}
          onPress={handleConfirmAndRestart}
          disabled={isRestarting}
        >
          {isRestarting ? (
            <ActivityIndicator size="small" color={colors.onAccent} style={{ marginRight: 8 }} />
          ) : (
            <Ionicons name="refresh" size={20} color={colors.onAccent} style={{ marginRight: 8 }} />
          )}
          <Text style={[styles.confirmButtonText, { color: colors.onAccent }]}>
            {isRestarting
              ? (t('settings.restarting') || 'Reiniciando...')
              : (t('settings.confirm_restart') || 'Confirmar y Reiniciar')}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    flexShrink: 1,
  },
  header: {
    paddingBottom: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#1A1A1A',
  },
  title: {
    fontSize: 20,
    fontFamily: 'Montserrat',
    fontWeight: '800',
    color: '#FFFFFF',
  },
  subtitle: {
    fontSize: 14,
    fontFamily: 'Montserrat',
    fontWeight: '700',
    color: '#CCCCCC',
    marginTop: 6,
  },
  sectionTitle: {
    fontSize: 14,
    fontFamily: 'Montserrat',
    fontWeight: '700',
    color: '#B3B3B3',
    marginVertical: 12,
  },
  list: {
    flex: 1,
    minHeight: 0,
  },
  listContent: {
    paddingTop: 10,
    paddingBottom: 40,
  },
  footer: {
    flexShrink: 0,
    paddingTop: 10,
  },
  confirmButton: {
    backgroundColor: '#8B5CF6',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 16,
  },
  confirmButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontFamily: 'Montserrat',
    fontWeight: '800',
  }
});
