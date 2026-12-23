import assert from 'node:assert/strict';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import test from 'node:test';
import type {Station} from 'radio-browser-api';
import {
  BY_CLICKS,
  dedupeStations,
  distanceKm,
  parseCoords,
  parseCountryCode,
  parsePlaces,
  pickNearby,
  toPublicStation,
  toRadioStation,
  type RadioStation,
} from './radio.ts';
import {classifyStreamType, firstPlaylistUrl, isPublicAddress, openStationStream} from './radioStream.ts';

const uuid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;

const raw = (n: number, extra: Partial<Station> = {}): Station =>
  ({
    id: uuid(n), name: `Station ${n}`, url: 'http://a.example/s', urlResolved: 'http://a.example/stream',
    favicon: '', tags: ['pop'], country: 'United States', countryCode: 'US', state: 'Florida', codec: 'MP3',
    bitrate: 128, votes: 1, clickCount: 1, hls: false, geoLat: 25.77, geoLong: -80.19, ...extra,
  }) as Station;

const station = (n: number, extra: Partial<Station> = {}): RadioStation => toRadioStation(raw(n, extra))!;

test('popularity uses the sort name the directory accepts', () => {
  assert.equal(BY_CLICKS as string, 'clickcount');
});

test('parseCoords rounds valid positions and rejects the rest', () => {
  assert.deepEqual(parseCoords('25.77427', '-80.19366'), {lat: 25.77, lon: -80.19});
  assert.equal(parseCoords('', ''), null);
  assert.equal(parseCoords('91', '0'), null);
  assert.equal(parseCoords(undefined, '1'), null);
  assert.equal(parseCountryCode('us'), 'US');
  assert.equal(parseCountryCode("U'"), '');
});

test('toRadioStation drops entries a plain player cannot use', () => {
  assert.equal(toRadioStation(raw(1, {hls: true})), null);
  assert.equal(toRadioStation(raw(1, {urlResolved: 'https://a.example/live.m3u8?x=1'})), null);
  assert.equal(toRadioStation(raw(1, {urlResolved: 'file:///etc/passwd', url: 'file:///etc/passwd'})), null);
  assert.equal(toRadioStation(raw(1, {name: '  '})), null);
  assert.equal(toRadioStation(raw(1, {geoLat: 0, geoLong: 0}))!.lat, null);
});

test('public stations carry a distance but never the stream address', () => {
  const pub = toPublicStation(station(1), {lat: 26.12, lon: -80.14});
  assert.equal(pub.distanceKm, 39);
  assert.ok(!('url' in pub) && !('lat' in pub));
});

test('pickNearby sorts by distance band, then popularity, and stops at the radius', () => {
  const list = [
    station(1, {geoLat: 26.6, geoLong: -80.05}),
    station(2, {clickCount: 5}),
    station(3, {clickCount: 50, geoLat: 25.8}),
    station(4, {geoLat: 40.7, geoLong: -74}),
    station(5, {geoLat: null, geoLong: null}),
  ];
  assert.deepEqual(pickNearby(list, {lat: 25.77, lon: -80.19}).map((s) => s.id), [uuid(3), uuid(2), uuid(1)]);
  assert.ok(Math.abs(distanceKm(25.77, -80.19, 40.71, -74.01) - 1757) < 10);
});

test('parsePlaces puts the home country first and skips bad rows', () => {
  const body = {results: [
    {name: 'Miami', admin1: 'Queensland', country: 'Australia', country_code: 'AU', latitude: -28.07, longitude: 153.44},
    {name: 'Broken', latitude: null, longitude: 5},
    {name: 'Miami', admin1: 'Florida', country: 'United States', country_code: 'US', latitude: 25.77427, longitude: -80.19366},
  ]};
  assert.deepEqual(parsePlaces(body, 'US')[0], {label: 'Miami, Florida, United States', lat: 25.77, lon: -80.19});
  assert.equal(parsePlaces(body, 'US').length, 2);
  assert.deepEqual(parsePlaces({generationtime_ms: 1}, 'US'), []);
});

test('dedupeStations removes repeats by name within a country', () => {
  const list = [station(1, {name: 'Zol 106.7'}), station(2, {name: 'ZOL 1067'}), station(3, {name: 'Zol 106.7', countryCode: 'MX'})];
  assert.deepEqual(dedupeStations(list).map((s) => s.id), [uuid(1), uuid(3)]);
});

test('isPublicAddress refuses home-network and special addresses', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.10', '172.20.0.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:192.168.1.1', '64:ff9b::a00:1', '2002:c0a8:101::1', 'x']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(isPublicAddress(ip), true, ip);
  }
});

test('stream types and playlist files are recognised', () => {
  assert.equal(classifyStreamType('audio/aacp'), 'audio/aac');
  assert.equal(classifyStreamType('audio/x-mpegurl; charset=utf-8'), 'playlist');
  assert.equal(classifyStreamType('text/html'), null);
  assert.equal(firstPlaylistUrl('[playlist]\nFile1=http://a.example/x\n'), 'http://a.example/x');
  assert.equal(firstPlaylistUrl('#EXTM3U\n#EXTINF:-1,Radio\nhttps://a.example/y\n'), 'https://a.example/y');
  assert.equal(firstPlaylistUrl('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nhttps://a.example/z'), null);
});

test('openStationStream follows playlists and redirects, and blocks local addresses', async () => {
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    if (req.url === '/pls') res.writeHead(200, {'Content-Type': 'audio/x-scpls'}).end(`File1=${base}/hop`);
    else if (req.url === '/hop') res.writeHead(302, {Location: '/audio'}).end();
    else if (req.url === '/audio') res.writeHead(200, {'Content-Type': 'audio/mpeg'}).end('abc');
    else res.writeHead(200, {'Content-Type': 'text/html'}).end('<html>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const {signal} = new AbortController();
  try {
    await assert.rejects(openStationStream(`${base}/audio`, signal), /not allowed/);
    await assert.rejects(openStationStream(base.replace('127.0.0.1', 'localhost'), signal), /not allowed/);
    process.env.RADIO_ALLOW_LOCAL = 'true';
    const {res, type} = await openStationStream(`${base}/pls`, signal);
    assert.equal(type, 'audio/mpeg');
    res.destroy();
    await assert.rejects(openStationStream(`${base}/page`, signal), /Not an audio/);
  } finally {
    delete process.env.RADIO_ALLOW_LOCAL;
    server.closeAllConnections();
    server.close();
  }
});
