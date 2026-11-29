import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {
  countVisibleTracks,
  getAlbumTracks,
  getTrack,
  groupArtistsIntoIndexes,
  indexLetter,
  likePattern,
  listAlbums,
  listArtists,
  randomTracks,
  searchTracks,
  starredTracks,
  toIso,
  trackToChild,
  type SqlDb,
  type Viewer,
} from './queries.ts';

const admin: Viewer = {id: 1, role: 'admin', full_library: true};
const alice: Viewer = {id: 2, role: 'listener', full_library: false};

function makeDb(): SqlDb {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT);
    CREATE TABLE tracks (
      id INTEGER PRIMARY KEY, rel_path TEXT, title TEXT, artist TEXT, album TEXT, track_number INTEGER,
      year INTEGER, duration REAL, format TEXT, bitrate INTEGER, size_bytes INTEGER, cover_file TEXT,
      added_at TEXT
    );
    CREATE TABLE playlists (id INTEGER PRIMARY KEY, user_id INTEGER, visibility TEXT DEFAULT 'private');
    CREATE TABLE playlist_tracks (id INTEGER PRIMARY KEY, playlist_id INTEGER, track_id INTEGER, position INTEGER);
    CREATE TABLE playlist_shares (playlist_id INTEGER, user_id INTEGER);
    CREATE TABLE liked_tracks (user_id INTEGER, track_id INTEGER, liked_at TEXT DEFAULT '2026-11-01 10:00:00');
    CREATE TABLE user_tracks (user_id INTEGER, track_id INTEGER);
    CREATE TABLE play_history (id INTEGER PRIMARY KEY, user_id INTEGER, track_id INTEGER, played_at INTEGER);
    INSERT INTO tracks VALUES
      (1,'Bruno Mars/Uptown/01.mp3','Uptown Funk','Bruno Mars','Uptown Special',1,2015,270,'mp3',320,9000,'c1.jpg','2026-11-01 10:00:00'),
      (2,'Bruno Mars/Uptown/02.mp3','Leave the Door Open','Bruno Mars','Uptown Special',2,2015,240,'mp3',320,8000,NULL,'2026-11-02 10:00:00'),
      (3,'Adele/21/01.flac','Rolling in the Deep','Adele','21',1,2011,228,'flac',900,30000,'c3.jpg','2026-10-01 10:00:00'),
      (4,'The Weeknd/AH/01.m4a','Blinding Lights','The Weeknd','After Hours',1,2020,200,'m4a',256,7000,'c4.jpg','2026-09-01 10:00:00'),
      (5,'Misc/100%/01.mp3','50% Off','Sale_Band','100% Hits',1,0,100,'mp3',128,1000,NULL,'2026-08-01 10:00:00');
    INSERT INTO playlists VALUES (10,1,'public'),(11,1,'private');
    INSERT INTO playlist_tracks VALUES (1,10,1,0),(2,11,3,0);
  `);
  return db as unknown as SqlDb;
}

test('admins see everything; limited users only see public-playlist songs', () => {
  const db = makeDb();
  assert.equal(countVisibleTracks(db, admin), 5);
  assert.equal(countVisibleTracks(db, alice), 1);
  assert.equal(getTrack(db, alice, 1)?.title, 'Uptown Funk');
  assert.equal(getTrack(db, alice, 3), null);
});

test('artists list respects visibility and counts albums', () => {
  const db = makeDb();
  assert.deepEqual(
    listArtists(db, admin).map((a) => a.name),
    ['Adele', 'Bruno Mars', 'Sale_Band', 'The Weeknd']
  );
  assert.deepEqual(listArtists(db, alice).map((a) => a.name), ['Bruno Mars']);
  assert.equal(listArtists(db, admin).find((a) => a.name === 'Bruno Mars')?.album_count, 1);
});

test('albums: newest, alphabetical, by year, and limited-user filtering', () => {
  const db = makeDb();
  const opts = {size: 50, offset: 0};
  assert.equal(listAlbums(db, admin, {...opts, type: 'newest'})[0].album, 'Uptown Special');
  assert.deepEqual(
    listAlbums(db, admin, {...opts, type: 'alphabeticalByName'}).map((a) => a.album),
    ['100% Hits', '21', 'After Hours', 'Uptown Special']
  );
  assert.deepEqual(
    listAlbums(db, admin, {...opts, type: 'byYear', fromYear: 2010, toYear: 2016}).map((a) => a.album),
    ['21', 'Uptown Special']
  );
  assert.deepEqual(
    listAlbums(db, alice, {...opts, type: 'newest'}).map((a) => a.album),
    ['Uptown Special']
  );
  const up = listAlbums(db, admin, {...opts, type: 'newest'}).find((a) => a.album === 'Uptown Special')!;
  assert.equal(up.song_count, 2);
  assert.equal(up.cover_track_id, 1);
  assert.equal(up.year, 2015);
});

test('paging uses size and offset', () => {
  const db = makeDb();
  const first = listAlbums(db, admin, {type: 'alphabeticalByName', size: 2, offset: 0});
  const second = listAlbums(db, admin, {type: 'alphabeticalByName', size: 2, offset: 2});
  assert.equal(first.length, 2);
  assert.equal(second.length, 2);
  assert.notEqual(first[0].album, second[0].album);
});

test('album tracks are ordered by track number', () => {
  const db = makeDb();
  assert.deepEqual(
    getAlbumTracks(db, admin, 'Bruno Mars', 'Uptown Special').map((t) => t.title),
    ['Uptown Funk', 'Leave the Door Open']
  );
});

test('search matches title/artist/album, treats % and _ literally, empty query lists all', () => {
  const db = makeDb();
  assert.deepEqual(searchTracks(db, admin, 'bruno', 20, 0).map((t) => t.id), [1, 2]);
  assert.deepEqual(searchTracks(db, admin, '100%', 20, 0).map((t) => t.id), [5]);
  assert.deepEqual(searchTracks(db, admin, 'Sale_', 20, 0).map((t) => t.id), [5]);
  assert.equal(searchTracks(db, admin, 'Sale%', 20, 0).length, 0);
  assert.equal(searchTracks(db, admin, '', 20, 0).length, 5);
  assert.deepEqual(searchTracks(db, alice, 'adele', 20, 0), []);
  assert.equal(likePattern('a%b_c\\'), '%a\\%b\\_c\\\\%');
});

test('starred tracks and the starred flag follow the viewer', () => {
  const db = makeDb();
  (db as unknown as {prepare(s: string): {run(...p: unknown[]): unknown}})
    .prepare('INSERT INTO liked_tracks (user_id, track_id) VALUES (?, ?)')
    .run(1, 3);
  assert.deepEqual(starredTracks(db, admin).map((t) => t.id), [3]);
  assert.ok(getTrack(db, admin, 3)?.starred_at);
  assert.equal(getTrack(db, admin, 4)?.starred_at, null);
  assert.deepEqual(starredTracks(db, alice), []);
});

test('random tracks honor visibility and year filters', () => {
  const db = makeDb();
  assert.equal(randomTracks(db, admin, 10).length, 5);
  assert.deepEqual(randomTracks(db, alice, 10).map((t) => t.id), [1]);
  assert.deepEqual(randomTracks(db, admin, 10, 2020, 2020).map((t) => t.id), [4]);
});

test('track mapping fills Subsonic fields', () => {
  const db = makeDb();
  const child = trackToChild(getTrack(db, admin, 1)!);
  assert.equal(child.id, '1');
  assert.equal(child.isDir, false);
  assert.equal(child.contentType, 'audio/mpeg');
  assert.equal(child.suffix, 'mp3');
  assert.equal(child.duration, 270);
  assert.equal(child.bitRate, 320);
  assert.equal(child.coverArt, '1');
  assert.equal(child.created, '2026-11-01T10:00:00Z');
  assert.equal(trackToChild(getTrack(db, admin, 2)!).coverArt, undefined);
});

test('index letters ignore articles and group non-letters under #', () => {
  assert.equal(indexLetter('The Weeknd'), 'W');
  assert.equal(indexLetter('adele'), 'A');
  assert.equal(indexLetter('2Pac'), '#');
  assert.equal(indexLetter('The '), 'T');
  const groups = groupArtistsIntoIndexes(listArtists(makeDb(), admin));
  assert.deepEqual(groups.map((g) => g.name), ['A', 'B', 'S', 'W']);
});

test('toIso handles sqlite and ISO times and rejects junk', () => {
  assert.equal(toIso('2026-11-01 10:00:00'), '2026-11-01T10:00:00Z');
  assert.equal(toIso('2026-11-01T10:00:00Z'), '2026-11-01T10:00:00Z');
  assert.equal(toIso('nonsense'), undefined);
  assert.equal(toIso(null), undefined);
});
