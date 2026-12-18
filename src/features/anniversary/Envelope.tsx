import { Animated, Image, StyleSheet, type LayoutRectangle, View } from 'react-native';
import { Glyph, useColors } from './cards';

const images = {
  lining: require('../../../assets/images/anniversary-letter/lining.png'),
  pocket: require('../../../assets/images/anniversary-letter/pocket.png'),
  flap: require('../../../assets/images/anniversary-letter/flap.png'),
  reverse: require('../../../assets/images/anniversary-letter/reverse.png'),
  seal: require('../../../assets/images/anniversary-letter/seal.png'),
  crease: require('../../../assets/images/anniversary-letter/crease.png'),
};

export type Bounds = { origin: LayoutRectangle; height: number; card: LayoutRectangle };

export function curve(clock: Animated.Value, inputRange: number[], outputRange: number[]) {
  return clock.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
}
function hinge(clock: Animated.Value, inputRange: number[], angles: number[]) {
  return clock.interpolate({
    inputRange,
    outputRange: angles.map((a) => a + 'deg'),
    extrapolate: 'clamp',
  });
}

// Both envelope faces use one transform. The stationary coordinate space between
// them lets the pocket physically occlude the bottom of the departing sheet.
export function Envelope({ clock, bounds }: { clock: Animated.Value; bounds?: Bounds }) {
  const start = bounds ? bounds.origin.y + bounds.origin.height / 2 : 0;
  const height = bounds?.height ?? 0;
  const center = height * 0.47 - start;
  const drop = height * 0.755 - start;
  const flight = {
    opacity: curve(clock, [0, 1150, 1260, 1420], [1, 1, 0.66, 0]),
    transform: [
      {
        translateY: curve(
          clock,
          [0, 55, 165, 260, 330, 655, 745, 855, 995, 1130, 1250],
          [
            0,
            center * 0.06,
            center * 0.54,
            center * 0.94,
            center,
            center,
            center + (drop - center) * 0.045,
            center + (drop - center) * 0.26,
            center + (drop - center) * 0.66,
            center + (drop - center) * 0.94,
            drop,
          ]
        ),
      },
      {
        scale: curve(
          clock,
          [0, 70, 200, 320, 950, 1170, 1350],
          [1, 1.012, 1.113, 1.15, 1.15, 1.135, 1.09]
        ),
      },
    ],
  };
  const flip = [280, 346, 421, 490, 530, 570, 637, 710, 780];
  const angle = hinge(clock, flip, [0, 5, 24, 66, 90, 114, 156, 175, 180]);
  const fold = { transform: [{ perspective: 900 }, { rotateX: angle }] };
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Animated.View style={[StyleSheet.absoluteFill, s.shadow, flight]}>
        <Image source={images.lining} style={s.fill} fadeDuration={0} />
        <Animated.Image
          source={images.reverse}
          fadeDuration={0}
          style={[s.flap, fold, { opacity: curve(clock, [529, 530], [0, 1]) }]}
        />
      </Animated.View>
      {bounds ? <Paper clock={clock} bounds={bounds} /> : null}
      <Animated.View style={[StyleSheet.absoluteFill, flight]}>
        <Image source={images.pocket} style={s.fill} fadeDuration={0} />
        <Animated.Image
          source={images.flap}
          fadeDuration={0}
          style={[s.flap, fold, { opacity: curve(clock, [529, 530], [1, 0]) }]}
        />
        <Animated.Image
          source={images.seal}
          fadeDuration={0}
          style={[
            s.seal,
            {
              opacity: curve(clock, [0, 102, 210, 286], [1, 1, 0.57, 0]),
              transform: [
                { translateY: curve(clock, [0, 70, 155, 286], [0, 1, -4, -10]) },
                { rotate: hinge(clock, [0, 90, 220, 286], [0, -4, 5, 7]) },
                { scale: curve(clock, [0, 75, 170, 286], [1, 0.94, 1.075, 0.86]) },
              ],
            },
          ]}
        />
      </Animated.View>
    </View>
  );
}

