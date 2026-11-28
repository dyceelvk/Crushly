import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent, StyleProp, ViewStyle } from 'react-native';
import { View } from 'react-native';
import { FOCUS_LINE, activeIdAt, buildCardBoxes, syncFeedMaps, type CardBox, type FeedLayout } from '../../lib/viewability';

/**
 * One clip in the feed plays: the one in front of you.
 *
 * Every `PostCard` used to default to `active`, which meant every clip the list
 * had mounted started itself the moment it appeared — five, six, ten players
 * decoding at once, all fighting over the one thing `playerFocus` gives away.
 * The symptom was exactly what it looks like: the feed felt like it was wading
 * through mud on a phone, and the clip you were looking at often sat still
 * because the card below it had just grabbed the sound and paused it.
 *
 * So the list tells each card whether it is the one being read, and the answer
 * comes from `lib/viewability`: a focus line a little above centre, because a
 * feed is read top-down.
 *
 * ## Why the offsets are added up rather than reported
 *
 * The first version asked each row for its `onLayout` box and used that `y`
 * directly. Inside a `FlatList` that number is useless: every row is wrapped in
 * the list's own cell container, so each one honestly reports `y: 0`, and the
 * focus line therefore matched whichever card happened to be measured first.
 * The first card in the list played and nothing else ever did.
 *
 * A row cannot see where it sits in the content, but it does know how tall it
 * is. So rows report height by index and the offsets are summed here. Rows keep
 * their height after they are recycled, because the sum has to survive a row
 * leaving the window; a row that has never been rendered borrows the average
 * height, which is only ever wrong below the fold.
 *
 * A row can also report a height without being a candidate — the Flow tab puts
 * a highlights card between posts, and it takes up space without being a clip
 * the reader can be "on".
 */
export function useFeedFocus(layout: FeedLayout = {}) {
  /** Heights by list index. Kept after unmount: the sum needs them. */
  const heights = useRef<Map<number, number>>(new Map());
  /** Post id by list index. Absent means "this row is not a clip". */
  const ids = useRef<Map<number, number>>(new Map());
  const scrollY = useRef(0);
  const viewportH = useRef(0);
  const layoutRef = useRef<FeedLayout>(layout);
  const [activeId, setActiveId] = useState<number | null>(null);

  const buildBoxes = useCallback((): CardBox[] => {
    return buildCardBoxes(heights.current, ids.current, layoutRef.current);
  }, []);

  const recompute = useCallback(() => {
    const boxes = buildBoxes();
    const next = activeIdAt(boxes, scrollY.current, viewportH.current);
    // Same card: no render. This runs several times a second while scrolling.
    //
    // A gap in the boxes — rows still measuring, a page still appending — must
    // not drop the clip that is still on the focus line. That pause-then-play
    // flap is exactly the stutter the last videos in the feed used to show the
    // moment loadOlder pulled in more rows. Keep the previous clip while its box
    // still covers the line; anything off the line still stops.
    setActiveId((prev) => {
      if (prev === next) return prev;
      if (next === null && prev !== null && viewportH.current > 0) {
        const box = boxes.find((b) => b.id === prev);
        const line = scrollY.current + viewportH.current * FOCUS_LINE;
        if (box && line >= box.y && line <= box.y + box.height) return prev;
      }
      return next;
    });
  }, [buildBoxes]);

  const topPadding = layout.topPadding ?? 0;
  const headerHeight = layout.headerHeight ?? 0;
  const gap = layout.gap ?? 0;
  useEffect(() => {
    layoutRef.current = { topPadding, headerHeight, gap };
    recompute();
  }, [topPadding, headerHeight, gap, recompute]);

  /**
   * Align the recycled maps with the current page order. A ranked feed can
   * refetch and reorder; a height measured for the old post at an index must
   * not be borrowed by the new post that now sits there.
   */
  const syncIds = useCallback(
    (next: Array<number | null>) => {
      if (syncFeedMaps(heights.current, ids.current, next)) recompute();
    },
    [recompute],
  );

  /**
   * A row reporting where it stands. `id` is the post it holds, or null for a
   * row that only takes up space.
   */
  const report = useCallback(
    (index: number, id: number | null, height: number) => {
      const previous = heights.current.get(index);
      const changed = previous === undefined || Math.abs(previous - height) > 0.5;
      if (changed) heights.current.set(index, height);
      if (id === null) ids.current.delete(index);
      else if (ids.current.get(index) !== id) ids.current.set(index, id);
      if (changed) recompute();
    },
    [recompute],
  );

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollY.current = e.nativeEvent.contentOffset.y;
      recompute();
    },
    [recompute],
  );

  const onViewportLayout = useCallback(
    (e: LayoutChangeEvent) => {
      viewportH.current = e.nativeEvent.layout.height;
      recompute();
    },
    [recompute],
  );

  /** Spread onto a FlatList or ScrollView — the same two events serve both. */
  const listProps = { onScroll, onLayout: onViewportLayout, scrollEventThrottle: 32 };

  return { activeId, listProps, report, syncIds, focusLine: FOCUS_LINE };
}

/** A row that reports its height, and the post it holds when it holds one. */
export function Measured({
  id,
  index,
  onReport,
  style,
  children,
}: {
  /** The post in this row, or null for a row that is not a clip. */
  id?: number | null;
  /** Where the row sits in the list. Offsets are summed by this. */
  index: number;
  onReport: (index: number, id: number | null, height: number) => void;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const handle = useCallback(
    (e: LayoutChangeEvent) => {
      const { height } = e.nativeEvent.layout;
      onReport(index, id ?? null, height);
    },
    [index, id, onReport],
  );
  return (
    <View style={style} onLayout={handle}>
      {children}
    </View>
  );
}
