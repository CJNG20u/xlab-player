/**
 * Song titles inside radio streams (SHOUTcast/Icecast "ICY" metadata). When asked, a station inserts
 * a small text block after every `icy-metaint` bytes of audio. The blocks must be taken out before
 * the audio reaches a browser, which would play them as noise.
 */

export interface RadioSong {
  title: string;
  /** Empty when the station sends one line of text, such as the name of a show. */
  artist: string;
}

export class IcyDemuxer {
  private audioLeft: number;
  private metaLeft = 0;
  private meta: Buffer[] = [];
  private readingLength = false;

  constructor(
    private readonly interval: number,
    private readonly onMeta: (block: Buffer) => void
  ) {
    this.audioLeft = interval;
  }

  /** Returns only the audio bytes of a chunk. Blocks may be split anywhere between chunks. */
  push(chunk: Buffer): Buffer {
    const audio: Buffer[] = [];
    let i = 0;
    while (i < chunk.length) {
      if (this.metaLeft > 0) {
        const part = chunk.subarray(i, i + this.metaLeft);
        this.meta.push(Buffer.from(part));
        this.metaLeft -= part.length;
        i += part.length;
        if (this.metaLeft === 0) {
          this.onMeta(Buffer.concat(this.meta));
          this.meta = [];
          this.audioLeft = this.interval;
        }
      } else if (this.readingLength) {
        this.metaLeft = chunk[i] * 16;
        i += 1;
        this.readingLength = false;
        if (this.metaLeft === 0) this.audioLeft = this.interval;
      } else {
        const part = chunk.subarray(i, i + this.audioLeft);
        audio.push(part);
        this.audioLeft -= part.length;
        i += part.length;
        if (this.audioLeft === 0) this.readingLength = true;
      }
    }
    return audio.length === 1 ? audio[0] : Buffer.concat(audio);
  }
}

const ENTITIES: Record<string, string> = {'&amp;': '&', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&lt;': '<', '&gt;': '>'};

const tidy = (text: string): string =>
  text
    .replace(/&(?:amp|quot|apos|#39|lt|gt);/g, (m) => ENTITIES[m])
    .replace(/[\x00-\x1F\s]+/g, ' ')
    .replace(/^[\s\-–|~]+|[\s\-–|~]+$/g, '')
    .slice(0, 160);

const NOT_A_SONG =
  /^(unknown|untitled|n\/?a|null|undefined|no (title|data|song)|track \d+|advert(isement)?s?|ads?|ad ?break|commercials?( break)?|spot ?block.*|station id|jingle|https?:\/\/\S+)$/i;

/** Undefined: the block does not mention a title. Null: it does, but nothing is playing worth showing. */
export function parseIcySong(block: Buffer, stationName = ''): RadioSong | null | undefined {
  let text = block.toString('utf8');
  // Older stations send Latin-1, where accents are not valid UTF-8
  if (text.includes('\uFFFD')) text = block.toString('latin1');
  text = text.replace(/\0+$/, '');
  const start = text.indexOf("StreamTitle='");
  if (start < 0) return undefined;
  const from = start + "StreamTitle='".length;
  const end = text.indexOf("';", from);
  let value = text.slice(from, end < 0 ? undefined : end);

  // iHeart style: Artist - text="Song" song_spot="M" ... where M and F are music and T is talk or ads
  const tagged = /^(.*?)(?:\s-\s)?\s*text="([^"]*)"(.*)$/s.exec(value);
  if (tagged) {
    const spot = /song_spot="(\w)"/.exec(tagged[3])?.[1];
    if (spot && !/[MF]/i.test(spot)) return null;
    value = `${tagged[1]} - ${tagged[2]}`;
  }

  const split = /^(.*?)\s+[-–]\s+(.*)$/s.exec(value);
  const artist = split ? tidy(split[1]) : '';
  const title = tidy(split ? split[2] : value);
  if (!title && !artist) return null;
  if (NOT_A_SONG.test(title) || NOT_A_SONG.test(artist)) return null;
  if (!title || !artist) {
    const only = title || artist;
    return only.toLowerCase() === stationName.trim().toLowerCase() ? null : {title: only, artist: ''};
  }
  return {title, artist};
}

/** What each relayed station is playing, kept only while someone listens. */
const playing = new Map<string, {listeners: number; song: RadioSong | null}>();

export function trackStation(stationId: string): {update(song: RadioSong | null): void; close(): void} {
  const entry = playing.get(stationId) ?? {listeners: 0, song: null};
  entry.listeners += 1;
  playing.set(stationId, entry);
  let open = true;
  return {
    update(song) {
      entry.song = song;
    },
    close() {
      if (!open) return;
      open = false;
      entry.listeners -= 1;
      if (entry.listeners <= 0) playing.delete(stationId);
    },
  };
}

export function getStationSong(stationId: string): RadioSong | null {
  return playing.get(stationId.toLowerCase())?.song ?? null;
}
