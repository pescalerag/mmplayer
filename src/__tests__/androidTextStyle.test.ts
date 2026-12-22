import type { AndroidConfig } from '@expo/config-plugins';
const applyOptimization = jest.requireActual('../../plugins/withAndroidOptimization');

it('sets one resource-independent font fallback for both AppCompat style passes', async () => {
  const config = applyOptimization({ name: 'MMPlayer', slug: 'mmplayer' });
  const xml: AndroidConfig.Resources.ResourceXML = { resources: { style: [{ $: { name: 'AppTheme', parent: 'Theme.AppCompat.DayNight.NoActionBar' }, item: [] }] } };
  const apply = () => config.mods.android.styles({
    ...config,
    modResults: xml,
    modRequest: { platform: 'android', modName: 'styles', projectRoot: process.cwd() },
  });
  await apply();
  await apply();
  expect(xml.resources.style).toHaveLength(3);
  const items = (name: string) => xml.resources.style!.find(style => style.$.name === name)!.item;
  expect(items('AppTheme')).toContainEqual({ $: { name: 'android:textViewStyle' }, _: '@style/MMPlayerTextView' });
  expect(items('MMPlayerTextView')).toContainEqual({ $: { name: 'android:textAppearance' }, _: '@style/MMPlayerTextAppearance' });
  for (const style of ['MMPlayerTextView', 'MMPlayerTextAppearance']) {
    for (const name of ['android:fontFamily', 'fontFamily']) {
      expect(items(style)).toContainEqual({ $: { name }, _: '@null' });
    }
  }
});
