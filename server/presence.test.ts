import assert from 'node:assert/strict';
import test, {beforeEach} from 'node:test';
import {
  ONLINE_WINDOW_MS,
  clearPresence,
  getPresence,
  recordPresence,
  resetPresenceForTests,
} from './presence.ts';

beforeEach(() => resetPresenceForTests());

test('a user with no heartbeat is offline', () => {
  const p = getPresence(1, 1000);
  assert.equal(p.online, false);
  assert.equal(p.playing, false);
  assert.equal(p.lastSeenAt, null);
});

test('a recent playing heartbeat shows online and what is playing', () => {
  recordPresence(1, {playing: true, title: 'Uptown Funk', artist: 'Bruno Mars'}, 1000);
  const p = getPresence(1, 1000 + 10_000);
  assert.equal(p.online, true);
  assert.equal(p.playing, true);
  assert.equal(p.title, 'Uptown Funk');
  assert.equal(p.artist, 'Bruno Mars');
});

test('a paused heartbeat is online but not playing', () => {
  recordPresence(1, {playing: false, title: 'Uptown Funk', artist: 'Bruno Mars'}, 1000);
  const p = getPresence(1, 2000);
  assert.equal(p.online, true);
  assert.equal(p.playing, false);
  assert.equal(p.title, '');
});

test('presence expires when heartbeats stop', () => {
  recordPresence(1, {playing: true, title: 'a', artist: 'b'}, 1000);
  const p = getPresence(1, 1000 + ONLINE_WINDOW_MS + 1);
  assert.equal(p.online, false);
  assert.equal(p.playing, false);
  assert.equal(p.lastSeenAt, 1000);
});

test('clearing presence takes the user offline immediately', () => {
  recordPresence(1, {playing: true, title: 'a', artist: 'b'}, 1000);
  clearPresence(1);
  assert.equal(getPresence(1, 1001).online, false);
});

test('invalid input is sanitised and never counts as playing without a title or artist', () => {
  recordPresence(1, {playing: true, title: 42, artist: null}, 1000);
  assert.equal(getPresence(1, 1001).playing, false);
  recordPresence(2, {playing: true, title: 'Line\nBreak', artist: 'x'.repeat(500)}, 1000);
  const p = getPresence(2, 1001);
  assert.equal(p.title, 'Line Break');
  assert.equal(p.artist.length, 200);
});

test('users are tracked independently', () => {
  recordPresence(1, {playing: true, title: 'a', artist: 'b'}, 1000);
  assert.equal(getPresence(2, 1001).online, false);
});
