<h1 align="center">xlabplayer</h1>

<p align="center">
  <img src="public/icon.svg" width="128" alt="xlabplayer logo">
</p>

<p align="center"><b>Your music, your server, your way.</b></p>

<p align="center"><a href="#install">Install</a> · <a href="#features">Features</a> · <a href="#why-xlabplayer">Why xlabplayer</a> · <a href="#updating-xlabplayer">Updating</a></p>

xlabplayer is a music player you run at home. Point it at your own library, search and stream from supported online sources, and save audio you are authorized to download. Open it on your iPhone, Android or PC and install it like an app. No subscription, and your library stays on your own server.


[![Docker image](https://github.com/CJNG20u/xlab-player/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/CJNG20u/xlab-player/pkgs/container/xlab-player)

🐳 **Docker image:** `ghcr.io/cjng20u/xlab-player:latest` (amd64 + arm64)

```bash
docker pull ghcr.io/cjng20u/xlab-player:latest
```
<img width="1682" height="1297" alt="image" src="https://github.com/user-attachments/assets/95e1bbf1-1242-4626-880a-0eb7f2b2204d" />


Self-hosted Spotify-style music player and PWA for your NAS, with built-in yt-dlp search, inline audio preview, and automatic metadata tagging.

## Why xlabplayer?

- **Your music, your server.** Runs in Docker on your own hardware. No subscriptions, no accounts with a third party, no cloud.
- **Everything in one player.** Your NAS library and supported online streams share one queue.
- **Works on every device.** Installable PWA for iPhone, Android and PC, with lock-screen controls.
- **Free to use and download.** Stream authorized online content and save permitted downloads to your own library.
- **Made for your setup.** Lyrics, offline playback, playlists and multi-user roles.

## Features
Local & NAS Audio Streaming: Streams .m4a, .opus, .flac, .mp3, .ogg, and .wav directly from your local drive or mounted NFS/SMB share with HTTP 206 byte-range seeking and instant library indexing.

On-Demand Online Audio Streaming: Search tracks from supported sources. 
Unified Local & Online Queue: Seamlessly mix local NAS/drive tracks and online audio streams inside the same playback queue with Next/Previous skipping and continuous playback.

Gesture-Driven Now Playing & Multi-Theme UI: Switch between custom Spotify and Apple Music visual themes, extract CORS-safe dominant album colors via /api/yt-thumb/:videoId, and skip tracks effortlessly with album-art swipe gestures.

Automatic Cover Cropping & Tag Embedding: Powered by yt-dlp and ffmpeg to extract audio, crop thumbnails to crisp 1:1 square artwork, embed ID3/MP4 tags, and organize tracks cleanly under Artist/Album/Track.

Synced .lrc & Embedded Lyrics: Reads sidecar .lrc files live alongside embedded audio lyrics.

Navigation & Library Organization: Primary navigation across **Home** (personalized recommendations, new releases, and search), **Library** (Playlists, Artists, Albums, Songs, Downloaded, Liked, and Cached tracks), and **Settings**.

Virtual Playlists: Playlists are virtual by default. Online songs are streamed, not downloaded, so every user can build their own playlists without using library space on the server (see **Virtual and local playlists** below).

Playlists & .m3u / .m3u8 Sync: Create and manage playlists inside Library, auto-import .m3u/.m3u8 playlists from your music library, and export any playlist back to <MUSIC_DIR>/Playlists/.

Installable PWA with MediaSession Controls: Responsive desktop and mobile web app with offline shell caching and native lock-screen, Bluetooth, and CarPlay/Android Auto playback controls.

Offline PWA Caching (iOS & Android): Save individual tracks or entire playlists locally using the browser Cache Storage API and IndexedDB for zero-network playback in Airplane Mode.

Background & Lock-Screen Playback: Persistent HTML5 audio engine integrated with the Media Session API (navigator.mediaSession) for uninterrupted lock-screen playback and hardware controls on iOS and Android.

Multi-User Roles & cookies.txt Support: Separate admin and listener roles, per-user download permissions, direct local audio uploads, and Netscape-format cookies.txt management for authenticated access to supported online sources.

Subsonic API: Browse and play your library from Symfonium, Home Assistant, HTPC apps and other Subsonic-compatible clients using a per-user app password.

Private Playlists & Per-User Library Access: Playlists are private by default and can be made public, shared with specific listeners, or duplicated into your own private copy. Each listener can be limited to only the songs in public or shared playlists plus their own likes and downloads (see **Playlist privacy** below).

Zero-Cloud Architecture: Runs completely locally in Docker with persistent /music volume mapping and zero external AI or third-party cloud API dependencies.

---

## Install

Every xlab app installs and updates the same way: one folder, one `docker-compose.yml`, one `.env`, your data in `./data`.

```bash
mkdir -p /opt/xlab-player && cd /opt/xlab-player
curl -fsSLO https://raw.githubusercontent.com/CJNG20u/xlab-player/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/CJNG20u/xlab-player/main/.env.example -o .env
docker compose up -d
```

Open `http://<host-ip>:3000`. On first visit with an empty database you create the **Admin** account (see [First-Time Setup](#first-time-setup--updating)).

Before you start, open `.env` and set `COOKIE_SECURE` (`true` if you're behind an HTTPS reverse proxy, `false` for plain HTTP on a LAN) and `PUID` / `PGID` to match your host or NAS user. Leave `JWT_SECRET` blank to auto-generate and persist one on first boot, or set your own (`openssl rand -hex 32`).

To use an existing music folder, replace `./music_library:/music` in `docker-compose.yml` with your path (for example `/mnt/nas/music:/music`).

### Update

```bash
cd /opt/xlab-player
docker compose pull && docker compose up -d
```

Images are built automatically for `linux/amd64` and `linux/arm64`. `:latest` follows `main`; every release also gets version tags (for example `:2.7.0`, `:2`), so you can pin one with `image: ghcr.io/cjng20u/xlab-player:2.7.0`.

### Build from source

```bash
git clone https://github.com/CJNG20u/xlab-player.git
cd xlab-player
cp .env.example .env
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Check container status and logs:

```bash
docker compose ps
docker compose logs -f xlabplayer
```

### Volume Mapping

`docker-compose.yml` mounts three persistent directories:

| Host Path | Container Path | Purpose |
| --- | --- | --- |
| `./data` | `/app/data` | SQLite database (`xlabplayer.db` + `stream_url_cache`), extracted album cover cache, `yt-dlp` JS player cache, and uploaded `cookies.txt` |
| `./audio_cache` | `/app/data/audio-cache` | LRU-evicted disk audio cache for streamed/prefetched tracks (controlled by `AUDIO_CACHE_MB`, default `2048` MB; mount on fast local SSD and keep out of git/backups) |
| `./music_library` | `/music` | Music library root (`MUSIC_DIR`) for scanning, streaming, downloads, uploads, and `.m3u8` exports |

To connect an existing NFS or SMB NAS share mounted on the Docker host (for example `/mnt/nas/music`), update the volume entry in `docker-compose.yml`:

```yaml
volumes:
  - ./data:/app/data
  - ./audio_cache:/app/data/audio-cache
  - /mnt/nas/music:/music
```

> **Read-Only NAS Mounts:** Append `:ro` (`/mnt/nas/music:/music:ro`) if you only want streaming and library scanning without allowing downloads, uploads, or track deletions.

### NAS Permissions (`PUID` / `PGID`)

On startup, `docker-entrypoint.sh` ensures `/app/data`, `/app/data/audio-cache`, and `/music` exist, aligns ownership of `/app/data` and `/app/data/audio-cache` to `PUID:PGID`, and drops root privileges via `gosu` before starting Node.js. It intentionally avoids recursive `chown` over `/music` so large or read-only NAS shares start instantaneously.

Find your host/NAS user and group IDs:

```bash
id -u   # set as PUID in .env
id -g   # set as PGID in .env
```

---

## Bare-Metal Linux / Debian Installation

### 1. Install Prerequisites

Install Node.js 22+, native build tools (for `better-sqlite3`), `ffmpeg`, `python3`, and the latest `yt-dlp` binary:

```bash
# System packages & build toolchain
sudo apt-get update
sudo apt-get install -y curl ca-certificates git build-essential python3 ffmpeg

# Node.js 22.x (NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

# Pinned official yt-dlp binary (recommended version for playback compatibility)
sudo curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/download/2026.08.19/yt-dlp -o /usr/local/bin/yt-dlp
sudo chmod a+rx /usr/local/bin/yt-dlp
printf '%s\n' '--js-runtimes node' '--no-update' | sudo tee /etc/yt-dlp.conf > /dev/null
```

### 2. Clone, Build & Configure

```bash
sudo mkdir -p /opt/xlab-player
sudo chown "$USER:$USER" /opt/xlab-player
git clone https://github.com/CJNG20u/xlab-player.git /opt/xlab-player
cd /opt/xlab-player

# Install dependencies and build the production frontend
# (Use `npm install` instead of `npm ci` if package-lock.json is not present)
npm ci && npm run build

# Create and edit your environment file
cp .env.example .env
```

Update `.env` for your bare-metal paths (for example):

```env
PORT=3000
JWT_SECRET=<paste-output-of-openssl-rand-hex-32>
COOKIE_SECURE=false
DATA_DIR=/opt/xlab-player/data
MUSIC_DIR=/mnt/nas/music
YTDLP_PATH=/usr/local/bin/yt-dlp
FFMPEG_PATH=/usr/bin/ffmpeg
```

Test starting the production server:

```bash
npm start
```

### 3. Run as a `systemd` Service

Create `/etc/systemd/system/xlabplayer.service` (replace `<your-user>` with the Linux user that owns `/opt/xlab-player` and has access to your music directory):

```ini
[Unit]
Description=xlabplayer Self-Hosted Music Server
After=network-online.target local-fs.target
Wants=network-online.target

[Service]
Type=simple
User=<your-user>
Group=<your-user>
WorkingDirectory=/opt/xlab-player
Environment=NODE_ENV=production
EnvironmentFile=/opt/xlab-player/.env
ExecStart=/usr/bin/npm start
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Enable and start the service:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now xlabplayer
sudo systemctl status xlabplayer
```

---

## Environment Variables Reference

| Variable | Default (Docker) | Default (Bare-Metal) | Description |
| --- | --- | --- | --- |
| `PORT` | `3000` | `3000` | HTTP port the Express server listens on. |
| `JWT_SECRET` | *(auto-generated)* | *(auto-generated)* | Secret key (16+ chars, 32+ recommended) for signing JWT session tokens. If left blank, a random 64-char hex secret is generated and persisted in SQLite. |
| `COOKIE_SECURE` | `false` | `false` | Set to `true` when serving over HTTPS behind a reverse proxy so auth cookies include the `Secure` attribute. |
| `DATA_DIR` | `/app/data` | `./data` | Directory storing `xlabplayer.db`, extracted cover art (`covers/`), and `secrets/cookies.txt`. |
| `AUDIO_CACHE_DIR` | `/app/data/audio-cache` | `./data/audio-cache` | Persistent disk cache directory for streamed and prefetched audio files. |
| `AUDIO_CACHE_MB` | `2048` | `2048` | Maximum disk audio cache size in MB (`0` disables disk caching). |
| `YT_AD_GATE_MAX_WAIT_MS` | `12000` | `12000` | Max TV ad-gate polling window in ms for interactive playback. |
| `YT_AD_GATE_MAX_WAIT_PREFETCH_MS` | `25000` | `25000` | Max TV ad-gate polling window in ms for background prefetch (clamped `1000-120000`). |
| `YT_DISABLE_FAST_PATH` | `0` | `0` | Set to `1` to never run the `android-vr-fast` strategy or fetch `visitor_data` for it. Even when `0`, `android-vr-fast` auto-disables for 30 minutes after 3 consecutive bot-check rejections. |
| `MUSIC_DIR` | `/music` | `./music_library` | Initial music library path seeded into the database on first boot (can later be changed in **Settings**). |
| `YTDLP_VERSION` | `2026.08.19` | *(Docker build arg)* | Pinned `yt-dlp` release tag installed in the Docker image. Override to test a newer release. |
| `YTDLP_PATH` | `/usr/local/bin/yt-dlp` | `yt-dlp` | Path or command name for the `yt-dlp` binary seeded on first boot. |
| `FFMPEG_PATH` | `/usr/bin/ffmpeg` | `ffmpeg` | Path or command name for the `ffmpeg` binary seeded on first boot. |
| `PUID` | `1000` | *(Docker only)* | Numeric user ID used by `docker-entrypoint.sh` when dropping privileges via `gosu`. |
| `PGID` | `1000` | *(Docker only)* | Numeric group ID used by `docker-entrypoint.sh` when dropping privileges via `gosu`. |

---

## First-Time Setup & Updating

### Initial Admin Setup & Library Scan

1. Open `http://<your-server-ip>:3000` in your browser. On first boot with an empty database, `xlabplayer` displays the initial setup screen to create your **Admin** account.
2. Navigate to **Settings** to verify your **Music Directory** (defaults to `/music` in Docker or `MUSIC_DIR` from `.env`), inspect mount health/permissions, and run **Scan Library** to index tracks and `.m3u`/`.m3u8` playlists.
3. *(Optional)* In **Settings**, create additional **Listener** accounts, toggle per-user download permissions, or upload a Netscape-format `cookies.txt` file for authorized authenticated access to supported sources.

### Virtual and local playlists

- **Virtual (default):** adding an online song saves only its details, and the song streams each time it plays. Every user can make virtual playlists, including listeners without the download permission. Songs already in the library can be added too.
- **Local:** adding an online song downloads it to the music folder first, as before. The choice appears when creating a playlist and only for users with the download permission.
- **Adding songs:** tap **+** on Now Playing, then pick a playlist or type a name to make a new one (new ones are virtual).
- **Save as playlist** on an online playlist makes a virtual copy; **Download playlist** saves the files.
- Playlists that existed before this version, `.m3u` imports and playlists made in Subsonic apps are local.
- Streamed songs need a connection, are not included in `.m3u` exports and do not show in Subsonic apps. Playback still uses the temporary audio cache, which is capped by `AUDIO_CACHE_MB`.

### Live radio

The **Radio** tab plays live stations from the free [Radio Browser](https://www.radio-browser.info/) directory, through the MIT-licensed [radio-browser-api](https://github.com/ivandotv/radio-browser-api) package.

- **Near me** lists the closest stations to a city or ZIP code you type once. The app never asks for the device's location. The typed text goes to the [Open-Meteo](https://open-meteo.com/) place search, and the chosen place is remembered on the device. Without one, popular stations in the listener's country are shown.
- Search by name or genre, filter by country, sort, and star favorites. Favorites and recently played stations are separate for each user.
- **Song on air:** when a station sends titles, Now Playing and the lock screen show the song and artist, and the lyrics button works. Radio lyrics scroll by hand, since the position inside the song is unknown. Stations that send no titles show only their name.
- Streams are relayed through your server so that plain `http` stations also work on the `https` app. Nothing is saved, but each listener uses the station's bitrate (about 58 MB per hour at 128 kbps). Addresses inside your home network are refused.
- Stations that only offer HLS (`.m3u8`) are left out.

### Playlist privacy

Playlists are **private by default**. Each playlist shows a lock (private) or globe (public) icon.

- **Listeners** see their own playlists plus any playlist its owner has made **public**. They can play public playlists but cannot change them.
- **Admins** see every playlist, including other users' private ones, and can edit, delete or change the visibility of any of them.
- Playlists imported from local `.m3u` / `.m3u8` files belong to the admin and start private. Open a playlist's menu, choose **Edit**, and set it to **Public** to share it.
- Change visibility when you create a playlist, or later with **Edit** (the pencil on the playlist page, or the playlist's menu).
- **Share with specific people:** while a playlist is private, **Edit** (or the create dialog) shows a list of listeners you can tick. Those people can see and play the playlist and its songs, but cannot change it; everyone else still cannot see it. Untick someone to hide it from them again. Shared playlists show a people icon. Admins already see everything, so they are not in the list.
- **Duplicate a playlist:** open a playlist's menu and choose **Duplicate**. You get your own private copy (named "… (copy)") that you can rename, change and share however you like. Sharing and visibility are not copied, local `.m3u` links are not copied, and songs you cannot access are skipped. Works on your own, public and shared playlists.
- When upgrading from an older version, all existing playlists become private, so listeners stop seeing local playlists until you make them public or share them.

### Limiting what a listener can browse

By default a listener can browse the whole music library. In **Settings → Users** each listener has a **Whole Library** switch (and new users have a "Can browse the whole library" checkbox). Turn it off and that listener only sees:

- songs in **public** playlists, playlists **shared with them**, and their **own** playlists,
- songs they have **liked**, and
- songs they **downloaded or uploaded** themselves.

Everything else disappears for them: the song list, search, albums and artists, playing by direct link, lyrics, autoplay suggestions and "already in your library" hints. Making a playlist public or private immediately shows or hides its songs for limited listeners. Admins always see everything, and the duplicate cleaner is only available to users with whole-library access.

- When upgrading, **existing listeners keep whole-library access** so nothing changes by surprise; switch it off per user. Users created afterwards start limited unless you tick the checkbox.
- Listeners only see their own download jobs; admins see all of them.
- Cover image URLs are not login-protected (they are unguessable file names), so a hidden song's cover is not listed anywhere but could be loaded by someone who already knows its file name.

### Who is online

In **Settings → Users** (admins only) each user shows a small status: **Online · playing Artist – Song**, **Online**, or **Offline · last active 2 h ago**, plus their **last sign-in** date. Each open player sends a small heartbeat every 30 seconds while the app is open; a user counts as online for about a minute after the last one. Last sign-in is recorded from the next time someone signs in with their password, so it shows "not recorded yet" until then.

### Subsonic API (Symfonium, Home Assistant, HTPC apps)

xlabplayer speaks the Subsonic / OpenSubsonic API at `/rest`, so any Subsonic-compatible app can browse and play your library: Symfonium, Ultrasonic, DSub, Feishin, Navidrome-style clients, Home Assistant integrations and HTPC front ends.

1. Open **Settings → Subsonic API** and click **Create app password**. It is shown once.
2. In your app, add a Subsonic / OpenSubsonic server with the **Server** address shown there, your **username** and the **app password**.

What you get: artists, albums, songs, search, covers, streaming, your playlists (create, rename, add and remove songs, delete), starred songs (the app's "liked" songs) and play history (scrobbles).

- **Same rules as the web app.** Users only see the songs and playlists they are allowed to see (see *Limiting what a listener can browse*). Downloads in apps need the user's download permission.
- **Separate app password.** Subsonic's login scheme needs the password in readable form on the server, so it never uses your normal password. The app password only works for `/rest`, never for the web app or admin pages, and is stored encrypted. **Create new app password** signs out every app using the old one; **Turn off** disables Subsonic for that user. Repeated wrong logins are temporarily blocked.
- **Library songs only.** Playlists and browsing cover songs in your music library; songs that are only streamed from online sources are not part of it.
- **No transcoding.** Songs are streamed as stored.
- **Reaching it from outside your home.** Most Subsonic apps cannot present a client certificate. If your domain is behind mTLS, use the local address on your home network, or exclude `/rest` from the mTLS rule at your proxy (the app password and login throttling still apply).

### Updating `xlabplayer`

**Docker Compose:**
```bash
cd /opt/xlab-player
docker compose pull && docker compose up -d
```

Built from source? Run `git pull` and then `docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.

**Bare-Metal (`systemd`):**
```bash
cd /opt/xlab-player
git pull
npm ci && npm run build
sudo systemctl restart xlabplayer
```

### `yt-dlp` Version Pin & Testing Newer Versions

Docker builds pin `yt-dlp` to **`2026.08.19`** (with `--no-update` in `/etc/yt-dlp.conf`) because newer releases can reintroduce slow playback starts associated with upstream playback changes.

If upstream extractor changes break playback or you want to test a newer release:

- **Override via `.env` and rebuild (Docker Compose):**
  Set `YTDLP_VERSION=<release-tag>` (for example `YTDLP_VERSION=2026.09.01`) in `.env`, then run:
  ```bash
  docker compose build --no-cache && docker compose up -d
  ```
- **One-off build argument override (Docker Compose):**
  ```bash
  docker compose build --build-arg YTDLP_VERSION=<release-tag> --no-cache && docker compose up -d
  ```
- **Temporary in-place update inside a running container (resets on recreate):**
  ```bash
  docker compose exec -u root xlabplayer /usr/local/bin/yt-dlp -U
  ```
- **Bare-Metal Linux:**
  Download a specific release tag directly (recommended so you can easily roll back to `2026.08.19`):
  ```bash
  sudo curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/download/<release-tag>/yt-dlp -o /usr/local/bin/yt-dlp
  sudo chmod a+rx /usr/local/bin/yt-dlp
  ```
  *(You can also run `yt-dlp -U` from the **Settings** page when running bare-metal with write permissions to the binary.)*

---

## Automatic Audio Quality (Always On)

Audio quality optimizations run automatically with no settings or environment flags required:

- **Better online source matching:** Catalog/metadata matches evaluate `ytsearch8:<title> <artist>` flat results using normalized title similarity, channel-only artist comparison, duration proximity, whole-word wrong-version penalties (live, cover, karaoke, remix, slowed/reverb, etc. in both directions), and official/`- Topic`/VEVO source preference. Only matches scoring `>= 0.40` are saved in the 14-day `track_video_map` cache.
- **Background audio QC & auto-rejection:** After a cached stream finishes filling, a single low-priority background `ffmpeg` EBU R128 pass measures integrated loudness (LUFS), true peak, duration, and momentary loudness once per video (skipping while the resolver queue is busy). Artist+title matches that are nearly silent, have a sustained `>= 12 dB` level drop covering `>= 25%` (`>= 20s`), or diverge from the requested duration by more than `max(15s, 8%)` are automatically evicted and recorded in `track_video_rejects` (capped at 2 rejections per track) so the next best candidate is selected on subsequent plays. Admins can inspect aggregate stats at `GET /api/yt-stream/qc-summary`.
- **Track-start loudness normalization:** At the start of each track, the player queries `GET /api/yt-stream/loudness` (cached in memory) and attenuates louder-than-`-14 LUFS` tracks via `audio.volume = userVolume * min(1, 10^((-14 - lufs) / 20))` with a smooth 150 ms ramp, without boosting quiet tracks or altering the stored/remote user volume.
- **Native-codec library downloads:** Authorized songs and online playlists downloaded to the library use `bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/worst[acodec!=none]` with no bitrate cap and no re-encoding; video fallbacks are remuxed to audio-only via stream copy (`-vn -c:a copy`). Streaming format selection is unchanged.


## Responsible Use & Third-Party Services

xlabplayer is an independent, self-hosted media player and is not affiliated with or endorsed by any third-party streaming service. It does not grant rights to third-party content. Use online playback, caching and downloads only where authorized by the rights holder, applicable law and the relevant service terms. Third-party dependencies, including yt-dlp and FFmpeg, retain their respective licenses and attribution.
