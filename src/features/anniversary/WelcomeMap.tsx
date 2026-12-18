import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Dimensions,
  Easing,
  Platform,
  StyleSheet,
  View,
  type LayoutRectangle,
  type LayoutChangeEvent,
} from 'react-native';
import type MapView from 'react-native-maps';
import type { AdventureVisit } from '../../types/adventure';
import { Button, Copy, Display, Glyph, Heading, Label, styles, useColors } from './cards';

type Point = { x: number; y: number };
export type Entry = { intro?: string; height?: number; origin?: Point };
const duration = 1220;
const sheet = StyleSheet.create({
  fixed: { flexGrow: 0 },
  heart: { position: 'absolute' },
  mask: { ...StyleSheet.absoluteFillObject, overflow: 'hidden', zIndex: 2 },
  circle: { position: 'absolute', overflow: 'hidden' },
  vertical: { position: 'absolute', left: 0, right: 0 },
  horizontal: { position: 'absolute', top: 0, bottom: 0 },
});

function curve(clock: Animated.Value, inputRange: number[], outputRange: number[]) {
  return clock.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
}

// Only a local Begin receipt arms motion. A poll or a later visit cannot.
export function useWelcomeEntry(welcome: boolean, visible: boolean) {
  const allow = useRef(false);
  const [entry, setEntry] = useState<Entry>();
  const settle = useCallback(() => setEntry(undefined), []);
  const listening = visible && (welcome || !!entry);
  if (!visible && entry) setEntry(undefined);
  useEffect(() => {
    if (!listening) return;
    const resize = Dimensions.addEventListener('change', settle);
    let current = true;
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', (reduced) => {
      current = false;
      allow.current = !reduced;
      if (reduced) settle();
    });
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduced) => {
        if (current) allow.current = reduced === false;
      })
      .catch(() => {});
    return () => {
      current = false;
      allow.current = false;
      resize.remove();
      listener.remove();
    };
  }, [listening, settle]);
  function arm(next?: Entry) {
    if (allow.current) setEntry(next);
  }
  return { entry, settle, arm };
}

// Both layouts start at the scroll content's top left. Keep the original
// typography and gaps in the outgoing layer, including at larger text sizes.
export function Welcome({
  intro,
  busy,
  begin,
  retry,
  motion,
}: {
  intro?: string;
  busy?: boolean;
  begin?: (entry?: Entry) => void;
  retry?: () => void;
  motion?: ReturnType<typeof useMapEntry>;
}) {
  const middle = useRef<LayoutRectangle | undefined>(undefined);
  const heart = useRef<LayoutRectangle | undefined>(undefined);
  function press() {
    const frame = middle.current,
      glyph = heart.current;
    const origin =
      frame && glyph
        ? {
            x: frame.x + glyph.x + glyph.width / 2,
            y: frame.y + glyph.y + glyph.height / 2,
          }
        : undefined;
    begin?.({ intro, origin, height: frame?.height });
  }
  const fade = motion && { opacity: curve(motion.clock, [0, 65, 195, 255], [1, 0.87, 0.13, 0]) };
  return (
    <>
      <View
        testID="welcome-message"
        style={[styles.middle, motion?.height ? [sheet.fixed, { height: motion.height }] : null]}
        onLayout={(e) => {
          middle.current = e.nativeEvent.layout;
        }}
      >
        <Animated.View style={[styles.centered, fade]}>
          <Label>Vancouver / Dec 20, 2026</Label>
        </Animated.View>
        <Animated.View style={fade}>
          <Heading center>Happy</Heading>
          <Display center accent size={43}>
            anniversary, my love.
          </Display>
        </Animated.View>
        <Animated.View style={fade}>
          <Copy center style={styles.personal}>
            {intro}
          </Copy>
        </Animated.View>
        <Animated.View
          testID="welcome-heart"
          style={[styles.centered, motion?.heart]}
          onLayout={(e) => {
            heart.current = e.nativeEvent.layout;
          }}
        >
          <Glyph name="heart" />
          {motion?.contrast ? (
            <Animated.View style={[sheet.heart, { opacity: motion.contrast }]}>
              <Glyph name="heart" color="white" />
            </Animated.View>
          ) : null}
        </Animated.View>
      </View>
      <Animated.View style={fade}>
        <Button
          title={retry ? 'Refresh adventure' : 'Begin our adventure'}
          icon={retry ? 'refresh' : 'gift'}
          variant="primary"
          loading={busy}
          disabled={!begin}
          onPress={retry ?? press}
        />
      </Animated.View>
    </>
  );
}

