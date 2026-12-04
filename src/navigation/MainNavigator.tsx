import { createTabListener } from './tabNavigation';
import { Ionicons } from "@expo/vector-icons";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { getFocusedRouteNameFromRoute, useNavigationState } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect } from "react";
import { Animated, Pressable, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import GlobalSyncIndicator from '@/components/common/GlobalSyncIndicator';
import { subscribeApplicationLifecycle } from "../services/AppLifecycleService";
import { CloudLibraryService } from '@/services/CloudLibraryService';
import { useSettingsStore } from "../store/useSettingsStore";
import { usePlayerStore } from "../store/usePlayerStore";

import { useAppTheme } from '../hooks/useAppTheme';

import MiniPlayer from '@/components/player/MiniPlayer';
import { useCastStore } from "../store/useCastStore";
import { openLocalCast } from "../store/useUIStore";
import { useTranslation } from "react-i18next";
import DebugHistoryScreen from "../screens/settings/DebugHistoryScreen";
import TagsNavigator from "./TagsNavigator";
import HomeNavigator from "./HomeNavigator";
import LibraryNavigator from "./LibraryNavigator";
import PlayerNavigator from "./PlayerNavigator";
import SearchNavigator from "./SearchNavigator";
import ActivityNavigator from "./ActivityNavigator";
import ActivityShareScreen from "../screens/activity/ActivityShareScreen";
import SongShareScreen from "../screens/player/SongShareScreen";
import LyricsShareScreen from "../screens/player/LyricsShareScreen";
import { RootStackParamList } from "./types";
import MultiSelectActionBar from '@/components/common/MultiSelectActionBar';
import TimestampsEditorScreen from '../screens/player/TimestampsEditorScreen';
import { APP_TABS, type AppTabType } from '../../packages/core/src/appTabs';

const Tab = createBottomTabNavigator();
const RootStack = createNativeStackNavigator<RootStackParamList>();

// --- BANNER DE CASTEO ---
const CastingBanner = () => {
  const isLocalCastActive = useCastStore(state => state.isLocalCastActive);
  const isChromecastConnected = useCastStore(state => state.isChromecastConnected);
  const connectedDeviceName = useCastStore(state => state.connectedDeviceName);
  const isCasting = isLocalCastActive || isChromecastConnected;

  const openCastSheet = openLocalCast;
  const { t } = useTranslation();
  const { colors } = useAppTheme();
  const opacity = React.useRef(new Animated.Value(0)).current;
  const translateY = React.useRef(new Animated.Value(12)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: isCasting ? 1 : 0,
        duration: 280,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: isCasting ? 0 : 12,
        duration: 280,
        useNativeDriver: true,
      }),
    ]).start();
  }, [isCasting]);

  if (!isCasting) return null;

  return (
    <Animated.View style={[castBannerStyles.wrapper, { opacity, transform: [{ translateY }] }]}>
      <TouchableOpacity
        style={[castBannerStyles.banner, { borderColor: colors.accentAlpha40, backgroundColor: colors.cardBackground }]}
        onPress={openCastSheet}
        activeOpacity={0.8}
      >
        {/* Dot de estado activo */}
        <View style={[castBannerStyles.dot, { backgroundColor: colors.accentLight }]} />
        <Ionicons name={isChromecastConnected ? "tv" : "desktop"} size={13} color="#fff" style={{ marginRight: 5 }} />
        <Text style={[castBannerStyles.label, { color: '#FFFFFF' }]}>
          {isChromecastConnected
            ? t('cast.chromecast_connected_to', { device: connectedDeviceName || 'Chromecast' })
            : t('cast.banner_label')}
        </Text>
      </TouchableOpacity>
    </Animated.View>
  );
};

