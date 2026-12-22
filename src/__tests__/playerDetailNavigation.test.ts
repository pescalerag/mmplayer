import React from 'react';
import PlayerNavigator from '../navigation/PlayerNavigator';

jest.mock('@react-navigation/native', () => ({ DarkTheme: { colors: {} } }));
jest.mock('@react-navigation/native-stack', () => ({
    createNativeStackNavigator: () => ({ Navigator: 'Navigator', Screen: 'Screen', Group: 'Group' }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 48 }) }));
jest.mock('../theme/fonts', () => ({ Fonts: {} }));
jest.mock('../navigation/useNativeStackOptions', () => ({ useNativeStackOptions: () => ({}) }));
jest.mock('../components/player/MiniPlayer', () => 'MiniPlayer');
jest.mock('../screens/library/AlbumDetailScreen', () => 'AlbumDetailScreen');
jest.mock('../screens/library/ArtistDetailScreen', () => 'ArtistDetailScreen');
jest.mock('../screens/player/PlayerScreen', () => 'PlayerScreen');
jest.mock('../screens/player/LyricsScreen', () => 'LyricsScreen');
jest.mock('../screens/player/LyricsEditorScreen', () => 'LyricsEditorScreen');
jest.mock('../screens/player/LyricsSyncScreen', () => 'LyricsSyncScreen');
jest.mock('../screens/player/SongShareScreen', () => 'SongShareScreen');
jest.mock('../screens/player/LyricsShareScreen', () => 'LyricsShareScreen');

it('shows the return miniplayer on album and artist details in the Player stack', () => {
    const navigator = PlayerNavigator();
    const group = React.Children.toArray(navigator.props.children)
        .find((child): child is React.ReactElement<any> => React.isValidElement(child) && child.type === 'Group');
    expect(React.Children.map(group!.props.children, (screen: React.ReactElement<{ name: string }>) => screen.props.name))
        .toEqual(['ArtistDetail', 'AlbumDetail']);

    const popToTop = jest.fn();
    const content = React.createElement('Detail');
    const scene = group!.props.screenLayout({ children: content, navigation: { popToTop } });
    const [detail, controls] = scene.type(scene.props).props.children;
    expect(detail).toBe(content);
    expect(controls.props.style).toContainEqual({ bottom: 56 });
    expect(controls.props.children.type).toBe('MiniPlayer');
    controls.props.children.props.onPress();
    expect(popToTop).toHaveBeenCalledTimes(1);
});
