import React, { useMemo, useRef } from 'react';
import { Image, LayoutChangeEvent, Platform, StyleProp, View, ViewStyle } from 'react-native';
import { VideoView } from 'expo-video';
import type { VideoPlayer } from 'expo-video';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';
import {
  Caption,
  Sticker,
  VideoEdit,
  animate,
  cropTransform,
  cssFilterFor,
  gradeLayers,
  overlaysAt,
} from '../lib/videoEdit';
import { GRAIN_TILE } from '../lib/grainTile';
import { Txt } from './Txt';

type Frame = { width: number; height: number };

/**
 * Draws one frame of an edit.
 *
 * This is the single place an edit becomes pixels, and both the editor preview
 * and the feed play through it — so what you see while editing is exactly what
 * everybody else sees. The video itself is never touched; everything here is
 * layered on top of it.
 */
/**
 * A caption must read against the surface it sits on. When the ink and the
 * surface agree in lightness — dark words on a dark grade, light words on a
 * light one — the ink flips to its positive opposite (every channel reversed),
 * so a black caption never disappears into a dark "Noir" grade. The flip works
 * both ways: positively readable, oppositely coloured.
 */
function inkLuminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return 1;
  const n = parseInt(m[1], 16);
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}

function oppositeInk(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return hex;
  const inv = 0xffffff ^ (parseInt(m[1], 16) & 0xffffff);
  return `#${inv.toString(16).padStart(6, '0')}`;
}

export function readableInk(ink: string, surfaceDark: boolean): string {
  const l = inkLuminance(ink);
  return surfaceDark ? (l < 0.45 ? oppositeInk(ink) : ink) : l > 0.62 ? oppositeInk(ink) : ink;
}

export function VideoEditCanvas({
  player,
  edit,
  clipTime,
  style,
  naturalRatio = 9 / 16,
  fit,
  interactive = false,
  selectedId = null,
  onSelect,
  onMoveCaption,
  onMoveSticker,
  onFrame,
  backdrop,
}: {
  player: VideoPlayer;
  edit: VideoEdit;
  /** Seconds into the trimmed clip. */
  clipTime: number;
  style?: StyleProp<ViewStyle>;
  /** Width / height of the source video, used by the Original crop. */
  naturalRatio?: number;
  /**
   * How the picture sits in its frame. The caller decides, because the caller is
   * what shaped the frame: `contain` when the box already matches the file, and
   * `cover` only when a crop was chosen on purpose.
   */
  fit?: 'cover' | 'contain';
  interactive?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onMoveCaption?: (id: string, x: number, y: number) => void;
  onMoveSticker?: (id: string, x: number, y: number) => void;
  onFrame?: (frame: Frame) => void;
  /**
   * Drawn behind the picture, and the reason the frame stops being opaque: a
   * caller that puts something there is saying the space around the picture is
   * not empty. Without it the frame paints black over whatever it was given.
   */
  backdrop?: React.ReactNode;
}) {
  const frame = useRef<Frame>({ width: 0, height: 0 });
  const { captions, stickers } = overlaysAt(edit, clipTime);
  // The grade, crop and web filter depend only on the edit, never on the
  // playhead. Memoising them keeps their references stable across the ~60fps
  // clipTime ticks, so the memoised picture and grade layers below bail out
  // instead of re-rendering — and re-reconciling the SVG vignette — every frame.
  // This is the change that takes the editor from "very laggy" to smooth.
  const grade = useMemo(() => gradeLayers(edit), [edit]);
  const crop = useMemo(() => cropTransform(edit), [edit]);
  const css = useMemo(() => cssFilterFor(edit), [edit]);

  // On the web the browser grades the picture properly. On the phone we stack a
  // translucent colour over it instead — the only grading available without a
  // GPU pipeline.
  const videoStyle = useMemo(() => {
    /**
     * `width`/`height` are not optional here, and leaving them out was the
     * actual cause of "the video is zoomed or cropped".
     *
     * A `<video>` is a replaced element: `position:absolute; inset:0` does not
     * stretch it — it keeps its intrinsic size (a 1280×720 clip stayed 1280×720
     * inside a 348×196 frame) and the frame simply clipped it from the top-left.
     * `object-fit` had no box of its own to work in, so `contain` and `cover` did
     * nothing at all. With an explicit 100% box the picture fits the frame and
     * `object-fit` finally means something.
     */
    const base: ViewStyle = {
      position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
      width: '100%', height: '100%',
    };
    if (Platform.OS === 'web' && css !== 'none') {
      (base as unknown as Record<string, unknown>).filter = css;
    }
    // A placed crop is a transform on the picture inside its frame: zoom scales
    // it and the offset slides it, and the frame's overflow:hidden is what makes
    // that a crop rather than a spill.
    if (crop.scale !== 1 || crop.x !== 0 || crop.y !== 0) {
      base.transform = [
        { scale: crop.scale },
        { translateX: (-crop.x * 100) / crop.scale },
        { translateY: (-crop.y * 100) / crop.scale },
      ];
    }
    return base;
  }, [css, crop.scale, crop.x, crop.y]);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    frame.current = { width, height };
    onFrame?.({ width, height });
  };

  const beginDrag = (x: number, y: number) => ({
    startX: x,
    startY: y,
    w: frame.current.width || 1,
    h: frame.current.height || 1,
  });

  return (
    <View
      style={[{ overflow: 'hidden', backgroundColor: backdrop ? 'transparent' : '#000' }, style]}
      onLayout={onLayout}
      collapsable={false}
    >
      {backdrop}

      <CanvasVideo player={player} videoStyle={videoStyle} fit={fit} aspect={edit.aspect} />

      {/* The grade — veils, vignette and grain — is memoised on the edit and the
          frame size, so it is drawn once and left alone while the playhead moves.
          Only the captions below need per-frame work. */}
      <GradeOverlay grade={grade} width={frame.current.width} height={frame.current.height} />

      {stickers.map((s) => (
        <Draggable
          key={s.id}
          x={s.x}
          y={s.y}
          selected={interactive && selectedId === s.id}
          interactive={interactive}
          onSelect={() => onSelect?.(s.id)}
          onMove={(nx, ny) => onMoveSticker?.(s.id, nx, ny)}
          beginDrag={beginDrag}
          render={() => (
            <Txt
              style={{
                fontSize: 34 * s.scale,
                transform: [{ rotate: `${s.rotation}deg` }],
                textShadowColor: 'rgba(0,0,0,0.45)',
                textShadowRadius: 6,
              }}
            >
              {s.glyph}
            </Txt>
          )}
        />
      ))}

      {captions.map((c) => {
        const p = (clipTime - c.start) / Math.max(0.001, c.end - c.start);
        const a = animate(c.animation, p);
        return (
          <Draggable
            key={c.id}
            x={c.x}
            y={c.y}
            selected={interactive && selectedId === c.id}
            interactive={interactive}
            onSelect={() => onSelect?.(c.id)}
            onMove={(nx, ny) => onMoveCaption?.(c.id, nx, ny)}
            beginDrag={beginDrag}
            render={() => (
              <CaptionChip caption={c} opacity={a.opacity} scale={a.scale} translateY={a.translateY} frame={frame.current} surfaceDark={grade.veils.some((v: { color: string; opacity: number }) => inkLuminance(v.color) < 0.45 && v.opacity >= 0.15)} />
            )}
          />
        );
      })}
    </View>
  );
}

