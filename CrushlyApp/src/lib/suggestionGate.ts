/**
 * When a search suggestion is allowed to appear.
 *
 * The owner's rule is that suggestions must not come out every time. A chip is
 * an interruption, so it needs a reason: the term is moving on holUpp, it is
 * attached to the clip the reader is actually on, and the reader has not just
 * seen or dismissed one. This file is the whole decision, kept pure so the
 * cadence can be tested without a phone.
 */
export type SuggestionCandidate = {
  postId: number;
  term: string;
  /** Server trend/interest score. Older rows may omit it; treat that as weak. */
  score?: number;
};

export type SuggestionGateState = {
  /** Posts that already carried a chip in this session. */
  shownPostIds: ReadonlySet<number>;
  /** Terms the reader explicitly dismissed. */
  dismissedTerms: ReadonlySet<string>;
  /** Wall clock of the last chip, or 0 when none has been shown. */
  lastShownAt: number;
  /** How many distinct active clips have been seen this session. */
  activeSerial: number;
  /** `activeSerial` when the last chip was shown. */
  lastShownSerial: number;
};

/** A chip needs a real trend behind it, not a common word in one caption. */
export const MIN_SUGGESTION_SCORE = 8;
/** At least this long between chips, even if the reader keeps scrolling. */
export const SUGGESTION_COOLDOWN_MS = 3 * 60 * 1000;
/** At least this many newly focused clips between chips. */
export const SUGGESTION_CLIP_INTERVAL = 8;

export function initialSuggestionGateState(): SuggestionGateState {
  return {
    shownPostIds: new Set<number>(),
    dismissedTerms: new Set<string>(),
    lastShownAt: 0,
    activeSerial: 0,
    lastShownSerial: -SUGGESTION_CLIP_INTERVAL,
  };
}

/**
 * The one term to show for the active clip, or null.
 *
 * `nowMs` is passed in so tests do not depend on the wall clock. A candidate
 * only qualifies when it belongs to the active post; a suggestion about another
 * video is never drawn over this one.
 */
export function pickSuggestion(
  candidates: readonly SuggestionCandidate[],
  activePostId: number | null,
  state: SuggestionGateState,
  nowMs: number,
): SuggestionCandidate | null {
  if (activePostId == null) return null;
  if (nowMs - state.lastShownAt < SUGGESTION_COOLDOWN_MS) return null;
  if (state.activeSerial - state.lastShownSerial < SUGGESTION_CLIP_INTERVAL) return null;

  const eligible = candidates
    .filter((c) => c.postId === activePostId)
    .filter((c) => c.term.trim().length > 0)
    .filter((c) => !state.dismissedTerms.has(c.term))
    .filter((c) => !state.shownPostIds.has(c.postId))
    .filter((c) => (c.score ?? 0) >= MIN_SUGGESTION_SCORE)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return eligible[0] ?? null;
}

/** Record that a chip was shown, so the cadence starts from this moment. */
export function markSuggestionShown(
  state: SuggestionGateState,
  candidate: SuggestionCandidate,
  nowMs: number,
): SuggestionGateState {
  const shownPostIds = new Set(state.shownPostIds);
  shownPostIds.add(candidate.postId);
  return {
    ...state,
    shownPostIds,
    lastShownAt: nowMs,
    lastShownSerial: state.activeSerial,
  };
}

/** Dismissing a term hides that term for the rest of the session. */
export function dismissSuggestionTerm(
  state: SuggestionGateState,
  term: string,
): SuggestionGateState {
  const dismissedTerms = new Set(state.dismissedTerms);
  dismissedTerms.add(term);
  return { ...state, dismissedTerms };
}
