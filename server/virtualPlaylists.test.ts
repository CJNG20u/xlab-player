import assert from 'node:assert/strict';
import test from 'node:test';
import Database from 'better-sqlite3';
import {
  addStreamTracks,
  copyStreamTracks,
  getPlaylistCovers,
  listStreamTracks,
  nextPlaylistPosition,
  parsePlaylistKind,
  parseStreamTrack,
  PLAYLIST_STREAM_TRACKS_SCHEMA,
} from './virtualPlaylists.ts';

function makeDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE playlists (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE tracks (id INTEGER PRIMARY KEY, cover_file TEXT);
    CREATE TABLE playlist_tracks (id INTEGER PRIMARY KEY, playlist_id INTEGER, track_id INTEGER, position INTEGER);
    ${PLAYLIST_STREAM_TRACKS_SCHEMA}
    INSERT INTO playlists VALUES (1, 'A'), (2, 'B');
    INSERT INTO tracks VALUES (10, 'ten.jpg');
  `);
  return db;
}

const song = (videoId: string, title = 'Song') =>
  parseStreamTrack({videoId, title, artist: 'Artist', duration: 200})!;

test('parsePlaylistKind accepts only the two kinds', () => {
  assert.equal(parsePlaylistKind('virtual'), 'virtual');
  assert.equal(parsePlaylistKind('local'), 'local');
  assert.equal(parsePlaylistKind('m3u'), null);
});

test('parseStreamTrack rejects unplayable entries and drops unknown artwork hosts', () => {
  assert.equal(parseStreamTrack(null), null);
  assert.equal(parseStreamTrack({title: 'No artist or video'}), null);
  assert.equal(parseStreamTrack({videoId: 'aaaaaaaaaaa', title: ' '}), null);
  const base = {videoId: 'aaaaaaaaaaa', title: 'T', artist: 'A'};
  assert.equal(parseStreamTrack({...base, coverUrl: 'https://evil.example/x.png'})!.coverUrl, null);
  assert.equal(parseStreamTrack({...base, coverUrl: 'https://ytimg.com.evil.example/x'})!.coverUrl, null);
  // The thumbnail proxy URL can carry a login token, so it must never be stored
  assert.equal(parseStreamTrack({...base, coverUrl: '/api/yt-thumb/aaaaaaaaaaa?token=secret'})!.coverUrl, null);
  assert.ok(parseStreamTrack({...base, coverUrl: 'https://i.ytimg.com/vi/a/x.jpg'})!.coverUrl);
  assert.equal(parseStreamTrack({title: 'T', artist: 'A', deezerTrackId: 42})!.trackKey, 'dz-track-42');
});

test('streamed and library songs share one order and repeats are skipped', () => {
  const db = makeDb();
  assert.equal(addStreamTracks(db, 1, [song('aaaaaaaaaaa')]), 1);
  db.prepare('INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (1, 10, ?)').run(
    nextPlaylistPosition(db, 1)
  );
  assert.equal(addStreamTracks(db, 1, [song('aaaaaaaaaaa'), song('bbbbbbbbbbb')]), 1);
  assert.deepEqual(listStreamTracks(db, 1).map((t) => [t.id, t.position]), [
    ['yt-aaaaaaaaaaa', 0],
    ['yt-bbbbbbbbbbb', 2],
  ]);
  assert.deepEqual(getPlaylistCovers(db, 1), [
    'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg',
    'ten.jpg',
    'https://i.ytimg.com/vi/bbbbbbbbbbb/hqdefault.jpg',
  ]);
});

test('songs without a video id stream through title matching', () => {
  const db = makeDb();
  addStreamTracks(db, 1, [parseStreamTrack({title: 'A & B', artist: 'X', duration: 99.6, deezerTrackId: '7'})!]);
  const [track] = listStreamTracks(db, 1);
  assert.equal(track.streamUrl, '/api/yt-stream/match?artist=X&title=A+%26+B&duration=100');
  assert.equal(track.isYouTubeStream, true);
});

test('copying keeps the songs, and deleting a playlist removes only its own', () => {
  const db = makeDb();
  addStreamTracks(db, 1, [song('aaaaaaaaaaa'), song('bbbbbbbbbbb')]);
  assert.equal(copyStreamTracks(db, 1, 2), 2);
  db.prepare('DELETE FROM playlists WHERE id = 1').run();
  assert.equal(listStreamTracks(db, 1).length, 0);
  assert.equal(listStreamTracks(db, 2).length, 2);
});
