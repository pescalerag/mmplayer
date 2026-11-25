import React from 'react';
import { ActivityHighlightsTab } from './ActivityHighlightsTab';
import { ActivityRankedList } from './ActivityRankedList';
import { ActivityEmptyState } from './ActivityEmptyState';
import { ActivityChartsTab } from './charts/ActivityChartsTab';
import { Period } from '../../screens/activity/utils/activityDateUtils';
import {
  ActivityOption,
  DisplayStats,
  DetailedStats,
  Metric,
  SmartListItem,
} from '../../screens/activity/utils/activityStatUtils';

interface ActivityTabContentProps {
  readonly period: Period;
  readonly from: Date | null;
  readonly to: Date;
  readonly chartsRefreshKey: number;
  readonly activeOption: ActivityOption;
  readonly sectionLabel: string;
  readonly stats: DisplayStats;
  readonly artistStatLabel: string;
  readonly albumStatLabel: string;
  readonly songStatLabel: string;
  readonly onArtistPress: () => void;
  readonly onAlbumPress: () => void;
  readonly onSongPress: () => void;
  readonly visibleSmartLists: readonly SmartListItem[];
  readonly onSmartListPress: (id: string) => void;
  readonly smartListsRef: React.RefObject<any>;
  readonly smartListsLayout: React.RefObject<any>;
  readonly detailedStats: DetailedStats;
  readonly metric: Metric;
  readonly playTrackById: (id: string) => void;
  readonly onAlbumSelect: (id: string) => void;
  readonly onArtistSelect: (id: string) => void;
  readonly onTagSelect: (id: string) => void;
}

export function ActivityTabContent({
  period,
  from,
  to,
  chartsRefreshKey,
  activeOption,
  sectionLabel,
  stats,
  artistStatLabel,
  albumStatLabel,
  songStatLabel,
  onArtistPress,
  onAlbumPress,
  onSongPress,
  visibleSmartLists,
  onSmartListPress,
  smartListsRef,
  smartListsLayout,
  detailedStats,
  metric,
  playTrackById,
  onAlbumSelect,
  onArtistSelect,
  onTagSelect,
}: ActivityTabContentProps) {
  if (activeOption === 'charts') {
    return <ActivityChartsTab period={period} from={from} to={to} metric={metric} refreshKey={chartsRefreshKey} />;
  }
  if (activeOption === 'highlights') {
    return (
      <ActivityHighlightsTab
        sectionLabel={sectionLabel}
        stats={stats}
        artistStatLabel={artistStatLabel}
        albumStatLabel={albumStatLabel}
        songStatLabel={songStatLabel}
        onArtistPress={onArtistPress}
        onAlbumPress={onAlbumPress}
        onSongPress={onSongPress}
        visibleSmartLists={visibleSmartLists}
        onSmartListPress={onSmartListPress}
        smartListsRef={smartListsRef}
        smartListsLayout={smartListsLayout}
      />
    );
  }

  if (activeOption === 'songs') {
    return (
      <ActivityRankedList
        items={detailedStats.topSongs}
        type="songs"
        metric={metric}
        onItemPress={playTrackById}
      />
    );
  }

  if (activeOption === 'albums') {
    return (
      <ActivityRankedList
        items={detailedStats.topAlbums}
        type="albums"
        metric={metric}
        onItemPress={onAlbumSelect}
      />
    );
  }

  if (activeOption === 'tags') {
    return detailedStats.topTags.length > 0
      ? <ActivityRankedList items={detailedStats.topTags} type="tags" metric={metric} onItemPress={onTagSelect} />
      : <ActivityEmptyState messageKey="activity.no_tag_data" />;
  }

  return (
    <ActivityRankedList
      items={detailedStats.topArtists}
      type="artists"
      metric={metric}
      onItemPress={onArtistSelect}
    />
  );
}