/**
 * The static grade: colour veils, a ring of shadow, film grain.
 *
 * Memoised because none of it depends on the playhead — only on the edit and the
 * frame size. Before this, the SVG vignette and every veil were re-reconciled on
 * every animation frame, which is what made the editor stutter. Now they are
 * drawn once per edit and left alone while the clip plays.
 */
const GradeOverlay = React.memo(function GradeOverlay({
  grade,
  width,
  height,
}: {
  grade: ReturnType<typeof gradeLayers>;
  width: number;
  height: number;
}) {
  return (
    <>
      {/* One veil per adjustment, in a fixed order, drawn over the picture on
          every platform — which is why the phone and the browser finally agree
          on what an edit looks like. */}
      {grade.veils.map((veil, i) => (
        <View
          key={`veil-${i}`}
          pointerEvents="none"
          style={{
            position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: veil.color,
            opacity: veil.opacity,
          }}
        />
      ))}

      {/* A ring of shadow. A gradient is the only honest way to draw one without
          a colour pipeline: flat dark bands would look like a letterbox. */}
      {grade.vignette > 0.01 && width > 0 ? (
        <Svg
          pointerEvents="none"
          width="100%"
          height="100%"
          viewBox={`0 0 ${Math.max(1, width)} ${Math.max(1, height)}`}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        >
          <Defs>
            <RadialGradient id="vignette" cx="50%" cy="50%" r="72%">
              <Stop offset="0.45" stopColor="#000000" stopOpacity="0" />
              <Stop offset="1" stopColor="#000000" stopOpacity={String(grade.vignette)} />
            </RadialGradient>
          </Defs>
          <Rect x="0" y="0" width="100%" height="100%" fill="url(#vignette)" opacity={grade.vignette * 0.85} />
        </Svg>
      ) : null}

      {/* Film grain: one small tile, repeated, so it costs a few hundred bytes
          and no per-frame work. */}
      {grade.grain > 0.01 ? (
        <Image
          source={{ uri: GRAIN_TILE }}
          resizeMode="repeat"
          accessible={false}
          style={{
            position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
            width: '100%', height: '100%',
            opacity: grade.grain * 0.35,
          }}
        />
      ) : null}
    </>
  );
});