function Paper({
  clock,
  bounds: { origin, height, card },
}: {
  clock: Animated.Value;
  bounds: Bounds;
}) {
  const c = useColors();
  // The heading and card have their real, unscaled native text layout. A long
  // letter only needs moving paper in the visible part of the scroll view.
  const half = Math.min(card.height, height - card.y) / 2;
  const foldedHeight = origin.height * 0.86 * 1.15;
  const foldedWidth = origin.width * 0.912 * 1.15;
  const top = height * 0.47 + origin.height * 0.04;
  // The folded sheet sits deep inside the pocket. Clip at its closed bottom
  // until the rising sheet clears it, then move the clip out of the way.
  // Counter-translate the sheet so only the clip edge follows the pocket.
  const inset = height * 0.47 + origin.height * 0.52 - height;
  const mask = curve(clock, [650, 820, 1010, 1280], [inset, inset, inset * 0.44, 0]);
  const bleed = card.width * 0.08;
  const raised = height * 0.216;
  const expand = [1140, 1190, 1270, 1380, 1470, 1540];
  const interpolate = (from: number, to: number) =>
    [0, 0.036, 0.24, 0.72, 0.966, 1].map((k) => from + (to - from) * k);
  const open = [1450, 1520, 1600, 1700, 1780, 1860, 1960, 2040, 2110];
  const angle = hinge(clock, open, [180, 176, 161, 127, 90, 53, 19, 4, 0]);
  const panel = { backgroundColor: c.surface };
  const turn = { transform: [{ perspective: Math.max(900, half * 11) }, { rotateX: angle }] };
  return (
    <Animated.View
      style={[
        s.clip,
        {
          top: -origin.y,
          left: -origin.x - bleed,
          height,
          width: card.width + bleed * 2,
          transform: [{ translateY: mask }],
        },
      ]}
    >
      <Animated.View
        style={[
          s.sheet,
          {
            width: card.width,
            height: half,
            left: card.x + bleed,
            top: card.y,
            opacity: curve(clock, [0, 335, 360, 2460, 2570], [0, 0, 1, 1, 0]),
            transform: [
              {
                translateY: Animated.subtract(
                  curve(
                    clock,
                    [605, 687, 805, 942, 1056, ...expand],
                    [
                      top,
                      top + (raised - top) * 0.045,
                      top + (raised - top) * 0.26,
                      top + (raised - top) * 0.69,
                      top + (raised - top) * 0.955,
                      ...interpolate(raised, card.y),
                    ].map((v) => v - card.y)
                  ),
                  mask
                ),
              },
              { scaleX: curve(clock, expand, interpolate(foldedWidth / card.width, 1)) },
              { scaleY: curve(clock, expand, interpolate(foldedHeight / half, 1)) },
            ],
          },
        ]}
      >
        <View style={[s.top, panel]} />
        {/* The face toward the viewer changes exactly when the fold is edge-on. */}
        <Animated.View
          style={[s.lower, panel, turn, { opacity: curve(clock, [1779, 1780], [0, 1]) }]}
        />
        <Animated.View
          style={[s.lower, s.ivory, turn, { opacity: curve(clock, [1779, 1780], [1, 0]) }]}
        />
        <Animated.View
          style={[s.mark, { opacity: curve(clock, [1430, 1510, 1640], [1, 0.75, 0]) }]}
        >
          <View style={s.rule} />
          <Glyph name="heart" size={11} color="#b9533c" />
          <View style={s.rule} />
        </Animated.View>
        <Animated.Image
          source={images.crease}
          fadeDuration={0}
          resizeMode="stretch"
          style={[
            s.crease,
            {
              opacity: curve(clock, [1450, 1590, 1760, 1900, 2090], [0, 0.59, 1, 0.64, 0]),
              transform: [
                { translateY: curve(clock, [1450, 1620, 1770, 1960, 2090], [-9, -5, 0, 7, 13]) },
                { scaleY: curve(clock, [1450, 1680, 1830, 2090], [0.25, 1, 1.18, 0.24]) },
              ],
            },
          ]}
        />
      </Animated.View>
    </Animated.View>
  );
}
const s = StyleSheet.create({
  clip: { position: 'absolute', overflow: 'hidden' },
  fill: { position: 'absolute', width: '100%', height: '100%' },
  shadow: {
    borderRadius: 6,
    backgroundColor: '#a94933',
    shadowColor: '#4b2016',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.13,
    shadowRadius: 8,
  },
  flap: {
    position: 'absolute',
    top: 0,
    width: '100%',
    height: '67.742%',
    transformOrigin: '50% 0%',
    backfaceVisibility: 'visible',
  },
  seal: { position: 'absolute', width: '22%', height: '35.484%', left: '39%', top: '41.13%' },
  sheet: { position: 'absolute', transformOrigin: '50% 0%' },
  top: { ...StyleSheet.absoluteFillObject, borderTopLeftRadius: 16, borderTopRightRadius: 16 },
  lower: {
    position: 'absolute',
    width: '100%',
    height: '100%',
    top: '100%',
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
    transformOrigin: '50% 0%',
    backfaceVisibility: 'visible',
  },
  ivory: { backgroundColor: '#fffaf0' },
  mark: {
    position: 'absolute',
    alignSelf: 'center',
    top: '72%',
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  rule: { width: 18, height: StyleSheet.hairlineWidth, backgroundColor: '#dc9961' },
  crease: { position: 'absolute', top: '100%', marginTop: -18, height: 36, width: '100%' },
});
