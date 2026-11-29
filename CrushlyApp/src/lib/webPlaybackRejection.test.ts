import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBenignPlayPauseRejection } from './webPlaybackRejection';

test('recognises the play() interrupted by pause() rejection', () => {
  assert.equal(
    isBenignPlayPauseRejection(new Error('The play() request was interrupted by a call to pause(). https://goo.gl/LdLk22')),
    true,
  );
});

test('recognises an AbortError that names play/pause', () => {
  const e = new Error('The play() request was interrupted');
  e.name = 'AbortError';
  assert.equal(isBenignPlayPauseRejection(e), true);
});

test('does not swallow a media source failure', () => {
  assert.equal(isBenignPlayPauseRejection(new Error('Failed to load because no supported source was found.')), false);
});

test('does not swallow an unrelated AbortError', () => {
  const e = new Error('The user aborted a request.');
  e.name = 'AbortError';
  assert.equal(isBenignPlayPauseRejection(e), false);
});

test('does not swallow a network or generic error', () => {
  assert.equal(isBenignPlayPauseRejection(new Error('Network request failed')), false);
  assert.equal(isBenignPlayPauseRejection(new Error('Something went wrong')), false);
});

test('handles null, undefined and non-error reasons', () => {
  assert.equal(isBenignPlayPauseRejection(null), false);
  assert.equal(isBenignPlayPauseRejection(undefined), false);
  assert.equal(isBenignPlayPauseRejection('a bare string'), false);
  assert.equal(isBenignPlayPauseRejection({ message: 'The play() request was interrupted by a call to pause().' }), true);
});
