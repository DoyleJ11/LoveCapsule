import { Component, type ReactNode, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  useWindowDimensions,
  Text,
  View,
  StyleSheet,
} from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import type { AdventureChapter, AdventureVisit } from '../../types/adventure';
import {
  Button,
  Copy,
  Heading,
  Label,
  Meter,
  Notice,
  Row,
  styles,
  useColors,
  useStacked,
} from './cards';
import { useMapEntry, WelcomeOverlay, type Entry } from './WelcomeMap';
import { ordered, progress, titles } from './stops';
const sheet = StyleSheet.create({
  loading: { justifyContent: 'center' },
  map: { flex: 1, minHeight: 245 },
  toolbar: { paddingHorizontal: 12, paddingVertical: 8 },
  pin: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 34,
    height: 34,
    borderRadius: 22,
    borderWidth: 2,
  },
  selected: { width: 42, height: 42 },
  badge: {
    position: 'absolute',
    right: 0,
    top: 0,
    borderRadius: 10,
    width: 18,
    height: 18,
    textAlign: 'center',
    borderWidth: 1,
    fontSize: 12,
    fontWeight: '800',
    color: 'white',
  },
  number: { fontWeight: '700', fontSize: 16 },
  float: {
    zIndex: 1,
    position: 'absolute',
    left: 12,
    right: 12,
    top: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 6,
  },
  counter: { padding: 12, borderRadius: 16, gap: 10, flexShrink: 1 },
  shadow: {
    shadowColor: '#261A0D',
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 8,
    shadowOpacity: 0.14,
  },
  panel: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    gap: 10,
    padding: 24,
    paddingVertical: 20,
    marginTop: -24,
    minHeight: 221,
    justifyContent: 'space-between',
  },
  list: { padding: 24, paddingTop: 16, gap: 8 },
  pill: { borderRadius: 24, paddingHorizontal: 16 },
});
type Props = {
  welcome?: ReactNode;
  chapters: Partial<Record<AdventureChapter, AdventureVisit>>;
  open: (id: AdventureChapter) => void;
  entry?: Entry;
  finish?: () => void;
  list?: boolean;
  showList?: () => void;
  selected?: AdventureChapter;
  select?: (id: AdventureChapter) => void;
};
class MapFallback extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
const ink = '#3D405B';
const white = 'white';
const hints: Record<AdventureChapter, string> = {
  'white-rock': 'A walk down the pier and a little quiz about us.',
  'head-spa': 'A quiet pause, just for us.',
  granville: 'Four little things to find together. Nothing to buy.',
  'art-gallery': 'Let’s find a favorite painting and take a photo together.',
  robson: 'Let’s recreate our photo on the ice. Check in when you get to the rink.',
  dinner: 'Check in at dinner or come back at 8:15 PM Vancouver time.',
};
// Prepare MapKit over the public metro area while the welcome is visible.
// Only the authorized chapter response supplies the route and exact viewport.
const metroVancouver = {
  latitude: 49.16,
  longitude: -123,
  latitudeDelta: 0.5,
  longitudeDelta: 0.6,
};
export function Stops({
  chapters,
  open,
  list,
  showList,
  selected,
  select,
  entry,
  finish,
  welcome,
}: Props) {
  const c = useColors(),
    stack = useStacked(),
    { height } = useWindowDimensions();
  const overlay = !stack && height >= 810;
  const [attempt, retry] = useState(0);
  const [local, pick] = useState<AdventureChapter>();
  const [expanded, expand] = useState(false);
  const stops = ordered(chapters),
    main = stops.filter((s) => !s.visit.bonus),
    done = main.filter((s) => s.visit.completion).length;
  const pins = stops.filter(
    ({ visit: { pin } }) =>
      pin &&
      Number.isFinite(pin.lat) &&
      Math.abs(pin.lat) <= 90 &&
      Number.isFinite(pin.lng) &&
      Math.abs(pin.lng) <= 180
  );
  const pier = pins.find((p) => p.id === 'white-rock')?.visit.pin;
  const map = useRef<MapView>(null);
  const [warmed] = useState(!!welcome);
  const motion = useMapEntry(map, entry, pier, !!pins.length && !list && !expanded, finish);
  const show = (broken = false) => (
    <Animated.View style={motion.list}>
      <View style={sheet.list}>
        {broken ? (
          <Notice>Map unavailable. Choose any stop below.</Notice>
        ) : (
          <View style={styles.group}>
            <Label>
              {done} of {main.length} stops
            </Label>
            <Heading>Choose a stop</Heading>
          </View>
        )}
        {stops.map(({ id, visit: v }) => (
          <Row
            key={id}
            title={v.order + ' · ' + titles[id]}
            good={!!v.completion}
            icon={
              v.completion
                ? 'check'
                : v.bonus
                  ? 'leaf'
                  : id === 'dinner' && !v.video
                    ? 'lock'
                    : 'map-marker'
            }
            label={'Visit ' + titles[id] + ', ' + progress(v)}
            onPress={() => open(id)}
          />
        ))}
        {broken || expanded ? (
          <Button
            icon="refresh"
            title="Reload map"
            onPress={() => {
              finish?.();
              retry(attempt + 1);
              expand(false);
            }}
          />
        ) : null}
      </View>
    </Animated.View>
  );
  if (!welcome && (!pins.length || list || expanded)) return show(!pins.length);
  const current =
    pins.find((p) => p.id === (selected ?? local)) ??
    pins.find((p) => !p.visit.completion && !p.visit.bonus) ??
    pins[0];
  const lat = pins.map((p) => p.visit.pin.lat),
    lng = pins.map((p) => p.visit.pin.lng);
  const center = (a: number[]) => (Math.max(...a) + Math.min(...a)) / 2;
  const span = (a: number[]) => Math.max(0.008, (Math.max(...a) - Math.min(...a)) * 1.75);
  const region = welcome
    ? metroVancouver
    : {
        latitude: center(lat),
        longitude: center(lng),
        latitudeDelta: span(lat),
        longitudeDelta: span(lng),
      };
  return (
    <>
      <MapFallback key={attempt} fallback={welcome ? null : show(true)}>
        <View
          style={welcome ? StyleSheet.absoluteFill : styles.edge}
          pointerEvents={welcome ? 'none' : 'auto'}
          accessibilityElementsHidden={!!welcome}
          importantForAccessibility={welcome ? 'no-hide-descendants' : 'auto'}
        >
          <View style={[styles.edge, { minHeight: Math.max(285, height - 458) }]}>
            {!welcome && (
              <Animated.View
                pointerEvents="box-none"
                style={[overlay ? sheet.float : [styles.nav, sheet.toolbar], motion.controls]}
              >
                <View style={[sheet.counter, sheet.shadow, { backgroundColor: c.surface }]}>
                  <Copy style={styles.strong}>
                    {done} of {main.length} stops
                  </Copy>
                  <Meter total={main.length} value={done} />
                </View>
                <Button
                  title="List"
                  icon="list"
                  style={[sheet.pill, sheet.shadow, { backgroundColor: c.surface }]}
                  compact
                  onPress={showList ?? (() => expand(true))}
                />
              </Animated.View>
            )}
            <MapView
              ref={map}
              onMapReady={motion.onReady}
              onLayout={motion.onLayout}
              onPanDrag={entry ? finish : undefined}
              onTouchStart={entry ? finish : undefined}
              style={sheet.map}
              mapPadding={{ top: 0, left: 0, right: 0, bottom: 24 }}
              initialRegion={warmed ? undefined : region}
              region={warmed ? region : undefined}
              showsUserLocation={false}
              showsMyLocationButton={false}
              rotateEnabled={false}
              toolbarEnabled={false}
            >
              {pins.map(({ id: key, visit: p }, index) => {
                const active = current?.id === key,
                  fill = active ? c.primaryAction : p.completion ? '#3D405B' : 'white';
                return (
                  <Marker
                    key={key}
                    identifier={key}
                    coordinate={{ latitude: p.pin.lat, longitude: p.pin.lng }}
                    title={p.order + ' · ' + titles[key]}
                    zIndex={active ? 10 : 1}
                    accessibilityLabel={titles[key] + ', ' + progress(p)}
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      if (entry) finish?.();
                      (select ?? pick)(key);
                    }}
                  >
                    {/* MapKit measures the outer annotation for positioning and hit testing. */}
                    <View collapsable={false} style={sheet.pin}>
                      <Animated.View style={[sheet.pin, motion.pin(key === 'white-rock', index)]}>
                        <View
                          style={[
                            sheet.dot,
                            sheet.shadow,
                            active && sheet.selected,
                            {
                              backgroundColor: fill,
                              borderColor: active || p.completion ? white : ink,
                            },
                          ]}
                        >
                          <Animated.Text
                            maxFontSizeMultiplier={1.25}
                            style={[
                              sheet.number,
                              key === 'white-rock' && motion.number,
                              { color: active || p.completion ? white : ink },
                            ]}
                          >
                            {p.order}
                          </Animated.Text>
                        </View>
                        {p.completion || p.bonus ? (
                          <Text
                            allowFontScaling={false}
                            style={[
                              sheet.badge,
                              {
                                backgroundColor: p.completion ? ink : c.primaryAction,
                                borderColor: white,
                              },
                            ]}
                          >
                            {p.completion ? '✓' : '★'}
                          </Text>
                        ) : null}
                      </Animated.View>
                    </View>
                  </Marker>
                );
              })}
            </MapView>
            {entry && !motion.ready ? (
              <View style={[StyleSheet.absoluteFill, sheet.loading]} pointerEvents="none">
                <ActivityIndicator color={c.link} accessibilityLabel="Loading map" />
              </View>
            ) : null}
          </View>
          {current ? (
            <Animated.View style={[sheet.panel, motion.controls, { backgroundColor: c.surface }]}>
              <Heading large>{titles[current.id]}</Heading>
              <Copy style={styles.personal}>{current.visit.mapHint ?? hints[current.id]}</Copy>
              <Button title="View chapter" variant="primary" onPress={() => open(current.id)} />
            </Animated.View>
          ) : (
            <View style={sheet.panel} />
          )}
          {entry ? <WelcomeOverlay entry={entry} motion={motion} /> : null}
        </View>
      </MapFallback>
      {welcome ? (
        <View style={[styles.content, { backgroundColor: c.background }]}>{welcome}</View>
      ) : null}
    </>
  );
}
