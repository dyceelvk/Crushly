/**
 * The clip source the player should use, and how it gets better.
 *
 * A watched clip should come back instantly and work with no signal. The player
 * uses a local file only when that file already existed when this card mounted;
 * otherwise it streams the network address and quietly fills the cache for the
 * next mount. There is deliberately no "downloading…" state for the member.
 *
 * The important rule is that a background download must not replace the source
 * of a player that is already showing the clip. `useVideoPlayer` treats a source
 * change as a new player, so swapping remote → local mid-playback restarts the
 * decoder and looks like a glitch. The cache improves the *next* watch, not the
 * current one.
 *
 * The flow, per URL:
 *   1. is it already cached? → use the file, no network at all
 *   2. otherwise play the URL, and quietly fetch it for next time
 *
 * Failures are silent by design. A cache that cannot be filled is a slower clip,
 * not a broken one, and a toast about it would be a lie about what went wrong.
 */
import { useEffect, useState } from 'react';
import { cacheClip, cachedClip } from './videoCache';

/** Cache misses we have already started, so a re-render cannot start a second. */
const inFlight = new Set<string>();

export function useCachedClip(uri: string | null | undefined): string | null {
  const [local, setLocal] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLocal(null);
    if (!uri || !/^https?:\/\//i.test(uri)) { setLocal(uri ?? null); return () => { live = false; }; }

    void (async () => {
      const already = await cachedClip(uri);
      if (!live) return;
      if (already) { setLocal(already); return; }
      if (inFlight.has(uri)) return;
      inFlight.add(uri);
      try {
        // Fill the cache for the next mount, but do not swap this player's
        // source while it may be playing. A mid-playback replace is a decoder
        // restart, which is exactly the tail-of-feed glitch we are avoiding.
        await cacheClip(uri);
      } finally {
        inFlight.delete(uri);
      }
    })();

    return () => { live = false; };
  }, [uri]);

  // Until a local copy exists the caller keeps using the remote address, so the
  // first play is never delayed by the cache.
  return local ?? uri ?? null;
}
