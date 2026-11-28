import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeIdAt, visibleIndices, buildCardBoxes, syncFeedMaps, FOCUS_LINE, type CardBox } from './viewability';

const boxes: CardBox[] = [
  { id: 101, y: 0, height: 600 },
  { id: 102, y: 600, height: 600 },
  { id: 103, y: 1200, height: 600 },
];

test('no cards means nothing is active', () => {
  assert.equal(activeIdAt([], 0, 800), null);
});

test('at the top of the feed the first card is active', () => {
  assert.equal(activeIdAt(boxes, 0, 800), 101);
});

test('scrolling one card down moves the focus to the second card', () => {
  assert.equal(activeIdAt(boxes, 600, 800), 102);
});

test('the focus line sits above centre, not at the top of the viewport', () => {
  assert.equal(FOCUS_LINE, 0.45);
  // 300px of scroll with an 800px viewport puts the line at 660 — inside card 2.
  assert.equal(activeIdAt(boxes, 300, 800), 102);
});

test('the same scroll with the line at the top would choose differently', () => {
  // Proves the focus line is doing work: at focusLine 0 the line is at 300.
  assert.equal(activeIdAt(boxes, 300, 800, 0), 101);
});

test('a line landing in a gap picks the nearest card', () => {
  const gapped: CardBox[] = [
    { id: 1, y: 0, height: 100 },
    { id: 2, y: 400, height: 100 },
  ];
  // line = 0 + 800*0.45 = 360 → gap between 100 and 400 → nearest is card 1 (60 away) vs card 2 (40).
  assert.equal(activeIdAt(gapped, 0, 800), 2);
});

test('a line above every card picks the first', () => {
  const below: CardBox[] = [{ id: 7, y: 500, height: 300 }];
  assert.equal(activeIdAt(below, 0, 800), 7);
});

test('a line below every card picks the last', () => {
  const above: CardBox[] = [{ id: 7, y: 0, height: 100 }];
  assert.equal(activeIdAt(above, 0, 800), 7);
});

test('card boundaries belong to the card that starts there', () => {
  assert.equal(activeIdAt(boxes, 600 - 800 * FOCUS_LINE, 800), 102);
});

test('visibleIndices returns every card that is on screen, not just the focused one', () => {
  // Four cards, a tall viewport: 0 and 1 fully visible, 2 partly.
  const boxes = [
    { id: 10, y: 0, height: 400 },
    { id: 11, y: 400, height: 400 },
    { id: 12, y: 800, height: 400 },
    { id: 13, y: 1200, height: 400 },
  ];
  const withTall = visibleIndices(boxes, 0, 900);
  assert.deepEqual(withTall, [0, 1, 2]);
});

test('visibleIndices follows the scroll position', () => {
  const boxes = [
    { id: 10, y: 0, height: 400 },
    { id: 11, y: 400, height: 400 },
    { id: 12, y: 800, height: 400 },
  ];
  assert.deepEqual(visibleIndices(boxes, 400, 400), [1]);
  assert.deepEqual(visibleIndices(boxes, 1200, 400), []);
});

test('visibleIndices ignores a card that has not measured yet', () => {
  const boxes = [
    { id: 10, y: 0, height: 0 },
    { id: 11, y: 0, height: 400 },
  ];
  assert.deepEqual(visibleIndices(boxes, 0, 400), [1]);
});

test('buildCardBoxes includes top padding, header height and the gap between cells', () => {
  const heights = new Map([[0, 500], [1, 500], [2, 500]]);
  const ids = new Map([[0, 10], [1, 11], [2, 12]]);
  const boxes = buildCardBoxes(heights, ids, { topPadding: 70, headerHeight: 64, gap: 16 });
  assert.deepEqual(boxes, [
    { id: 10, y: 150, height: 500 },
    { id: 11, y: 666, height: 500 },
    { id: 12, y: 1182, height: 500 },
  ]);
  // The old zero-origin, gapless rebuild put the third card at 1000, so the
  // focus line selected the wrong player near the tail of the feed.
  const line = 1300;
  assert.equal(activeIdAt(boxes, line - 800 * FOCUS_LINE, 800), 12);
});

test('buildCardBoxes borrows an average height only for rows that have not measured', () => {
  const heights = new Map([[0, 400], [2, 600]]);
  const ids = new Map([[0, 1], [1, 2], [2, 3]]);
  const boxes = buildCardBoxes(heights, ids, { gap: 10 });
  assert.equal(boxes[0].y, 10);
  assert.equal(boxes[1].y, 420);
  assert.equal(boxes[1].height, 500);
  assert.equal(boxes[2].y, 930);
});

test('syncFeedMaps drops a recycled height when the post at an index changes', () => {
  const heights = new Map([[0, 400], [1, 500], [2, 600]]);
  const ids = new Map([[0, 10], [1, 11], [2, 12]]);
  const changed = syncFeedMaps(heights, ids, [10, 99, 12]);
  assert.equal(changed, true);
  assert.equal(ids.get(1), 99);
  assert.equal(heights.has(1), false);
  assert.equal(heights.get(0), 400);
  assert.equal(heights.get(2), 600);
});

test('syncFeedMaps forgets rows beyond the new page and keeps null section rows', () => {
  const heights = new Map([[0, 400], [1, 500], [2, 600]]);
  const ids = new Map([[0, 10], [2, 12]]);
  const changed = syncFeedMaps(heights, ids, [10, null]);
  assert.equal(changed, true);
  assert.equal(ids.has(2), false);
  assert.equal(heights.has(2), false);
  assert.equal(heights.get(1), 500);
  assert.equal(ids.has(1), false);
});
