import { Animated, Image, StyleSheet, View, useWindowDimensions } from 'react-native';

// Original 210 × 245 artboards share the same pivot. Export each editable
// SVG at 4× for fractional points and Retina displays, without a native SVG runtime.
const layer = {
  shadow: require('../../../assets/images/anniversary-gift/shadow.png'),
  box: require('../../../assets/images/anniversary-gift/box.png'),
  lid: require('../../../assets/images/anniversary-gift/lid.png'),
  bow: require('../../../assets/images/anniversary-gift/bow.png'),
  glow: require('../../../assets/images/anniversary-gift/glow.png'),
  glint: require('../../../assets/images/anniversary-gift/glint.png'),
};
const sparks = [
  [-96, -33, 14, 30],
  [-66, -76, 18, 0],
  [-24, -45, 12, 80],
  [7, -93, 16, 44],
  [52, -64, 17, 16],
  [94, -28, 13, 64],
];
function curve(clock: Animated.Value, inputRange: number[], outputRange: number[]) {
  return clock.interpolate({ inputRange, outputRange, extrapolate: 'clamp' });
}
export function GiftArt({ rock, open }: { rock: Animated.Value; open: Animated.Value }) {
  const { width, height, fontScale } = useWindowDimensions();
  const scale = Math.min(
    height < 740 && fontScale > 1.15 ? 0.82 : 1.07,
    Math.max(0.82, width / 390)
  );
  const bodyOpacity = curve(open, [0, 240, 395, 565, 740], [1, 1, 0.86, 0.38, 0]);
  const drop = curve(
    open,
    [0, 240, 310, 450, 625, 740],
    [0, 0, 1, 6, 15, 18].map((v) => v * scale)
  );
  const rise = [0, 50, 115, 215, 335, 440, 510];
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[art.canvas, { width: 210 * scale, height: 245 * scale }]}
    >
      <Animated.Image
        source={layer.shadow}
        style={[
          art.fill,
          {
            opacity: bodyOpacity,
            transform: [
              { scaleX: curve(rock, [0, 110, 210], [1, 1.08, 1]) },
              { translateY: Animated.multiply(drop, 0.35) },
            ],
          },
        ]}
      />
      <Animated.View
        style={[
          art.fill,
          art.pivot,
          {
            transform: [
              {
                rotate: rock.interpolate({
                  inputRange: [0, 32, 68, 108, 148, 180, 210],
                  outputRange: [
                    '0deg',
                    '-3.9deg',
                    '3.5deg',
                    '-2.7deg',
                    '1.9deg',
                    '-0.6deg',
                    '0deg',
                  ],
                }),
              },
              { scaleY: curve(rock, [0, 42, 78, 130, 166, 210], [1, 0.987, 1, 0.96, 0.973, 1]) },
              { scaleX: curve(rock, [0, 80, 135, 210], [1, 1, 1.024, 1]) },
            ],
          },
        ]}
      >
        <Animated.Image
          source={layer.box}
          style={[art.fill, { opacity: bodyOpacity, transform: [{ translateY: drop }] }]}
        />
        <Animated.Image
          source={layer.glow}
          style={[
            art.fill,
            {
              opacity: curve(open, [0, 75, 190, 300, 460, 685], [0, 0, 0.67, 0.98, 0.58, 0]),
              transform: [{ scale: curve(open, [0, 90, 285, 620], [0.2, 0.4, 0.83, 1.18]) }],
            },
          ]}
        />
        <Animated.View
          style={[
            art.fill,
            {
              opacity: curve(open, [0, 235, 340, 460, 535], [1, 1, 0.81, 0.21, 0]),
              transform: [
                {
                  translateX: curve(
                    open,
                    rise,
                    [0, 0, 1, 5, 10, 13, 14].map((v) => v * scale)
                  ),
                },
                {
                  translateY: curve(
                    open,
                    rise,
                    [0, -2, -12, -34, -52, -59, -61].map((v) => v * scale)
                  ),
                },
                {
                  rotate: open.interpolate({
                    inputRange: rise,
                    outputRange: [
                      '0deg',
                      '-0.2deg',
                      '-1deg',
                      '-4deg',
                      '-7.5deg',
                      '-9deg',
                      '-9.4deg',
                    ],
                    extrapolate: 'clamp',
                  }),
                },
              ],
            },
          ]}
        >
          <Image source={layer.lid} style={art.fill} />
          <Animated.Image
            source={layer.bow}
            style={[
              art.fill,
              art.knot,
              {
                transform: [
                  {
                    scaleY: Animated.multiply(
                      curve(rock, [0, 65, 158, 210], [1, 1.05, 0.93, 1]),
                      curve(open, [0, 86, 206, 310, 440], [1, 0.92, 1.075, 0.99, 1])
                    ),
                  },
                ],
              },
            ]}
          />
        </Animated.View>
        {sparks.map(([dx, dy, size, offset]) => {
          const t = [offset + 160, offset + 250, offset + 380, offset + 535, offset + 650];
          return (
            <Animated.Image
              key={dx}
              source={layer.glint}
              style={[
                art.spark,
                {
                  left: (105 - size / 2) * scale,
                  top: (107 - size * 0.7) * scale,
                  width: size * scale,
                  height: size * 1.4 * scale,
                  opacity: curve(open, t, [0, 0.98, 1, 0.94, 0]),
                  transform: [
                    {
                      translateX: curve(
                        open,
                        t,
                        [0.24, 0.52, 0.86, 0.98, 1].map((k) => dx * k * scale)
                      ),
                    },
                    {
                      translateY: curve(
                        open,
                        t,
                        [0.01, 0.22, 0.7, 0.95, 1].map((k) => dy * k * scale)
                      ),
                    },
                    { scale: curve(open, t, [0.1, 0.79, 1, 0.82, 0.18]) },
                  ],
                },
              ]}
            />
          );
        })}
      </Animated.View>
    </View>
  );
}
const art = StyleSheet.create({
  canvas: { alignSelf: 'center' },
  spark: { position: 'absolute' },
  fill: { position: 'absolute', width: '100%', height: '100%' },
  pivot: { transformOrigin: '50% 89%' },
  knot: { transformOrigin: '50% 35%' },
});