const castBannerStyles = StyleSheet.create({
  wrapper: {
    width: '100%',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(20, 20, 20, 0.92)',
    borderWidth: 1,
    borderColor: 'rgba(139, 92, 246, 0.4)',
    borderRadius: 20,
    paddingHorizontal: 12,
    paddingVertical: 6,
    gap: 4,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#DDD6FE',
    marginRight: 4,
  },
  label: {
    color: '#fff',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  tapHint: {
    color: 'rgba(255,255,255,0.45)',
    fontSize: 10,
    marginLeft: 6,
  },
});

const tabScreens = {
  Inicio: HomeNavigator,
  Biblioteca: LibraryNavigator,
  Buscar: SearchNavigator,
  Etiquetas: TagsNavigator,
  Actividad: ActivityNavigator,
} satisfies Record<AppTabType, React.ComponentType>;

const tabPresentation = Object.fromEntries(APP_TABS.map(tab => [
  tab.id,
  {
    labelKey: tab.labelKey,
    icon: ({ color, focused }: { color: string; focused: boolean }) => (
      <Ionicons name={focused ? tab.icon : `${tab.icon}-outline`} size={32} color={color} />
    ),
  },
]));

const TabBarBackground = () => {
  const { gradients } = useAppTheme();
  return <LinearGradient colors={gradients.navigation} locations={[0, 0.2, 0.45, 0.75, 1]} style={StyleSheet.absoluteFill} />;
};

function MainTabs() {
  const insets = useSafeAreaInsets();
  const showMiniPlayer = useNavigationState<RootStackParamList, boolean>(state => {
    const route = state.routes[state.index];
    if (route.name === "Main") return true;
    if (route.name !== "Player") return false;
    // Keep the bar behind PlayerHome while its transparent modal slides.
    const playerScreen = getFocusedRouteNameFromRoute(route);
    return playerScreen === undefined || playerScreen === "PlayerHome";
  });
  const appTabsOrder = useSettingsStore(state => state.appTabsOrder);
  const initialAppRoute = useSettingsStore(state => state.initialAppRoute);
  const { colors } = useAppTheme();
  const { t } = useTranslation();
  const activeTrack = usePlayerStore(state => state.activeTrack);


  const screenOptions = React.useMemo(
    () => ({
      tabBarShowLabel: false,
      tabBarActiveTintColor: colors.tabIconSelected,
      tabBarInactiveTintColor: colors.tabIconDefault,
      tabBarStyle: {
        borderTopWidth: 0,
        backgroundColor: "transparent",
        elevation: 0,
        position: "absolute" as const,
        height: 60 + insets.bottom,
      },
      tabBarIconStyle: {
        width: 40,
        height: 40,
      },
      tabBarBackground: TabBarBackground,
      headerShown: false,
      popToTopOnBlur: true,
    }),
    [insets, colors],
  );

  return (
    <View style={{ flex: 1 }}>
      <Tab.Navigator screenOptions={screenOptions} initialRouteName={initialAppRoute}>
        {appTabsOrder.map(tab => (
          <Tab.Screen
            key={tab}
            name={tab}
            component={tabScreens[tab]}
            options={{ tabBarIcon: tabPresentation[tab].icon, tabBarAccessibilityLabel: t(tabPresentation[tab].labelKey) }}
            listeners={({ navigation, route }) => createTabListener(navigation, route)}
          />
        ))}
      </Tab.Navigator>

      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          bottom: 60 + insets.bottom,
          left: 0,
          right: 0,
          zIndex: 100,
        }}
      >
        <View style={{ paddingHorizontal: 12 }} pointerEvents="box-none">
          <CastingBanner />
          {showMiniPlayer && <MiniPlayer />}
        </View>
        {showMiniPlayer && Boolean(activeTrack) && (
          <Pressable
            android_disableSound={true}
            onStartShouldSetResponder={() => true}
            style={{ height: 12, width: "100%" }}
            onPress={(e) => {
              e?.stopPropagation?.();
            }}
          />
        )}
      </View>

      <MultiSelectActionBar />
    </View>
  );
}

export default function MainNavigator() {
  const { colors } = useAppTheme();

  useEffect(subscribeApplicationLifecycle, []);
  useEffect(CloudLibraryService.watchSources, []);

  return (
    <View collapsable={false} style={{ flex: 1, backgroundColor: colors.background }}>
      <GlobalSyncIndicator />
      <RootStack.Navigator screenOptions={{ headerShown: false, freezeOnBlur: false, contentStyle: { backgroundColor: colors.background } }}>
        <RootStack.Screen name="Main" component={MainTabs} />
        <RootStack.Screen name="TimestampsEditor" component={TimestampsEditorScreen} getId={({ params }) => params.trackId} options={{ animation: 'slide_from_right' }} />
        <RootStack.Screen
          name="Player"
          component={PlayerNavigator}
          options={{
            presentation: "transparentModal",
            animation: "slide_from_bottom",
            contentStyle: { backgroundColor: 'transparent' },
          }}
        />
        <RootStack.Screen
          name="DebugHistory"
          component={DebugHistoryScreen}
          options={{
            animation: "slide_from_right",
          }}
        />
        <RootStack.Screen
          name="ShareStats"
          component={ActivityShareScreen}
          options={{
            presentation: "fullScreenModal",
            animation: "slide_from_bottom",
          }}
        />
        <RootStack.Screen
          name="ShareSong"
          component={SongShareScreen}
          options={{
            presentation: "fullScreenModal",
            animation: "slide_from_bottom",
          }}
        />
        <RootStack.Screen
          name="ShareLyrics"
          component={LyricsShareScreen}
          options={{
            presentation: "fullScreenModal",
            animation: "slide_from_bottom",
          }}
        />
      </RootStack.Navigator>
    </View>
  );
}
