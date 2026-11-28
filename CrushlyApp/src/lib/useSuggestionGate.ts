import { useCallback, useEffect, useRef, useState } from 'react';
import {
  dismissSuggestionTerm,
  initialSuggestionGateState,
  markSuggestionShown,
  pickSuggestion,
  type SuggestionCandidate,
} from './suggestionGate';

/**
 * Session cadence for the clip search chip.
 *
 * The gate lives in memory, not in storage: a fresh app session may show a chip
 * again, but a reader who keeps scrolling is not interrupted every video. The
 * current chip stays on the clip that earned it until the reader moves to a
 * different clip or dismisses it.
 */
export function useSuggestionGate(
  candidates: readonly SuggestionCandidate[],
  activePostId: number | null,
) {
  const stateRef = useRef(initialSuggestionGateState());
  const lastActiveRef = useRef<number | null>(null);
  const [current, setCurrent] = useState<SuggestionCandidate | null>(null);

  useEffect(() => {
    if (current && current.postId === activePostId) return;
    if (activePostId == null) {
      setCurrent(null);
      return;
    }
    if (lastActiveRef.current !== activePostId) {
      lastActiveRef.current = activePostId;
      stateRef.current = {
        ...stateRef.current,
        activeSerial: stateRef.current.activeSerial + 1,
      };
    }
    const picked = pickSuggestion(candidates, activePostId, stateRef.current, Date.now());
    if (picked) {
      stateRef.current = markSuggestionShown(stateRef.current, picked, Date.now());
      setCurrent(picked);
    } else {
      setCurrent(null);
    }
  }, [candidates, activePostId, current]);

  const dismiss = useCallback((term: string) => {
    stateRef.current = dismissSuggestionTerm(stateRef.current, term);
    setCurrent((prev) => (prev?.term === term ? null : prev));
  }, []);

  const termFor = useCallback(
    (postId: number) => (current?.postId === postId ? current.term : null),
    [current],
  );

  return { termFor, dismiss };
}
