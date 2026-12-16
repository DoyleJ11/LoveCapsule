import { Component, type ReactNode, useState } from 'react';
import { Pressable, Text, View, StyleSheet } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import type { AdventureChapter, AdventureVisit } from '../../types/adventure';
import { Button } from '../../components/Button';
import { Card, Copy, Heading, styles, useColors } from './cards';
import { ordered, progress, titles } from './stops';

const mapStyles = StyleSheet.create({
  map: { height: 248, borderRadius: 16 },
  marker: {
    borderRadius: 20,
    borderWidth: 3,
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  number: { fontWeight: '700' },
});
class MapFallback extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <Copy>Map unavailable. Choose any stop below.</Copy>
    ) : (
      this.props.children
    );
  }
}

type Stop = { id: AdventureChapter; visit: AdventureVisit };
type Open = (id: AdventureChapter) => void;
function StopMap({ stops, open }: { stops: Stop[]; open: Open }) {
  const colors = useColors();
  const [attempt, setAttempt] = useState(0);
  const pins = stops.filter(
    ({ visit: { pin } }) =>
      pin &&
      Number.isFinite(pin.lat) &&
      Math.abs(pin.lat) <= 90 &&
      Number.isFinite(pin.lng) &&
      Math.abs(pin.lng) <= 180
  );
  if (!pins.length) return <Copy muted>Use the list below to choose a stop.</Copy>;
  const lat = pins.map((s) => s.visit.pin.lat),
    lng = pins.map((s) => s.visit.pin.lng);
  const center = (ns: number[]) => (Math.max(...ns) + Math.min(...ns)) / 2;
  const span = (ns: number[]) => Math.max(0.008, (Math.max(...ns) - Math.min(...ns)) * 1.45);
  return (
    <View style={styles.group}>
      <MapFallback key={attempt}>
        <MapView
          style={mapStyles.map}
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
          {pins.map(({ id, visit }) => (
            <Marker
              key={id}
              identifier={id}
              coordinate={{ latitude: visit.pin.lat, longitude: visit.pin.lng }}
              title={visit.order + ' · ' + titles[id]}
              accessibilityLabel={titles[id] + ', ' + progress(visit)}
              onPress={() => open(id)}
            >
              <View
                style={[
                  mapStyles.marker,
                  {
                    borderColor: colors.surface,
                    backgroundColor: visit.completion ? colors.secondary : colors.primaryAction,
                  },
                ]}
              >
                <Text
                  style={[
                    mapStyles.number,
                    { color: visit.completion ? colors.surface : colors.onAction },
                  ]}
                >
                  {visit.order}
                </Text>
              </View>
            </Marker>
          ))}
        </MapView>
      </MapFallback>
      <View style={styles.nav}>
        <Copy muted>All stops are listed below.</Copy>
        <Button
          title="Reload map"
          compact
          icon="refresh"
          onPress={() => setAttempt((n) => n + 1)}
        />
      </View>
    </View>
  );
}

export function Stops({
  chapters,
  book,
  open,
}: {
  chapters: Partial<Record<AdventureChapter, AdventureVisit>>;
  book: boolean;
  open: Open;
}) {
  const stops = ordered(chapters);
  const main = stops.filter((s) => !s.visit.bonus);
  const bonus = stops.find((s) => s.visit.bonus);
  const colors = useColors();
  return (
    <>
      <Heading>{book ? 'Our scrapbook' : 'Our adventure'}</Heading>
      <Copy>
        {main.filter((s) => s.visit.completion).length} of {main.length} main stops complete
        {bonus ? (bonus.visit.completion ? ' · Bonus complete' : ' · One optional bonus') : ''}
      </Copy>
      {!book ? (
        <>
          <Copy muted>Choose a pin or a stop below. Go in any order.</Copy>
          <StopMap stops={stops} open={open} />
        </>
      ) : null}
      {stops.map(({ id, visit }) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          accessibilityLabel={(book ? 'Revisit ' : 'Visit ') + titles[id] + ', ' + progress(visit)}
          onPress={() => open(id)}
          style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
        >
          <Card>
            <View style={styles.nav}>
              <Text style={[styles.eyebrow, { color: colors.primaryAction }]}>
                {visit.bonus ? 'OPTIONAL BONUS' : 'STOP ' + visit.order}
              </Text>
              <Copy muted>{book ? 'Revisit' : 'Visit'} ›</Copy>
            </View>
            <Heading>
              {visit.order} · {titles[id]}
            </Heading>
            <Copy>{progress(visit)}</Copy>
          </Card>
        </Pressable>
      ))}
    </>
  );
}
