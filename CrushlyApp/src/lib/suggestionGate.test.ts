import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MIN_SUGGESTION_SCORE,
  SUGGESTION_CLIP_INTERVAL,
  SUGGESTION_COOLDOWN_MS,
  dismissSuggestionTerm,
  initialSuggestionGateState,
  markSuggestionShown,
  pickSuggestion,
} from './suggestionGate';

const candidates = [
  { postId: 1, term: 'dance', score: MIN_SUGGESTION_SCORE },
  { postId: 2, term: 'politics', score: MIN_SUGGESTION_SCORE + 4 },
  { postId: 3, term: 'weak', score: MIN_SUGGESTION_SCORE - 1 },
];

test('a suggestion only appears on the active clip', () => {
  const state = initialSuggestionGateState();
  assert.equal(pickSuggestion(candidates, 2, state, 1_000_000)?.term, 'politics');
  assert.equal(pickSuggestion(candidates, 99, state, 1_000_000), null);
  assert.equal(pickSuggestion(candidates, null, state, 1_000_000), null);
});

test('a weak term does not earn a chip', () => {
  const state = initialSuggestionGateState();
  assert.equal(pickSuggestion(candidates, 3, state, 1_000_000), null);
});

test('showing a chip starts the cooldown and clip interval', () => {
  let state = initialSuggestionGateState();
  state = { ...state, activeSerial: SUGGESTION_CLIP_INTERVAL };
  const picked = pickSuggestion(candidates, 1, state, 1_000_000);
  assert.ok(picked);
  state = markSuggestionShown(state, picked, 1_000_000);

  assert.equal(pickSuggestion(candidates, 2, state, 1_000_000 + SUGGESTION_COOLDOWN_MS - 1), null);
  assert.equal(pickSuggestion(candidates, 2, state, 1_000_000 + SUGGESTION_COOLDOWN_MS), null);

  state = { ...state, activeSerial: state.activeSerial + SUGGESTION_CLIP_INTERVAL };
  assert.equal(pickSuggestion(candidates, 2, state, 1_000_000 + SUGGESTION_COOLDOWN_MS)?.term, 'politics');
});

test('the same post does not carry a second chip in one session', () => {
  let state = initialSuggestionGateState();
  state = { ...state, activeSerial: SUGGESTION_CLIP_INTERVAL };
  const picked = pickSuggestion(candidates, 1, state, 1_000_000);
  assert.ok(picked);
  state = markSuggestionShown(state, picked, 1_000_000);
  state = { ...state, activeSerial: state.activeSerial + SUGGESTION_CLIP_INTERVAL };
  assert.equal(pickSuggestion(candidates, 1, state, 1_000_000 + SUGGESTION_COOLDOWN_MS), null);
});

test('a dismissed term stays dismissed for the session', () => {
  let state = initialSuggestionGateState();
  state = { ...state, activeSerial: SUGGESTION_CLIP_INTERVAL };
  state = dismissSuggestionTerm(state, 'politics');
  assert.equal(pickSuggestion(candidates, 2, state, 1_000_000), null);
});

test('the strongest eligible term wins', () => {
  const state = { ...initialSuggestionGateState(), activeSerial: SUGGESTION_CLIP_INTERVAL };
  const tied = [
    { postId: 5, term: 'lower', score: MIN_SUGGESTION_SCORE },
    { postId: 5, term: 'higher', score: MIN_SUGGESTION_SCORE + 10 },
  ];
  assert.equal(pickSuggestion(tied, 5, state, 1_000_000)?.term, 'higher');
});