// A late map must never redirect a heart already in flight. MapKit gives
// points in MapView coordinates. The toolbar sits above it at large type.
export function useMapEntry(
  map: RefObject<MapView | null>,
  entry: Entry | undefined,
  pier: AdventureVisit['pin'] | undefined,
  hasMap: boolean,
  finish?: () => void
) {
  const [clock] = useState(() => new Animated.Value(0));
  const [frame, setFrame] = useState<LayoutRectangle>();
  const [ready, setReady] = useState(false);
  const [target, aim] = useState<Point>();
  const start = useRef(0);
  const origin = entry?.origin;

  const lat = pier?.lat,
    lng = pier?.lng;
  useLayoutEffect(() => {
    if (!entry || !finish) return;
    start.current = performance.now();
    const length = hasMap ? duration : 360;
    const animation = Animated.timing(clock, {
      toValue: length,
      duration: length,
      easing: Easing.linear,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished) finish();
    });
    const fallback = setTimeout(finish, length + 200);

    return () => {
      clearTimeout(fallback);

      animation.stop();
      clock.setValue(duration);
    };
  }, [entry, clock, finish, hasMap]);

  useEffect(() => {
    if (Platform.OS !== 'ios' || !origin || !frame || !ready || lat == null || lng == null) return;
    let current = true;
    const bounds = frame;
    const coordinate = { latitude: lat, longitude: lng };
    async function project() {
      try {
        const p = await map.current?.pointForCoordinate(coordinate);
        if (
          current &&
          performance.now() - start.current < 214 &&
          p &&
          p.x >= 0 &&
          p.x <= bounds.width &&
          p.y >= 0 &&
          p.y <= bounds.height - 24
        ) {
          aim({ x: p.x + bounds.x, y: p.y + bounds.y });
        }
      } catch {
        // Unsupported projection uses the same crossfade as a late map.
      }
    }
    void project();
    return () => {
      current = false;
    };
  }, [origin, frame, ready, lat, lng, map]);

  const travel = (d: number) =>
    curve(clock, [204, 238, 293, 371, 428, 475], [0, d * 0.04, d * 0.24, d * 0.79, d * 0.96, d]);
  const heart = {
    opacity: curve(clock, [483, 540, 614], [1, 0.89, 0]),
    transform: [
      { translateX: travel(origin && target ? target.x - origin.x : 0) },
      { translateY: travel(origin && target ? target.y - origin.y : 0) },
      { scale: curve(clock, [78, 163, 262, 351, 513, 602], [1, 1.12, 1.4, 1.36, 1, 0.72]) },
    ],
  };
  const controls = { opacity: entry ? curve(clock, [760, 835, 1075, 1220], [0, 0.1, 0.89, 1]) : 1 };
  const list = { opacity: entry ? curve(clock, [0, 100, 360], [0, 0.17, 1]) : 1 };
  function pin(first: boolean, index: number) {
    if (!entry) return { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] };
    const t = first ? 470 : 480 + index * 75;
    return {
      opacity: curve(clock, [t, t + 55, t + 128], [0, 0.56, 1]),
      transform: [
        { translateY: curve(clock, [t, t + 95, t + 164, t + 255], [first ? 0 : 6, 1, -0.8, 0]) },
        {
          scale: curve(
            clock,
            [t, t + 70, t + 147, t + 216, t + 270],
            first ? [0.48, 0.96, 1.14, 1.03, 1] : [0.85, 0.96, 1.04, 1.01, 1]
          ),
        },
      ],
    };
  }
  return {
    clock,
    height: entry?.height,
    heart,
    pin,
    controls,
    list,
    target,
    ready,
    number: { opacity: entry && target ? curve(clock, [562, 665], [0, 1]) : 1 },
    contrast: target && curve(clock, [485, 548], [0, 1]),
    onLayout: (e: LayoutChangeEvent) => setFrame(e.nativeEvent.layout),
    onReady: () => setReady(true),
  };
}

// Only the cream foreground moves. A widening transparent centre in a
// circular border and four overlapping shutters keep MapKit untransformed.
function Opening({
  clock,
  center,
  radius,
  color,
}: {
  clock: Animated.Value;
  center: Point;
  radius: number;
  color: string;
}) {
  const times = [372, 411, 489, 592, 710, 825, 930];
  const size = [0.001, 0.044, 0.185, 0.47, 0.78, 0.95, 1];
  const r = radius,
    x = center.x,
    y = center.y;
  const slide = (d: number) =>
    curve(
      clock,
      times,
      size.map((v) => v * d)
    );
  const fill = { backgroundColor: color };
  return (
    <>
      <Animated.View
        testID="map-opening"
        style={[
          sheet.circle,
          {
            left: x - 2 * r,
            top: y - 2 * r,
            width: 4 * r,
            height: 4 * r,
            borderRadius: 2 * r,
            borderWidth: r,
            borderColor: color,
            transform: [{ scale: slide(1) }],
          },
        ]}
      />
      <Animated.View
        style={[
          sheet.vertical,
          fill,
          { top: y - r, height: r, transform: [{ translateY: slide(-1.2 * r) }] },
        ]}
      />
      <Animated.View
        style={[
          sheet.vertical,
          fill,
          { top: y, height: r, transform: [{ translateY: slide(1.2 * r) }] },
        ]}
      />
      <Animated.View
        style={[
          sheet.horizontal,
          fill,
          { left: x - r, width: r, transform: [{ translateX: slide(-1.2 * r) }] },
        ]}
      />
      <Animated.View
        style={[
          sheet.horizontal,
          fill,
          { left: x, width: r, transform: [{ translateX: slide(1.2 * r) }] },
        ]}
      />
    </>
  );
}

export function WelcomeOverlay({
  entry,
  motion,
}: {
  entry: Entry;
  motion: ReturnType<typeof useMapEntry>;
}) {
  const { background } = useColors();
  const { target, clock } = motion;
  const [bounds, measure] = useState<LayoutRectangle>();
  const radius =
    target && bounds
      ? Math.ceil(
          Math.hypot(
            Math.max(target.x, bounds.width - target.x),
            Math.max(target.y, bounds.height - target.y)
          )
        ) + 2
      : 0;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="welcome-overlay"
      style={sheet.mask}
      onLayout={(e) => measure(e.nativeEvent.layout)}
    >
      {target && radius ? (
        <Opening center={target} clock={clock} radius={radius} color={background} />
      ) : (
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: background,
              opacity: curve(clock, [230, 320, 555, 755], [1, 0.93, 0.27, 0]),
            },
          ]}
        />
      )}
      <View style={[StyleSheet.absoluteFill, styles.content]}>
        <Welcome intro={entry.intro} motion={motion} />
      </View>
    </View>
  );
}
