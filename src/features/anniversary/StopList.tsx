import { Component, type ReactNode, useState } from 'react';
import { useWindowDimensions, Text, View, StyleSheet } from 'react-native';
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
  Status,
  styles,
  useColors,
  useStacked,
} from './cards';
import { ordered, progress, titles } from './stops';
const sheet = StyleSheet.create({
  map: { flex: 1, minHeight: 245 },
  toolbar: { paddingHorizontal: 12, paddingVertical: 8 },
  pin: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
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
    minHeight: 253,
    justifyContent: 'space-between',
  },
  list: { padding: 24, paddingTop: 16, gap: 8 },
  pill: { borderRadius: 24, paddingHorizontal: 16 },
});
type Props = {
  chapters: Partial<Record<AdventureChapter, AdventureVisit>>;
  open: (id: AdventureChapter) => void;
  list?: boolean;
  showList?: () => void;
  selected?: AdventureChapter;
  select?: (id: AdventureChapter) => void;
  refresh?: () => void;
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
  'head-spa': 'An optional pause, just for us.',
  granville: 'Four little things to find together. Nothing to buy.',
  'art-gallery': 'Let’s find a favorite painting and take a photo together.',
  robson: 'Let’s recreate our photo on the ice. Check in when you get to the rink.',
  dinner: 'Check in at dinner or come back at 8:15 PM Vancouver time.',
};
export function Stops({ chapters, open, list, showList, selected, select, refresh }: Props) {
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
  const show = (broken = false) => (
    <View style={sheet.list}>
      {broken ? (
        <Notice>Map unavailable. Choose any stop below.</Notice>
      ) : (
        <View style={styles.group}>
          <Label>
            {done} of {main.length} complete / {stops.length - main.length} optional
          </Label>
          <Heading>Choose a stop</Heading>
          <Copy muted>Follow the numbers or make your own route.</Copy>
        </View>
      )}
      {stops.map(({ id, visit: v }) => (
        <Row
          key={id}
          title={v.order + ' · ' + titles[id]}
          subtitle={v.bonus && !v.completion ? 'Optional · ' + progress(v) : progress(v)}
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
      {refresh ? <Button quiet icon="refresh" title="Refresh progress" onPress={refresh} /> : null}
      {broken || expanded ? (
        <Button
          icon="refresh"
          title="Reload map"
          onPress={() => {
            retry(attempt + 1);
            expand(false);
          }}
        />
      ) : null}
    </View>
  );
  if (!pins.length || list || expanded) return show(!pins.length);
  const { id, visit: v } =
    pins.find((p) => p.id === (selected ?? local)) ??
    pins.find((p) => !p.visit.completion && !p.visit.bonus) ??
    pins[0];
  const lat = pins.map((p) => p.visit.pin.lat),
    lng = pins.map((p) => p.visit.pin.lng);
  const center = (a: number[]) => (Math.max(...a) + Math.min(...a)) / 2;
  const span = (a: number[]) => Math.max(0.008, (Math.max(...a) - Math.min(...a)) * 1.75);
  return (
    <MapFallback key={attempt} fallback={show(true)}>
      <View style={[styles.edge, { minHeight: Math.max(285, height - 458) }]}>
        <View pointerEvents="box-none" style={overlay ? sheet.float : [styles.nav, sheet.toolbar]}>
          <View style={[sheet.counter, sheet.shadow, { backgroundColor: c.surface }]}>
            <Copy style={styles.strong}>
              {done} of {main.length} done · {stops.length - main.length} optional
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
        </View>
        <MapView
          style={sheet.map}
          initialRegion={{
            latitude: center(lat),
            longitude: center(lng),
            latitudeDelta: span(lat),
            longitudeDelta: span(lng),
          }}
          showsUserLocation={false}
          showsMyLocationButton={false}
          rotateEnabled={false}
          toolbarEnabled={false}
        >
          {pins.map(({ id: key, visit: p }) => {
            const active = id === key,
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
                onPress={() => (select ?? pick)(key)}
              >
                <View style={sheet.pin}>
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
                    <Text
                      maxFontSizeMultiplier={1.25}
                      style={[sheet.number, { color: active || p.completion ? white : ink }]}
                    >
                      {p.order}
                    </Text>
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
                </View>
              </Marker>
            );
          })}
        </MapView>
      </View>
      <View style={[sheet.panel, { backgroundColor: c.surface }]}>
        <View style={styles.nav}>
          <Label>Stop {String(v.order).padStart(2, '0')}</Label>
          <Status good={!!v.completion} icon={v.completion ? 'check' : 'map-marker'}>
            {progress(v).split(' · ')[0]}
          </Status>
        </View>
        <Heading>{titles[id]}</Heading>
        <Copy>{hints[id]}</Copy>
        <Button title="View chapter" variant="primary" onPress={() => open(id)} />
      </View>
    </MapFallback>
  );
}
