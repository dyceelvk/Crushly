/**
 * Which card the reader is actually looking at.
 *
 * A feed reports scroll offset and each card reports its box; this turns those
 * into the one index that is in front of the reader. The rule is a focus line
 * rather than "the most visible card", because a feed is read top-down: the card
 * that should play is the one crossed by a line a little above centre, not the
 * one that happens to be tallest.
 */

export type CardBox = { id: number; y: number; height: number };

/** Where down the screen the reader's attention sits, as a fraction. */
export const FOCUS_LINE = 0.45;

/**
 * The id of the card under the focus line.
 *
 * Falls back to the nearest card when the line falls in a gap (between cards,
 * or above the first one), and to null when there is nothing to choose from.
 */
export function activeIdAt(
  boxes: CardBox[],
  scrollY: number,
  viewportHeight: number,
  focusLine = FOCUS_LINE,
): number | null {
  if (boxes.length === 0) return null;

  const line = scrollY + viewportHeight * focusLine;

  for (const box of boxes) {
    if (line >= box.y && line < box.y + box.height) return box.id;
  }

  // In a gap: the previous card is the one that was being read.
  let best: CardBox | null = null;
  let bestDistance = Infinity;
  for (const box of boxes) {
    const distance = line < box.y ? box.y - line : line - (box.y + box.height);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = box;
    }
  }
  return best ? best.id : null;
}

/**
 * The content-space boxes for a FlatList whose rows only know their own height.
 *
 * A row inside a FlatList cell reports `y: 0`, so the feed has to rebuild the
 * offsets. The old rebuild started at zero and added heights alone; it ignored
 * the list's top padding, the sticky header, and the `gap` between cells. That
 * made the focus line drift further from the real picture with every card, and
 * the drift was worst at the tail of the feed — exactly where playback glitched.
 */
export type FeedLayout = {
  /** `contentContainerStyle.paddingTop`. */
  topPadding?: number;
  /** Measured height of `ListHeaderComponent`. */
  headerHeight?: number;
  /** `contentContainerStyle.gap` between header, rows and footer. */
  gap?: number;
};

export function buildCardBoxes(
  heights: Map<number, number>,
  ids: Map<number, number>,
  layout: FeedLayout = {},
): CardBox[] {
  const indices = [...heights.keys()].sort((a, b) => a - b);
  if (indices.length === 0) return [];
  const values = [...heights.values()].filter((h) => h > 0);
  const fallback = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 420;
  const gap = layout.gap ?? 0;
  const out: CardBox[] = [];
  let y = (layout.topPadding ?? 0) + (layout.headerHeight ?? 0) + gap;
  const last = indices[indices.length - 1];
  for (let i = 0; i <= last; i += 1) {
    const height = heights.get(i) ?? fallback;
    const id = ids.get(i);
    if (id !== undefined && height > 0) out.push({ id, y, height });
    y += height + gap;
  }
  return out;
}

/**
 * Keep recycled row maps aligned with the current data order.
 *
 * FlatList reuses cells. If a ranked feed refetches and the post at index 4
 * changes, the old height at index 4 belongs to a different card and must not be
 * reused. Returns true when anything changed so the caller can recompute focus.
 */
export function syncFeedMaps(
  heights: Map<number, number>,
  ids: Map<number, number>,
  next: Array<number | null>,
): boolean {
  let changed = false;
  for (let i = 0; i < next.length; i += 1) {
    const id = next[i];
    const previous = ids.get(i);
    if (id === null) {
      if (previous !== undefined) {
        ids.delete(i);
        changed = true;
      }
      continue;
    }
    if (previous !== id) {
      ids.set(i, id);
      heights.delete(i);
      changed = true;
    }
  }
  for (const key of [...ids.keys()]) {
    if (key >= next.length) {
      ids.delete(key);
      heights.delete(key);
      changed = true;
    }
  }
  for (const key of [...heights.keys()]) {
    if (key >= next.length) {
      heights.delete(key);
      changed = true;
    }
  }
  return changed;
}

/**
 * Every card that is at least partly on screen.
 *
 * The focus line answers "what is the reader on"; this answers "what can the
 * reader see". They are not the same question, and confusing them is what left a
 * blank hole at the top of the feed on a tall screen: a card fully visible above
 * the focus line was outside a window centred on the focus-line card, so it was
 * unmounted and replaced by a spacer of its own height.
 *
 * Returns indices into `boxes`, in the order the boxes arrive.
 */
export function visibleIndices(boxes: CardBox[], scrollY: number, viewportHeight: number): number[] {
  const out: number[] = [];
  const top = scrollY;
  const bottom = scrollY + viewportHeight;
  boxes.forEach((box, i) => {
    if (box.height <= 0) return;
    if (box.y + box.height > top && box.y < bottom) out.push(i);
  });
  return out;
}
