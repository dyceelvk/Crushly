/**
 * The browser's play()/pause() race, recognised and silenced — on the web only.
 *
 * expo-video's web player calls `HTMLMediaElement.play()` and drops the promise
 * it returns. When a clip is paused before that promise settles — the feed does
 * this on every focus change, and the thumbnail "prime" (play for a moment to
 * decode frame one, then pause) does it by design — the browser rejects with an
 * AbortError whose message is:
 *
 *   "The play() request was interrupted by a call to pause()."
 *
 * Chrome documents this exact rejection as harmless: playback was simply
 * cancelled, nothing is broken. Left unhandled it logs an error on every video
 * surface and reads like a fault, which is how a healthy feed starts to look
 * glitchy in the console. We suppress only this one rejection and let every
 * other unhandled promise rejection surface normally, so a real fault — a media
 * source that will not load, a network failure — is never hidden.
 *
 * The predicate is pure and exported so the rule is asserted rather than
 * inspected; the installer is a no-op wherever `window` is absent (native).
 */

/** True only for the benign play()/pause() interruption, never a real fault. */
export function isBenignPlayPauseRejection(reason: unknown): boolean {
  const message =
    reason && typeof reason === 'object' && 'message' in reason
      ? String((reason as { message?: unknown }).message ?? '')
      : String(reason ?? '');
  if (/play\(\) request was interrupted/i.test(message)) return true;
  const name =
    reason && typeof reason === 'object' && 'name' in reason
      ? String((reason as { name?: unknown }).name ?? '')
      : '';
  return name === 'AbortError' && /play\(\)|pause\(\)/i.test(message);
}

let installed = false;

/** Install the guard once. Safe to call on any platform; only acts on the web. */
export function installWebPlaybackRejectionGuard(): void {
  if (installed) return;
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  installed = true;
  window.addEventListener('unhandledrejection', (event) => {
    if (isBenignPlayPauseRejection(event.reason)) event.preventDefault();
  });
}