/**
 * The picture itself. Memoised on the player, the (memoised) style and the fit,
 * so a moving playhead never re-renders the video surface.
 */
const CanvasVideo = React.memo(function CanvasVideo({
  player,
  videoStyle,
  fit,
  aspect,
}: {
  player: VideoPlayer;
  videoStyle: ViewStyle;
  fit?: 'cover' | 'contain';
  aspect: string;
}) {
  return (
    <VideoView
      player={player}
      // TextureView respects sibling stacking and clipping on Android, unlike
      // a SurfaceView which can float over overlays and neighbouring views.
      surfaceType="textureView"
      style={videoStyle}
      contentFit={fit ?? (aspect === 'original' ? 'contain' : 'cover')}
      nativeControls={false}
      pointerEvents="none"
    />
  );
});

const CaptionChip = React.memo(function CaptionChip({
  surfaceDark = false,
  caption: c,
  opacity,
  scale,
  translateY,
  frame,
}: {
  caption: Caption;
  opacity: number;
  scale: number;
  translateY: number;
  frame: Frame;
  /** True when the grade under the words is dark — the ink flips to read. */
  surfaceDark?: boolean;
}) {
  const fontSize = (frame.height || 300) * c.size;
  const plate = c.style === 'box';
  const ink = readableInk(c.color, plate || surfaceDark === true);
  return (
    <View
      style={{
        opacity,
        // The slide animation finally moves: translateY is a fraction of the
        // frame, turned into pixels here. It was computed but never applied, so
        // "slide" used to only fade.
        transform: [{ scale }, { translateY: translateY * (frame.height || 300) }],
        maxWidth: '88%',
        backgroundColor: plate ? 'rgba(0,0,0,0.6)' : undefined,
        borderRadius: plate ? 10 : undefined,
        paddingHorizontal: plate ? 12 : 0,
        paddingVertical: plate ? 6 : 0,
      }}
    >
      <Txt
        style={{
          fontSize,
          lineHeight: fontSize * 1.22,
          color: ink,
          fontWeight: c.bold ? '800' : '500',
          textAlign: 'center',
          // A centred soft halo reads as a clean stroke on any background —
          // crisper than the old single right-offset shadow, and still one
          // shadow, so it costs nothing extra per frame.
          textShadowColor: c.style === 'outline' ? 'rgba(0,0,0,0.9)' : 'rgba(0,0,0,0.6)',
          textShadowRadius: c.style === 'outline' ? Math.max(2, fontSize * 0.1) : Math.max(2, fontSize * 0.06),
          textShadowOffset: c.style === 'outline' ? { width: 0, height: 0 } : { width: 0, height: 1 },
        }}
      >
        {c.text || 'Your words here'}
      </Txt>
    </View>
  );
});

/**
 * A positioned, optionally draggable overlay. Dragging is written by hand
 * against the pan gesture rather than a library, so it behaves the same in the
 * browser and on the phone.
 */
function Draggable({
  x,
  y,
  interactive,
  selected,
  onSelect,
  onMove,
  beginDrag,
  render,
}: {
  x: number;
  y: number;
  interactive: boolean;
  selected: boolean;
  onSelect: () => void;
  onMove: (x: number, y: number) => void;
  beginDrag: (x: number, y: number) => { startX: number; startY: number; w: number; h: number };
  render: () => React.ReactElement;
}) {
  const grab = useRef<{ startX: number; startY: number; w: number; h: number } | null>(null);

  const handlers = useMemo(() => {
    if (!interactive) return undefined;
    // PanResponder is imported lazily through React Native's own gesture system
    // so the web bundle does not pull it in when the canvas is read-only.
    const { PanResponder } = require('react-native') as typeof import('react-native');
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        onSelect();
        grab.current = beginDrag(x, y);
      },
      onPanResponderMove: (_e, g) => {
        const g0 = grab.current;
        if (!g0) return;
        onMove(
          Math.min(0.97, Math.max(0.03, g0.startX + g.dx / g0.w)),
          Math.min(0.97, Math.max(0.03, g0.startY + g.dy / g0.h)),
        );
      },
      onPanResponderRelease: () => {
        grab.current = null;
      },
    });
  }, [interactive, x, y, onSelect, onMove, beginDrag]);

  return (
    <View
      {...(handlers ? handlers.panHandlers : {})}
      pointerEvents={interactive ? 'auto' : 'none'}
      style={{
        position: 'absolute',
        left: `${x * 100}%`,
        top: `${y * 100}%`,
        transform: [{ translateX: '-50%' }, { translateY: '-50%' }],
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: selected ? 1 : 0,
        borderColor: 'rgba(255,255,255,0.85)',
        borderStyle: 'dashed',
        borderRadius: 6,
        padding: selected ? 4 : 0,
      }}
    >
      {render()}
    </View>
  );
}
