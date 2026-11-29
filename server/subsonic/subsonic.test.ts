import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  decryptSecret,
  encryptSecret,
  generateAppPassword,
  verifySubsonicAuth,
} from './credentials.ts';
import {errorResponse, escapeXml, okResponse, toXml} from './format.ts';
import {albumId, artistId, parseId, parseNumericId, playlistId} from './ids.ts';

test('token auth: md5(password + salt) is accepted, wrong token or salt is not', () => {
  const pw = 'abc123xyz';
  const salt = 'c19b2d';
  const token = crypto.createHash('md5').update(pw + salt).digest('hex');
  assert.equal(verifySubsonicAuth({t: token, s: salt}, pw), true);
  assert.equal(verifySubsonicAuth({t: token.toUpperCase(), s: salt}, pw), true);
  assert.equal(verifySubsonicAuth({t: token, s: 'other'}, pw), false);
  assert.equal(verifySubsonicAuth({t: 'deadbeef', s: salt}, pw), false);
  assert.equal(verifySubsonicAuth({t: token, s: salt}, 'different'), false);
});

test('plain and hex-encoded passwords are accepted; garbage is not', () => {
  const pw = 'abc123xyz';
  assert.equal(verifySubsonicAuth({p: pw}, pw), true);
  assert.equal(verifySubsonicAuth({p: 'enc:' + Buffer.from(pw).toString('hex')}, pw), true);
  assert.equal(verifySubsonicAuth({p: 'enc:zz'}, pw), false);
  assert.equal(verifySubsonicAuth({p: 'nope'}, pw), false);
  assert.equal(verifySubsonicAuth({}, pw), false);
  assert.equal(verifySubsonicAuth({p: pw}, ''), false);
});

test('app passwords encrypt and decrypt, and cannot be read with another secret', () => {
  const stored = encryptSecret('hello-world', 'server-secret-1234567');
  assert.notEqual(stored.includes('hello-world'), true);
  assert.equal(decryptSecret(stored, 'server-secret-1234567'), 'hello-world');
  assert.equal(decryptSecret(stored, 'another-secret-12345'), null);
  assert.equal(decryptSecret('garbage', 'server-secret-1234567'), null);
  assert.notEqual(encryptSecret('x', 'k'.repeat(16)), encryptSecret('x', 'k'.repeat(16)));
});

test('generated app passwords are 24 chars from the safe alphabet and differ each time', () => {
  const a = generateAppPassword();
  const b = generateAppPassword();
  assert.match(a, /^[abcdefghjkmnpqrstuvwxyz23456789]{24}$/);
  assert.notEqual(a, b);
});

test('ids round-trip, including unicode and odd characters', () => {
  assert.deepEqual(parseId(artistId('Beyoncé')), {kind: 'artist', name: 'Beyoncé'});
  assert.deepEqual(parseId(albumId('AC/DC', 'Back "In" Black')), {
    kind: 'album',
    artist: 'AC/DC',
    album: 'Back "In" Black',
  });
  assert.deepEqual(parseId('42'), {kind: 'track', id: 42});
});

test('invalid ids are rejected', () => {
  assert.equal(parseId('0'), null);
  assert.equal(parseId('-4'), null);
  assert.equal(parseId('abc'), null);
  assert.equal(parseId('ar-***'), null);
  assert.equal(parseId('al-' + Buffer.from('not json').toString('base64url')), null);
  assert.equal(parseId(undefined), null);
  assert.equal(parseNumericId('12'), 12);
  assert.equal(parseNumericId('1.5'), null);
  assert.equal(parseNumericId('ar-x'), null);
});

test('XML escaping and control-character removal', () => {
  assert.equal(escapeXml('Tom & "Jerry" <3'), 'Tom &amp; &quot;Jerry&quot; &lt;3');
  assert.equal(escapeXml('a\u0000b\u0008c'), 'abc');
});

test('XML: scalars become attributes, arrays repeat child elements, text uses value', () => {
  const xml = toXml(
    okResponse({
      album: {id: 'al-1', name: 'A & B', song: [{id: '1', title: 'One'}, {id: '2', title: 'Two'}]},
      lyrics: {artist: 'x', value: 'la la'},
    })
  );
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<subsonic-response xmlns="http:\/\/subsonic.org\/restapi" status="ok"/);
  assert.match(xml, /<album id="al-1" name="A &amp; B">/);
  assert.match(xml, /<song id="1" title="One"\/><song id="2" title="Two"\/>/);
  assert.match(xml, /<lyrics artist="x">la la<\/lyrics>/);
});

test('error responses carry code and message in both shapes', () => {
  const env = errorResponse(40, 'Wrong username or password');
  assert.equal(env['subsonic-response'].status, 'failed');
  assert.deepEqual(env['subsonic-response'].error, {code: 40, message: 'Wrong username or password'});
  assert.match(toXml(env), /<error code="40" message="Wrong username or password"\/>/);
});

test('null and undefined values are omitted from XML', () => {
  const xml = toXml(okResponse({thing: {a: 1, b: null, c: undefined}}));
  assert.match(xml, /<thing a="1"\/>/);
});

test('playlist ids use a pl- prefix', () => {
  assert.equal(playlistId(7), 'pl-7');
  assert.deepEqual(parseId('pl-7'), {kind: 'playlist', id: 7});
  assert.equal(parseId('pl-0'), null);
  assert.equal(parseId('pl-x'), null);
});
