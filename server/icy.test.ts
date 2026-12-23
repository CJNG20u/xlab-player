import assert from 'node:assert/strict';
import test from 'node:test';
import {getStationSong, IcyDemuxer, parseIcySong, trackStation} from './icy.ts';

const block = (text: string, enc: BufferEncoding = 'utf8') => {
  const body = Buffer.from(text, enc);
  const size = Math.ceil(body.length / 16);
  return Buffer.concat([Buffer.from([size]), body, Buffer.alloc(size * 16 - body.length)]);
};
const parse = (title: string, station = '') => parseIcySong(Buffer.from(`StreamTitle='${title}';StreamUrl='x';`), station);

test('IcyDemuxer returns the exact audio for any chunk split', () => {
  const audio = Buffer.from(Array.from({length: 1000}, (_, i) => (i * 7) % 256));
  const parts: Buffer[] = [];
  for (let i = 0; i < audio.length; i += 100) {
    parts.push(audio.subarray(i, i + 100), i % 300 === 0 ? block(`StreamTitle='A - ${i}';`) : Buffer.from([0]));
  }
  const wire = Buffer.concat(parts);
  for (const size of [1, 3, 16, 99, 100, 101, 5000]) {
    const seen: string[] = [];
    const demux = new IcyDemuxer(100, (b) => seen.push(parseIcySong(b)!.title));
    const out: Buffer[] = [];
    for (let i = 0; i < wire.length; i += size) out.push(demux.push(wire.subarray(i, i + size)));
    assert.ok(Buffer.concat(out).equals(audio), `size ${size}`);
    assert.deepEqual(seen, ['0', '300', '600', '900']);
  }
});

test('parseIcySong reads the common title styles', () => {
  assert.deepEqual(parse("Banda MS - ¿Qué Tienen Tus Ojos?"), {artist: 'Banda MS', title: '¿Qué Tienen Tus Ojos?'});
  assert.deepEqual(parse("Guns N' Roses - Sweet Child O' Mine"), {artist: "Guns N' Roses", title: "Sweet Child O' Mine"});
  assert.deepEqual(parse('Hall &amp; Oates - Maneater'), {artist: 'Hall & Oates', title: 'Maneater'});
  assert.deepEqual(parse('Bad Bunny - text="DtMF" song_spot="M" spotInstanceId="1"'), {artist: 'Bad Bunny', title: 'DtMF'});
  assert.deepEqual(parse('The Morning Show'), {artist: '', title: 'The Morning Show'});
  const latin = Buffer.from("StreamTitle='Maná - Rayando el Sol';", 'latin1');
  assert.deepEqual(parseIcySong(latin), {artist: 'Maná', title: 'Rayando el Sol'});
});

test('parseIcySong ignores ads, blanks and the station name', () => {
  for (const t of ['', ' - ', 'Unknown - Unknown', 'Advertisement', 'Acme - text="Spot Block" song_spot="T"']) {
    assert.equal(parse(t), null, t);
  }
  assert.equal(parse('ritmo 95.7', 'Ritmo 95.7'), null);
  assert.equal(parseIcySong(Buffer.from("StreamUrl='x';")), undefined);
});

test('a song is known only while someone listens', () => {
  const a = trackStation('s1');
  const b = trackStation('s1');
  a.update({artist: 'X', title: 'Y'});
  a.close();
  a.close();
  assert.equal(getStationSong('S1')?.title, 'Y');
  b.close();
  assert.equal(getStationSong('s1'), null);
});
