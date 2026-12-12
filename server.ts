import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.set('trust proxy', 1);

// If Discord's Activity proxy ever forwards a leading /.proxy prefix, normalize it cleanly
app.use((req, _res, next) => {
  if (req.url === '/.proxy') {
    req.url = '/';
  } else if (req.url.startsWith('/.proxy/')) {
    req.url = req.url.slice('/.proxy'.length);
  }
  next();
});

// --- Discord Ed25519 Signature Verification & Room State Validation Constants ---

const VALID_VISUALIZER_MODES = new Set([
  'ambience',
  'wmp-starburst',
  'firestorm',
  'aurora',
  'eclipse',
  'kaleidoscope',
  'electric-nebula',
  'planet-earth',
  'fractal-spiral',
  'liquid-chrome',
  'optical-vortex',
  'escher-cubes',
  'optical-beans',
  'cafe-wall',
  'optical-chess',
  'optical-curves',
  'kametanjo',
  'optical-lines',
  'escher-color',
  'escher-weave',
  'vitriol-mandala',
  'prayer-wheel',
  'all-seeing-eye',
  'neon-heart',
  'bio-cells',
  'cloud-drift',
  'chroma-wash',
  'reef-aquarium',
  'moss-scales',
  'ancient-ruins',
  'mosaic-kite',
  'iron-wrenches',
  'retro-mask',
  'alchemy',
  'milkdrop-vortex',
  'starfield-tunnel',
  'geiss-plasma',
  'avs-fractal',
  'battery',
  'bars-waves',
  'scope',
  'plenoptic',
]);

const VALID_COLOR_IDS = new Set([
  'cycle',
  'cobalt',
  'emerald',
  'violet',
  'amber',
  'crimson',
  'rose',
  'custom',
]);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ROOM_ID_RE = /^[A-Za-z0-9_-]{2,80}$/;

interface RoomParticipant {
  id: string;
  name: string;
  avatarUrl?: string;
  source: 'discord' | 'web';
}

interface RoomQueueTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec: number;
  platform:
    | 'spotify'
    | 'apple-music'
    | 'soundcloud'
    | 'youtube'
    | 'tidal'
    | 'bandcamp'
    | 'amazon-music'
    | 'deezer'
    | 'live-capture'
    | 'local'
    | 'synth';
  artworkUrl?: string;
  audioUrl?: string;
  externalUrl?: string;
  embedUrl?: string | null;
  synthPresetId?: 'y2k-trance' | 'jungle-97' | 'acid-303' | 'triphop-01';
  requestedBy?: string;
  spotifyUri?: string;
  spotifyId?: string;
  explicit?: boolean;
  mediaType?: 'track' | 'episode';
  showName?: string;
}

const BUILTIN_ROOM_DEMO_TRACKS: RoomQueueTrack[] = [
  {
    id: 'synth-y2k-trance',
    title: 'Late Night Drive',
    artist: 'Built-in Demo',
    album: 'Synth Demos',
    durationSec: 224,
    platform: 'synth',
    synthPresetId: 'y2k-trance',
  },
  {
    id: 'synth-jungle-97',
    title: 'Fast Breakbeat',
    artist: 'Built-in Demo',
    album: 'Synth Demos',
    durationSec: 210,
    platform: 'synth',
    synthPresetId: 'jungle-97',
  },
  {
    id: 'synth-acid-303',
    title: 'Bassline Groove',
    artist: 'Built-in Demo',
    album: 'Synth Demos',
    durationSec: 196,
    platform: 'synth',
    synthPresetId: 'acid-303',
  },
  {
    id: 'synth-triphop-01',
    title: 'Chill Lounge',
    artist: 'Built-in Demo',
    album: 'Synth Demos',
    durationSec: 240,
    platform: 'synth',
    synthPresetId: 'triphop-01',
  },
];

const VISUALIZER_STYLE_ALIASES: Array<{ id: string; aliases: string[] }> = [
  { id: 'ambience', aliases: ['water', 'ambience', 'ripple', 'ripples'] },
  { id: 'wmp-starburst', aliases: ['starburst', 'wmp-starburst', 'burst'] },
  { id: 'firestorm', aliases: ['firestorm', 'fire', 'flame', 'flames'] },
  { id: 'aurora', aliases: ['aurora', 'lights', 'northern'] },
  { id: 'eclipse', aliases: ['eclipse', 'solar', 'sun'] },
  { id: 'kaleidoscope', aliases: ['kaleidoscope', 'kaleid', 'mirror'] },
  { id: 'electric-nebula', aliases: ['nebula', 'electric-nebula', 'electric', 'lightning'] },
  { id: 'planet-earth', aliases: ['earth', 'planet', 'planet-earth', 'globe', 'world'] },
  { id: 'fractal-spiral', aliases: ['fractal', 'spiral', 'fractal-spiral'] },
  { id: 'liquid-chrome', aliases: ['chrome', 'liquid-chrome', 'mercury', 'metal'] },
  { id: 'optical-vortex', aliases: ['vortex', 'optical', 'optical-vortex', 'hypno'] },
  { id: 'escher-cubes', aliases: ['escher', 'cubes', 'escher-cubes', 'cube'] },
  { id: 'optical-beans', aliases: ['beans', 'optical-beans'] },
  { id: 'cafe-wall', aliases: ['cafe', 'cafe-wall', 'wall'] },
  { id: 'optical-chess', aliases: ['chess', 'warp-chess', 'optical-chess'] },
  { id: 'optical-curves', aliases: ['curves', 'optical-curves'] },
  { id: 'kametanjo', aliases: ['kametanjo'] },
  { id: 'optical-lines', aliases: ['parallel', 'parallel-drift', 'optical-lines'] },
  { id: 'escher-color', aliases: ['color-cubes', 'escher-color'] },
  { id: 'escher-weave', aliases: ['sticks', 'woven-sticks', 'escher-weave'] },
  { id: 'vitriol-mandala', aliases: ['vitriol', 'vitriol-mandala'] },
  { id: 'prayer-wheel', aliases: ['prayer', 'prayer-wheel', 'wheel'] },
  { id: 'all-seeing-eye', aliases: ['eye', 'cosmic-eye', 'eyeball', 'all-seeing-eye'] },
  { id: 'neon-heart', aliases: ['heart', 'pulse-heart', 'neon-heart'] },
  { id: 'bio-cells', aliases: ['cells', 'bio-cells'] },
  { id: 'cloud-drift', aliases: ['clouds', 'dream-clouds', 'cloud-drift', 'sky'] },
  { id: 'chroma-wash', aliases: ['chroma', 'chroma-wash', 'wash', 'colors'] },
  { id: 'reef-aquarium', aliases: ['reef', 'deep-reef', 'fish', 'reef-aquarium'] },
  { id: 'moss-scales', aliases: ['moss', 'scales', 'organic-scales', 'moss-scales'] },
  { id: 'ancient-ruins', aliases: ['ruins', 'ancient-ruins', 'facade'] },
  { id: 'mosaic-kite', aliases: ['kite', 'kite-mosaic', 'mosaic-kite'] },
  { id: 'iron-wrenches', aliases: ['gearworks', 'wrenches', 'iron-wrenches'] },
  { id: 'retro-mask', aliases: ['mask', 'pop-mask', 'retro-mask'] },
  { id: 'alchemy', aliases: ['silk', 'liquid-silk', 'alchemy'] },
  { id: 'milkdrop-vortex', aliases: ['swirl', 'color-swirl', 'milkdrop', 'milkdrop-vortex'] },
  { id: 'starfield-tunnel', aliases: ['tunnel', 'star-tunnel', 'starfield', 'starfield-tunnel'] },
  { id: 'geiss-plasma', aliases: ['lava', 'lava-lamp', 'plasma', 'geiss-plasma'] },
  { id: 'avs-fractal', aliases: ['rings', 'glowing-rings', 'avs-fractal'] },
  { id: 'battery', aliases: ['pulse', 'pulse-ring', 'battery'] },
  { id: 'bars-waves', aliases: ['bars', 'classic-bars', 'bars-waves', 'eq'] },
  { id: 'scope', aliases: ['wave', 'sound-wave', 'scope', 'oscilloscope'] },
  { id: 'plenoptic', aliases: ['orb', 'crystal', 'crystal-orb', 'plenoptic'] },
];

const COLOR_ALIASES: Array<{ id: string; aliases: string[] }> = [
  { id: 'cycle', aliases: ['auto', 'cycle', 'rainbow', 'default'] },
  { id: 'cobalt', aliases: ['blue', 'cobalt', 'cyan', 'sky'] },
  { id: 'emerald', aliases: ['green', 'emerald', 'lime', 'mint'] },
  { id: 'violet', aliases: ['purple', 'violet', 'indigo'] },
  { id: 'amber', aliases: ['gold', 'amber', 'yellow', 'orange'] },
  { id: 'crimson', aliases: ['red', 'crimson', 'fire'] },
  { id: 'rose', aliases: ['pink', 'rose', 'magenta'] },
];

interface RoomState {
  roomId: string;
  visualizerMode: string;
  visualizerColorId: string;
  customColorHex: string;
  isPlaying: boolean;
  trackTitle: string;
  trackArtist: string;
  trackId?: string;
  queue: RoomQueueTrack[];
  queueIndex: number;
  lastCommandNotice?: string;
  updatedBy?: string;
  updatedAt: number;
  lastActivityAt: number;
  clients: Map<WebSocket, RoomParticipant>;
}

const rooms = new Map<string, RoomState>();

function getOrCreateRoom(roomId: string): RoomState {
  let room = rooms.get(roomId);
  if (!room) {
    if (rooms.size >= 500) {
      // Evict oldest inactive room
      let oldestKey: string | null = null;
      let oldestTime = Infinity;
      for (const [k, r] of rooms.entries()) {
        if (r.clients.size === 0 && r.lastActivityAt < oldestTime) {
          oldestTime = r.lastActivityAt;
          oldestKey = k;
        }
      }
      if (oldestKey) rooms.delete(oldestKey);
    }
    room = {
      roomId,
      visualizerMode: 'ambience',
      visualizerColorId: 'cycle',
      customColorHex: '#38bdf8',
      isPlaying: true,
      trackTitle: BUILTIN_ROOM_DEMO_TRACKS[0].title,
      trackArtist: BUILTIN_ROOM_DEMO_TRACKS[0].artist,
      trackId: BUILTIN_ROOM_DEMO_TRACKS[0].id,
      queue: [],
      queueIndex: 0,
      updatedAt: Date.now(),
      lastActivityAt: Date.now(),
      clients: new Map(),
    };
    rooms.set(roomId, room);
  }
  return room;
}

function serializeRoom(room: RoomState) {
  return {
    roomId: room.roomId,
    visualizerMode: room.visualizerMode,
    visualizerColorId: room.visualizerColorId,
    customColorHex: room.customColorHex,
    isPlaying: room.isPlaying,
    trackTitle: room.trackTitle,
    trackArtist: room.trackArtist,
    trackId: room.trackId,
    queue: room.queue,
    queueIndex: room.queueIndex,
    lastCommandNotice: room.lastCommandNotice,
    updatedBy: room.updatedBy,
    updatedAt: room.updatedAt,
    participants: Array.from(room.clients.values()),
  };
}

function broadcastRoomState(room: RoomState, exclude?: WebSocket): void {
  const payload = JSON.stringify({
    type: 'room:state',
    state: serializeRoom(room),
  });
  for (const client of room.clients.keys()) {
    if (client !== exclude && client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

async function searchItunesPlayableTrack(
  term: string,
  requestedBy?: string,
  platformOverride?: RoomQueueTrack['platform'],
  externalUrlOverride?: string,
): Promise<RoomQueueTrack | null> {
  const cleanTerm = term.trim().slice(0, 140);
  if (!cleanTerm) return null;
  const url = new URL('https://itunes.apple.com/search');
  url.searchParams.set('term', cleanTerm);
  url.searchParams.set('media', 'music');
  url.searchParams.set('entity', 'song');
  url.searchParams.set('limit', '5');

  const resp = await fetch(url.toString());
  if (!resp.ok) return null;
  const data = (await resp.json()) as {
    results?: Array<{
      trackId: number;
      trackName: string;
      artistName: string;
      collectionName?: string;
      artworkUrl100?: string;
      previewUrl?: string;
      trackTimeMillis?: number;
      trackViewUrl?: string;
    }>;
  };
  const hit = (data.results ?? []).find((item) => Boolean(item.previewUrl));
  if (!hit || !hit.previewUrl) return null;
  return {
    id: `vc-${hit.trackId}-${Date.now().toString(36)}`,
    title: hit.trackName,
    artist: hit.artistName,
    album: hit.collectionName || '',
    durationSec: 30,
    platform: platformOverride || 'apple-music',
    artworkUrl: (hit.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
    audioUrl: `/api/audio-proxy?url=${encodeURIComponent(hit.previewUrl)}`,
    externalUrl: externalUrlOverride || hit.trackViewUrl || '',
    requestedBy,
  };
}

async function resolveVoiceTrack(queryOrUrl: string, requestedBy?: string): Promise<RoomQueueTrack | null> {
  const trimmed = queryOrUrl.trim().slice(0, 320);
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();

      if (host === 'music.apple.com' || host === 'itunes.apple.com') {
        const idParam = parsed.searchParams.get('i');
        const pathIds = parsed.pathname.match(/\/(\d+)(?:\/|$)/);
        const trackId = idParam || pathIds?.[1];
        if (trackId) {
          const lookup = await fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(trackId)}`);
          if (lookup.ok) {
            const json = (await lookup.json()) as {
              results?: Array<{
                trackId?: number;
                trackName?: string;
                collectionName?: string;
                artistName?: string;
                artworkUrl100?: string;
                previewUrl?: string;
              }>;
            };
            const hit = (json.results ?? []).find((r) => Boolean(r.previewUrl)) || json.results?.[0];
            if (hit) {
              return {
                id: `vc-apple-${hit.trackId || trackId}-${Date.now().toString(36)}`,
                title: hit.trackName || hit.collectionName || 'Apple Music Track',
                artist: hit.artistName || 'Apple Music',
                artworkUrl: (hit.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
                durationSec: 30,
                platform: 'apple-music',
                audioUrl: hit.previewUrl ? `/api/audio-proxy?url=${encodeURIComponent(hit.previewUrl)}` : undefined,
                externalUrl: parsed.toString(),
                requestedBy,
              };
            }
          }
        }
      }

      if (host === 'open.spotify.com' || host === 'play.spotify.com') {
        const oembed = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(parsed.toString())}`);
        const data = oembed.ok
          ? ((await oembed.json()) as { title?: string; author_name?: string; thumbnail_url?: string })
          : {};
        if (data.title) {
          const searchTerm = `${data.title} ${data.author_name || ''}`.trim();
          const playable = await searchItunesPlayableTrack(searchTerm, requestedBy, 'spotify', parsed.toString());
          if (playable) {
            if (data.thumbnail_url && !playable.artworkUrl) playable.artworkUrl = data.thumbnail_url;
            return playable;
          }
          return {
            id: `vc-sp-${Date.now().toString(36)}`,
            title: data.title,
            artist: data.author_name || 'Spotify',
            artworkUrl: data.thumbnail_url || '',
            durationSec: 180,
            platform: 'spotify',
            externalUrl: parsed.toString(),
            requestedBy,
          };
        }
      }

      if (host === 'www.youtube.com' || host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtu.be') {
        const oembed = await fetch(
          `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(parsed.toString())}`,
        );
        const data = oembed.ok
          ? ((await oembed.json()) as { title?: string; author_name?: string; thumbnail_url?: string })
          : {};
        if (data.title) {
          const cleanTitle = data.title
            .replace(/\(official.*?\)|\[official.*?\]|\(lyrics.*?\)|\[lyrics.*?\]|\(audio.*?\)/gi, '')
            .trim();
          const playable = await searchItunesPlayableTrack(cleanTitle, requestedBy, 'youtube', parsed.toString());
          if (playable) return playable;
          return {
            id: `vc-yt-${Date.now().toString(36)}`,
            title: data.title,
            artist: data.author_name || 'YouTube',
            artworkUrl: data.thumbnail_url || '',
            durationSec: 180,
            platform: 'youtube',
            externalUrl: parsed.toString(),
            requestedBy,
          };
        }
      }

      if (host === 'soundcloud.com' || host === 'www.soundcloud.com' || host === 'm.soundcloud.com') {
        const oembed = await fetch(
          `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(parsed.toString())}`,
        );
        const data = oembed.ok
          ? ((await oembed.json()) as { title?: string; author_name?: string; thumbnail_url?: string })
          : {};
        if (data.title) {
          const playable = await searchItunesPlayableTrack(
            `${data.title} ${data.author_name || ''}`.trim(),
            requestedBy,
            'soundcloud',
            parsed.toString(),
          );
          if (playable) return playable;
          return {
            id: `vc-sc-${Date.now().toString(36)}`,
            title: data.title,
            artist: data.author_name || 'SoundCloud',
            artworkUrl: data.thumbnail_url || '',
            durationSec: 180,
            platform: 'soundcloud',
            externalUrl: parsed.toString(),
            requestedBy,
          };
        }
      }
    } catch {
      // Fall through to text search
    }
  }

  return searchItunesPlayableTrack(trimmed, requestedBy);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

async function resolveTracksBatch<T>(
  items: T[],
  resolver: (item: T, index: number) => Promise<RoomQueueTrack | null>,
  concurrency = 5,
): Promise<RoomQueueTrack[]> {
  const out: Array<RoomQueueTrack | null> = new Array(items.length).fill(null);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      try {
        out[idx] = await resolver(items[idx], idx);
      } catch {
        out[idx] = null;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return out.filter((t): t is RoomQueueTrack => Boolean(t));
}

async function unpackSpotifyCollectionWithToken(
  kind: 'playlist' | 'album',
  id: string,
  token: string,
  requestedBy?: string,
): Promise<{ tracks: RoomQueueTrack[]; playlistTitle?: string } | null> {
  const endpoint =
    kind === 'playlist'
      ? `https://api.spotify.com/v1/playlists/${encodeURIComponent(id)}?fields=name,images,tracks.items(track(id,uri,name,explicit,duration_ms,preview_url,external_urls,artists(name),album(name,images)))`
      : `https://api.spotify.com/v1/albums/${encodeURIComponent(id)}`;

  const resp = await fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } });
  if (!resp.ok) return null;

  const data = (await resp.json()) as {
    name?: string;
    images?: Array<{ url: string }>;
    tracks?: {
      items?: Array<{
        id?: string;
        uri?: string;
        name?: string;
        explicit?: boolean;
        duration_ms?: number;
        preview_url?: string | null;
        external_urls?: { spotify?: string };
        artists?: Array<{ name: string }>;
        album?: { name?: string; images?: Array<{ url: string }> };
        track?: {
          id?: string;
          uri?: string;
          name?: string;
          explicit?: boolean;
          duration_ms?: number;
          preview_url?: string | null;
          external_urls?: { spotify?: string };
          artists?: Array<{ name: string }>;
          album?: { name?: string; images?: Array<{ url: string }> };
        } | null;
      }>;
    };
  };

  // Spotify Design Guidelines: never show more than 20 items in a content set
  const rawItems = (data.tracks?.items ?? [])
    .map((entry) => (kind === 'playlist' ? entry.track : entry))
    .filter((t): t is NonNullable<typeof t> => Boolean(t && t.name))
    .slice(0, 20);

  if (rawItems.length === 0) return null;
  const fallbackArt = data.images?.[0]?.url || '';

  const tracks = await resolveTracksBatch(rawItems, async (item, idx) => {
    const artist = item.artists?.map((a) => a.name).join(', ') || 'Spotify';
    const title = item.name || 'Spotify Track';
    let audioUrl: string | undefined = item.preview_url
      ? `/api/audio-proxy?url=${encodeURIComponent(item.preview_url)}`
      : undefined;

    // Resolve an audio preview fallback for the first 12 tracks so non-Premium & VC listeners hear audio immediately
    if (!audioUrl && idx < 12) {
      const fallback = await searchItunesPlayableTrack(`${title} ${artist}`, requestedBy, 'spotify');
      if (fallback?.audioUrl) audioUrl = fallback.audioUrl;
    }

    return {
      id: `sp-${item.id || idx}-${Date.now().toString(36)}`,
      spotifyId: item.id,
      title,
      artist,
      album: item.album?.name || data.name || '',
      durationSec: Math.max(15, Math.round((item.duration_ms ?? 180_000) / 1000)),
      platform: 'spotify' as const,
      artworkUrl: item.album?.images?.[0]?.url || fallbackArt,
      audioUrl,
      externalUrl: item.external_urls?.spotify || '',
      spotifyUri: item.uri,
      explicit: Boolean(item.explicit),
      mediaType: 'track' as const,
      requestedBy,
    };
  });

  return { tracks, playlistTitle: data.name };
}

async function unpackPublicSpotifyEmbed(
  kind: 'playlist' | 'album',
  id: string,
  requestedBy?: string,
): Promise<{ tracks: RoomQueueTrack[]; playlistTitle?: string } | null> {
  const resp = await fetch(`https://open.spotify.com/embed/${kind}/${encodeURIComponent(id)}`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; WMPVisualizer/1.0)' },
  });
  if (!resp.ok) return null;
  const html = await resp.text();
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!nextDataMatch?.[1]) return null;

  const parsed = JSON.parse(nextDataMatch[1]) as {
    props?: {
      pageProps?: {
        state?: {
          data?: {
            entity?: {
              name?: string;
              title?: string;
              coverArt?: { sources?: Array<{ url?: string }> };
              trackList?: Array<{
                uri?: string;
                title?: string;
                subtitle?: string;
                duration?: number;
                audioPreview?: { url?: string } | null;
              }>;
            };
          };
        };
      };
    };
  };

  const entity = parsed?.props?.pageProps?.state?.data?.entity;
  const list = (entity?.trackList ?? []).slice(0, 15);
  if (list.length === 0) return null;

  const coverUrl = entity?.coverArt?.sources?.[0]?.url || '';
  const playlistTitle = entity?.title || entity?.name || 'Spotify Playlist';

  const tracks = await resolveTracksBatch(list, async (entry, idx) => {
    const title = (entry.title || '').trim();
    const artist = (entry.subtitle || 'Spotify').replace(/\u00a0/g, ' ').trim();
    if (!title) return null;

    let audioUrl: string | undefined;
    const preview = entry.audioPreview?.url;
    if (preview && preview.startsWith('https://p.scdn.co/')) {
      audioUrl = `/api/audio-proxy?url=${encodeURIComponent(preview)}`;
    } else {
      const hit = await searchItunesPlayableTrack(`${title} ${artist}`, requestedBy, 'spotify');
      if (hit?.audioUrl) {
        audioUrl = hit.audioUrl;
      }
    }

    if (!audioUrl && !entry.uri) return null;

    return {
      id: `sp-pub-${idx}-${Date.now().toString(36)}`,
      title,
      artist,
      album: playlistTitle,
      durationSec: audioUrl ? 30 : Math.max(30, Math.round((entry.duration ?? 180_000) / 1000)),
      platform: 'spotify' as const,
      artworkUrl: coverUrl,
      audioUrl,
      externalUrl: entry.uri?.startsWith('spotify:track:')
        ? `https://open.spotify.com/track/${entry.uri.split(':')[2]}`
        : `https://open.spotify.com/${kind}/${id}`,
      spotifyUri: entry.uri,
      requestedBy,
    };
  });

  return tracks.length > 0 ? { tracks, playlistTitle } : null;
}

async function resolveVoiceTracks(
  queryOrUrl: string,
  requestedBy?: string,
  spotifyToken?: string | null,
): Promise<{ tracks: RoomQueueTrack[]; playlistTitle?: string }> {
  const trimmed = queryOrUrl.trim().slice(0, 420);
  if (!trimmed) return { tracks: [] };

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();

      // 1. Spotify Playlist or Album URL -> unpack all tracks
      if (host === 'open.spotify.com' || host === 'play.spotify.com') {
        const colMatch = parsed.pathname.match(/\/(playlist|album)\/([A-Za-z0-9]+)/);
        if (colMatch) {
          const kind = colMatch[1] as 'playlist' | 'album';
          const colId = colMatch[2];
          if (spotifyToken) {
            const fromApi = await unpackSpotifyCollectionWithToken(kind, colId, spotifyToken, requestedBy);
            if (fromApi && fromApi.tracks.length > 0) return fromApi;
          }
          const fromEmbed = await unpackPublicSpotifyEmbed(kind, colId, requestedBy);
          if (fromEmbed && fromEmbed.tracks.length > 0) return fromEmbed;
        }
      }

      // 2. Apple Music Album / Collection URL (without ?i= single track) -> unpack album songs
      if ((host === 'music.apple.com' || host === 'itunes.apple.com') && !parsed.searchParams.get('i')) {
        const pathIds = parsed.pathname.match(/\/(\d+)(?:\/|$)/);
        const collectionId = pathIds?.[1];
        if (collectionId) {
          const lookup = await fetch(
            `https://itunes.apple.com/lookup?id=${encodeURIComponent(collectionId)}&entity=song&limit=25`,
          );
          if (lookup.ok) {
            const json = (await lookup.json()) as {
              results?: Array<{
                wrapperType?: string;
                collectionName?: string;
                trackId?: number;
                trackName?: string;
                artistName?: string;
                artworkUrl100?: string;
                previewUrl?: string;
                trackViewUrl?: string;
              }>;
            };
            const items = json.results ?? [];
            const header = items.find((r) => r.wrapperType === 'collection');
            const songs = items.filter((r) => r.wrapperType === 'track' && Boolean(r.previewUrl)).slice(0, 20);
            if (songs.length > 1) {
              const tracks: RoomQueueTrack[] = songs.map((s, idx) => ({
                id: `vc-apple-${s.trackId || idx}-${Date.now().toString(36)}`,
                title: s.trackName || 'Apple Music Track',
                artist: s.artistName || 'Apple Music',
                album: s.collectionName || header?.collectionName || '',
                durationSec: 30,
                platform: 'apple-music',
                artworkUrl: (s.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
                audioUrl: `/api/audio-proxy?url=${encodeURIComponent(s.previewUrl!)}`,
                externalUrl: s.trackViewUrl || parsed.toString(),
                requestedBy,
              }));
              return { tracks, playlistTitle: header?.collectionName || 'Apple Music Album' };
            }
          }
        }
      }

      // 3. YouTube Playlist URL (?list=...) -> unpack tracks from official YouTube playlist feed
      if (
        (host === 'www.youtube.com' || host === 'youtube.com' || host === 'music.youtube.com') &&
        parsed.searchParams.get('list')
      ) {
        const listId = parsed.searchParams.get('list')!.trim();
        if (/^[A-Za-z0-9_-]{8,80}$/.test(listId)) {
          const feedResp = await fetch(
            `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(listId)}`,
          );
          if (feedResp.ok) {
            const xml = await feedResp.text();
            const feedTitleMatch = xml.match(/<title>([\s\S]*?)<\/title>/);
            const playlistTitle = feedTitleMatch ? decodeXmlEntities(feedTitleMatch[1].trim()) : 'YouTube Playlist';
            const entryMatches = Array.from(xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)).slice(0, 12);
            const entries = entryMatches
              .map((m) => {
                const titleM = m[1].match(/<title>([\s\S]*?)<\/title>/);
                const linkM = m[1].match(/<link[^>]+href="([^"]+)"/);
                return {
                  title: titleM ? decodeXmlEntities(titleM[1].trim()) : '',
                  url: linkM ? linkM[1] : parsed.toString(),
                };
              })
              .filter((e) => Boolean(e.title));

            if (entries.length > 0) {
              const tracks = await resolveTracksBatch(entries, async (entry) => {
                const clean = entry.title
                  .replace(/\(official.*?\)|\[official.*?\]|\(lyrics.*?\)|\[lyrics.*?\]|\(audio.*?\)|\(music video\)/gi, '')
                  .trim();
                return searchItunesPlayableTrack(clean || entry.title, requestedBy, 'youtube', entry.url);
              });
              if (tracks.length > 0) {
                return { tracks, playlistTitle };
              }
            }
          }
        }
      }
    } catch {
      // Fall through to single track resolver
    }
  }

  const single = await resolveVoiceTrack(trimmed, requestedBy);
  return { tracks: single ? [single] : [] };
}

function matchVisualizerStyle(raw: string): string | null {
  const q = raw.trim().toLowerCase();
  if (!q) return null;
  if (VALID_VISUALIZER_MODES.has(q)) return q;
  for (const entry of VISUALIZER_STYLE_ALIASES) {
    if (entry.aliases.some((alias) => alias === q || alias.includes(q) || q.includes(alias))) {
      return entry.id;
    }
  }
  return null;
}

function matchVisualizerColor(raw: string): { colorId: string; customHex?: string } | null {
  const q = raw.trim().toLowerCase();
  if (!q) return null;
  if (HEX_COLOR_RE.test(q)) {
    return { colorId: 'custom', customHex: q };
  }
  if (VALID_COLOR_IDS.has(q)) {
    return { colorId: q };
  }
  for (const entry of COLOR_ALIASES) {
    if (entry.aliases.some((alias) => alias === q || alias.startsWith(q))) {
      return { colorId: entry.id };
    }
  }
  return null;
}

interface VoiceCommandResult {
  ok: boolean;
  message: string;
  state: ReturnType<typeof serializeRoom>;
}

async function executeVoiceCommand(
  room: RoomState,
  rawCommand: string,
  requesterName = 'Listener',
  spotifyToken?: string | null,
): Promise<VoiceCommandResult> {
  const cleaned = rawCommand.trim().slice(0, 440);
  if (!cleaned) {
    return { ok: false, message: 'Enter a command like V!P <song or playlist URL>, V!Next, V!Pause, V!Queue, or V!Style <name>.', state: serializeRoom(room) };
  }

  // Strip optional V!, !, or / prefix so users can type "V!P song", "v!next", "!next", or "next"
  const withoutPrefix = cleaned.replace(/^(?:v!|!|\/)/i, '').trim();
  const spaceIdx = withoutPrefix.search(/\s/);
  const cmd = (spaceIdx === -1 ? withoutPrefix : withoutPrefix.slice(0, spaceIdx)).toLowerCase();
  const arg = spaceIdx === -1 ? '' : withoutPrefix.slice(spaceIdx + 1).trim();

  const touch = (notice: string) => {
    room.lastCommandNotice = notice;
    room.updatedBy = requesterName;
    room.updatedAt = Date.now();
    room.lastActivityAt = Date.now();
    broadcastRoomState(room);
  };

  // V!P / V!Play / V!PlayNow <song or playlist url>
  if (cmd === 'p' || cmd === 'play' || cmd === 'vp' || cmd === 'add' || cmd === 'pn' || cmd === 'playnow') {
    if (!arg) {
      if (cmd === 'play' && room.queue.length > 0) {
        room.isPlaying = true;
        const notice = `${requesterName} resumed playback.`;
        touch(notice);
        return { ok: true, message: notice, state: serializeRoom(room) };
      }
      return {
        ok: false,
        message: 'Usage: V!P <song name or Spotify/Apple/YouTube song or playlist URL>',
        state: serializeRoom(room),
      };
    }

    const { tracks, playlistTitle } = await resolveVoiceTracks(arg, requesterName, spotifyToken);
    if (tracks.length === 0) {
      return {
        ok: false,
        message: `Could not find playable tracks for "${arg}". Try another song title or public playlist URL.`,
        state: serializeRoom(room),
      };
    }

    const shouldPlayImmediately =
      cmd === 'pn' ||
      cmd === 'playnow' ||
      room.queue.length === 0 ||
      !room.isPlaying ||
      !room.trackId ||
      room.trackId.startsWith('synth-');

    const startIndex = room.queue.length;
    for (const track of tracks) {
      if (room.queue.length >= 60) {
        room.queue.shift();
        room.queueIndex = Math.max(0, room.queueIndex - 1);
      }
      room.queue.push(track);
    }

    const firstAddedIdx = Math.min(startIndex, room.queue.length - tracks.length);
    const firstTrack = tracks[0];

    if (shouldPlayImmediately) {
      room.queueIndex = Math.max(0, firstAddedIdx);
      room.trackId = firstTrack.id;
      room.trackTitle = firstTrack.title;
      room.trackArtist = firstTrack.artist;
      room.isPlaying = true;
      const notice =
        tracks.length > 1
          ? `Loaded ${tracks.length} tracks${playlistTitle ? ` from "${playlistTitle}"` : ''} — Now playing: ${firstTrack.title} — ${firstTrack.artist} (${requesterName})`
          : `Now playing: ${firstTrack.title} — ${firstTrack.artist} (${requesterName})`;
      touch(notice);
      return { ok: true, message: notice, state: serializeRoom(room) };
    }

    const notice =
      tracks.length > 1
        ? `Queued ${tracks.length} tracks${playlistTitle ? ` from "${playlistTitle}"` : ''} (${requesterName})`
        : `Queued #${room.queue.length}: ${firstTrack.title} — ${firstTrack.artist} (${requesterName})`;
    touch(notice);
    return { ok: true, message: notice, state: serializeRoom(room) };
  }

  // V!Next / V!Skip / V!S
  if (cmd === 'next' || cmd === 'skip' || cmd === 's' || cmd === 'vnext') {
    if (room.queue.length > 0) {
      room.queueIndex = (room.queueIndex + 1) % room.queue.length;
      const nextTrack = room.queue[room.queueIndex];
      room.trackId = nextTrack.id;
      room.trackTitle = nextTrack.title;
      room.trackArtist = nextTrack.artist;
      room.isPlaying = true;
      const notice = `${requesterName} skipped to: ${nextTrack.title} — ${nextTrack.artist}`;
      touch(notice);
      return { ok: true, message: notice, state: serializeRoom(room) };
    }

    const curIdx = BUILTIN_ROOM_DEMO_TRACKS.findIndex((t) => t.id === room.trackId);
    const nextDemo = BUILTIN_ROOM_DEMO_TRACKS[(curIdx + 1 + BUILTIN_ROOM_DEMO_TRACKS.length) % BUILTIN_ROOM_DEMO_TRACKS.length];
    room.trackId = nextDemo.id;
    room.trackTitle = nextDemo.title;
    room.trackArtist = nextDemo.artist;
    room.isPlaying = true;
    const notice = `${requesterName} skipped to: ${nextDemo.title}`;
    touch(notice);
    return { ok: true, message: notice, state: serializeRoom(room) };
  }

  // V!Prev / V!Back
  if (cmd === 'prev' || cmd === 'previous' || cmd === 'back') {
    if (room.queue.length > 0) {
      room.queueIndex = (room.queueIndex - 1 + room.queue.length) % room.queue.length;
      const prevTrack = room.queue[room.queueIndex];
      room.trackId = prevTrack.id;
      room.trackTitle = prevTrack.title;
      room.trackArtist = prevTrack.artist;
      room.isPlaying = true;
      const notice = `${requesterName} went back to: ${prevTrack.title} — ${prevTrack.artist}`;
      touch(notice);
      return { ok: true, message: notice, state: serializeRoom(room) };
    }

    const curIdx = BUILTIN_ROOM_DEMO_TRACKS.findIndex((t) => t.id === room.trackId);
    const prevDemo = BUILTIN_ROOM_DEMO_TRACKS[(curIdx - 1 + BUILTIN_ROOM_DEMO_TRACKS.length) % BUILTIN_ROOM_DEMO_TRACKS.length];
    room.trackId = prevDemo.id;
    room.trackTitle = prevDemo.title;
    room.trackArtist = prevDemo.artist;
    room.isPlaying = true;
    const notice = `${requesterName} went back to: ${prevDemo.title}`;
    touch(notice);
    return { ok: true, message: notice, state: serializeRoom(room) };
  }

  // V!Pause / V!Stop
  if (cmd === 'pause' || cmd === 'stop' || cmd === 'vpause') {
    if (cmd === 'vpause' && arg === 'resume') {
      room.isPlaying = true;
      const notice = `${requesterName} resumed playback.`;
      touch(notice);
      return { ok: true, message: notice, state: serializeRoom(room) };
    }
    const nextPlaying = cmd === 'vpause' && !arg ? !room.isPlaying : false;
    room.isPlaying = nextPlaying;
    const notice = nextPlaying ? `${requesterName} resumed playback.` : `${requesterName} paused playback.`;
    touch(notice);
    return { ok: true, message: notice, state: serializeRoom(room) };
  }

  // V!Resume
  if (cmd === 'resume') {
    room.isPlaying = true;
    const notice = `${requesterName} resumed playback.`;
    touch(notice);
    return { ok: true, message: notice, state: serializeRoom(room) };
  }

  // V!Clear
  if (cmd === 'clear') {
    room.queue = [];
    room.queueIndex = 0;
    const notice = `${requesterName} cleared the VC queue.`;
    touch(notice);
    return { ok: true, message: notice, state: serializeRoom(room) };
  }

  // V!Queue / V!Q
  if (cmd === 'queue' || cmd === 'q' || cmd === 'vqueue') {
    if (room.queue.length === 0) {
      return {
        ok: true,
        message: `Queue is empty (playing ${room.trackTitle}). Add songs with V!P <song name>.`,
        state: serializeRoom(room),
      };
    }
    const preview = room.queue
      .slice(0, 6)
      .map((t, i) => `${i === room.queueIndex ? '▶' : `${i + 1}.`} ${t.title} — ${t.artist}`)
      .join(' | ');
    const more = room.queue.length > 6 ? ` (+${room.queue.length - 6} more)` : '';
    return {
      ok: true,
      message: `VC Queue (${room.queue.length}): ${preview}${more}`,
      state: serializeRoom(room),
    };
  }

  // V!Style / V!Visual <name>
  if (cmd === 'style' || cmd === 'visual' || cmd === 'viz') {
    const matched = matchVisualizerStyle(arg);
    if (!matched) {
      return {
        ok: false,
        message: 'Unknown style. Try V!Style water, starburst, firestorm, earth, nebula, spiral, chrome, vortex, or cubes.',
        state: serializeRoom(room),
      };
    }
    room.visualizerMode = matched;
    const notice = `${requesterName} switched visual style to ${matched}.`;
    touch(notice);
    return { ok: true, message: notice, state: serializeRoom(room) };
  }

  // V!Color <name or #hex>
  if (cmd === 'color' || cmd === 'colour') {
    const matched = matchVisualizerColor(arg);
    if (!matched) {
      return {
        ok: false,
        message: 'Try V!Color auto, blue, green, purple, gold, red, pink, or a hex code like #38bdf8.',
        state: serializeRoom(room),
      };
    }
    room.visualizerColorId = matched.colorId;
    if (matched.customHex) {
      room.customColorHex = matched.customHex;
    }
    const notice = `${requesterName} changed visualizer color to ${matched.customHex || matched.colorId}.`;
    touch(notice);
    return { ok: true, message: notice, state: serializeRoom(room) };
  }

  return {
    ok: false,
    message: 'Commands: V!P <song/url>, V!Next, V!Prev, V!Pause, V!Resume, V!Queue, V!Clear, V!Style <name>, V!Color <color>',
    state: serializeRoom(room),
  };
}

function verifyDiscordSignature(rawBody: Buffer, signatureHex: string, timestamp: string, publicKeyHex: string): boolean {
  try {
    if (!/^[0-9a-fA-F]{128}$/.test(signatureHex) || !/^[0-9a-fA-F]{64}$/.test(publicKeyHex)) {
      return false;
    }
    // Wrap 32-byte raw Ed25519 key into SubjectPublicKeyInfo (SPKI) DER header
    const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
    const pubKeyDer = Buffer.concat([spkiPrefix, Buffer.from(publicKeyHex, 'hex')]);
    const publicKey = crypto.createPublicKey({ key: pubKeyDer, format: 'der', type: 'spki' });
    const message = Buffer.concat([Buffer.from(timestamp, 'utf8'), rawBody]);
    const signature = Buffer.from(signatureHex, 'hex');
    return crypto.verify(null, message, publicKey, signature);
  } catch {
    return false;
  }
}

let lastDiscordInteractionAt: number | null = null;
let lastDiscordCommandName: string | null = null;

async function sendDiscordDeferredFollowup(
  applicationId: string,
  interactionToken: string,
  content: string,
): Promise<void> {
  if (!/^\d{15,22}$/.test(applicationId) || !/^[A-Za-z0-9._-]{10,300}$/.test(interactionToken)) {
    return;
  }
  try {
    await fetch(
      `https://discord.com/api/v10/webhooks/${encodeURIComponent(applicationId)}/${encodeURIComponent(interactionToken)}/messages/@original`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: content.slice(0, 1900) }),
      },
    );
  } catch {
    // Ignore transient webhook errors
  }
}

// Safe diagnostic endpoint to confirm public reachability & key format without exposing any secret
app.get(['/api/discord/interactions', '/api/discord/interactions/'], (_req: Request, res: Response) => {
  const publicKey = (process.env.DISCORD_PUBLIC_KEY || '').trim().replace(/^["']|["']$/g, '');
  const valid = /^[0-9a-fA-F]{64}$/.test(publicKey);
  res.json({
    ok: true,
    interactionsConfigured: Boolean(publicKey),
    publicKeyFormatValid: valid,
    publicKeyPreview: valid ? `${publicKey.slice(0, 6)}...${publicKey.slice(-4)}` : null,
    lastInteractionAt: lastDiscordInteractionAt,
    lastCommandName: lastDiscordCommandName,
  });
});

// Discord Interactions Webhook MUST receive raw request body before express.json() parses it
app.post(
  ['/api/discord/interactions', '/api/discord/interactions/'],
  express.raw({ type: '*/*', limit: '64kb' }),
  async (req: Request, res: Response) => {
    const publicKey = (process.env.DISCORD_PUBLIC_KEY || '').trim().replace(/^["']|["']$/g, '');
    if (!publicKey) {
      res.status(503).json({ error: 'Discord Interactions endpoint is not configured (DISCORD_PUBLIC_KEY missing).' });
      return;
    }

    const signature = typeof req.headers['x-signature-ed25519'] === 'string' ? req.headers['x-signature-ed25519'].trim() : '';
    const timestamp = typeof req.headers['x-signature-timestamp'] === 'string' ? req.headers['x-signature-timestamp'].trim() : '';
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');

    if (!signature || !timestamp || !verifyDiscordSignature(rawBody, signature, timestamp, publicKey)) {
      res.status(401).send('Invalid request signature');
      return;
    }

    let interaction: {
      type?: number;
      application_id?: string;
      token?: string;
      channel_id?: string;
      member?: { nick?: string; user?: { global_name?: string; username?: string } };
      user?: { global_name?: string; username?: string };
      data?: {
        name?: string;
        type?: number;
        options?: Array<{ name?: string; value?: string }>;
      };
    };
    try {
      interaction = JSON.parse(rawBody.toString('utf8')) as typeof interaction;
    } catch {
      res.status(400).json({ error: 'Invalid JSON payload' });
      return;
    }

    lastDiscordInteractionAt = Date.now();

    // Type 1: Discord PING verification handshake
    if (interaction.type === 1) {
      lastDiscordCommandName = 'PING';
      res.json({ type: 1 });
      return;
    }

    // Type 2: Slash Commands (/visualizer, /vp, /vnext, /vpause, /vqueue) & Primary Entry Point (type 4)
    if (interaction.type === 2) {
      const cmdName = (interaction.data?.name || 'visualizer').toLowerCase();
      const isEntryPoint = interaction.data?.type === 4;
      lastDiscordCommandName = cmdName;
      const channelId = interaction.channel_id;
      const options = interaction.data?.options ?? [];
      const requester =
        interaction.member?.nick ||
        interaction.member?.user?.global_name ||
        interaction.member?.user?.username ||
        interaction.user?.global_name ||
        interaction.user?.username ||
        'Discord User';
      const roomKey = channelId && ROOM_ID_RE.test(`ch-${channelId}`) ? `ch-${channelId}` : 'discord-global';
      const room = getOrCreateRoom(roomKey);

      if (isEntryPoint || cmdName === 'visualizer' || cmdName === 'launch') {
        for (const opt of options) {
          if (opt.name === 'style' && typeof opt.value === 'string' && VALID_VISUALIZER_MODES.has(opt.value)) {
            room.visualizerMode = opt.value;
          }
          if (opt.name === 'color' && typeof opt.value === 'string' && VALID_COLOR_IDS.has(opt.value)) {
            room.visualizerColorId = opt.value;
          }
        }
        room.isPlaying = true;
        room.updatedBy = requester;
        room.updatedAt = Date.now();
        room.lastActivityAt = Date.now();
        broadcastRoomState(room);

        // Discord Interaction Callback Type 12: LAUNCH_ACTIVITY opens the visualizer in the Discord VC screen
        res.json({ type: 12 });
        return;
      }

      if (cmdName === 'vp') {
        const query = options.find((o) => o.name === 'song')?.value || '';
        const appId = typeof interaction.application_id === 'string' ? interaction.application_id.trim() : '';
        const token = typeof interaction.token === 'string' ? interaction.token.trim() : '';

        if (appId && token) {
          // Immediately acknowledge within Discord's 3-second window, then post resolved track/playlist
          res.json({ type: 5 });
          void executeVoiceCommand(room, `v!p ${query}`, requester)
            .then((result) => sendDiscordDeferredFollowup(appId, token, result.message))
            .catch(() => sendDiscordDeferredFollowup(appId, token, 'Could not queue that song right now.'));
          return;
        }

        const result = await executeVoiceCommand(room, `v!p ${query}`, requester);
        res.json({
          type: 4,
          data: { content: result.message },
        });
        return;
      }

      if (cmdName === 'vnext') {
        const result = await executeVoiceCommand(room, 'v!next', requester);
        res.json({
          type: 4,
          data: { content: result.message },
        });
        return;
      }

      if (cmdName === 'vpause') {
        const result = await executeVoiceCommand(room, 'v!vpause', requester);
        res.json({
          type: 4,
          data: { content: result.message },
        });
        return;
      }

      if (cmdName === 'vqueue') {
        const result = await executeVoiceCommand(room, 'v!queue', requester);
        res.json({
          type: 4,
          data: { content: result.message },
        });
        return;
      }

      res.json({ type: 12 });
      return;
    }

    res.status(400).json({ error: 'Unsupported interaction type' });
  },
);

app.use(express.json({ limit: '128kb' }));

type ProviderName = 'spotify' | 'soundcloud';

interface ProviderTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  profile?: {
    id: string;
    displayName: string;
    avatarUrl?: string;
  };
}

interface UserSession {
  id: string;
  createdAt: number;
  providers: Partial<Record<ProviderName, ProviderTokens>>;
}

interface PendingAuthState {
  provider: ProviderName;
  sessionId?: string;
  redirectUri: string;
  codeVerifier?: string;
  createdAt: number;
}

interface PendingExchange {
  sessionId: string;
  provider: ProviderName;
  expiresAt: number;
}

const sessions = new Map<string, UserSession>();
const oauthStates = new Map<string, PendingAuthState>();
const pendingExchanges = new Map<string, PendingExchange>();
const spotifyAudioFeaturesCache = new Map<
  string,
  { tempo: number; energy: number; danceability: number; valence: number } | null
>();

const SESSION_COOKIE_NAME = 'wmp_oauth_session';
const SESSION_COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function getSessionEncryptionKey(): Buffer {
  const seed =
    process.env.SESSION_SECRET?.trim() ||
    process.env.SPOTIFY_CLIENT_SECRET?.trim() ||
    process.env.SPOTIFY_CLIENT_ID?.trim() ||
    process.env.DISCORD_CLIENT_SECRET?.trim() ||
    'wmp-visualizer-persistent-session-key-v1';
  return crypto.createHash('sha256').update(`wmp-session-aes:${seed}`, 'utf8').digest();
}

function sealUserSession(session: UserSession): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getSessionEncryptionKey(), iv);
  const payload = JSON.stringify({
    id: session.id,
    createdAt: session.createdAt,
    providers: session.providers,
  });
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function unsealUserSession(sealed: string): UserSession | null {
  if (!sealed.startsWith('v1.')) return null;
  const parts = sealed.split('.');
  if (parts.length !== 4) return null;
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', getSessionEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as Partial<UserSession>;
    if (!parsed || typeof parsed.id !== 'string' || !parsed.providers || typeof parsed.providers !== 'object') {
      return null;
    }
    return {
      id: parsed.id,
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      providers: parsed.providers,
    };
  } catch {
    return null;
  }
}

function readCookieValue(req: Request, name: string): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    if (k === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return null;
}

function setSessionCookie(res: Response, sealedToken: string): void {
  res.cookie(SESSION_COOKIE_NAME, sealedToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/',
    maxAge: SESSION_COOKIE_MAX_AGE_MS,
  });
}

function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/',
  });
}

function getAppBaseUrl(req?: Request): string {
  if (req) {
    const rawHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
    const rawProto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').toString().split(',')[0].trim();
    if (rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost) && !rawHost.startsWith('127.0.0.1') && !rawHost.startsWith('localhost')) {
      const proto = rawProto === 'http' ? 'http' : 'https';
      return `${proto}://${rawHost}`;
    }
  }
  const configured = process.env.APP_URL?.trim();
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured.replace(/\/+$/, '');
  }
  return `http://localhost:${PORT}`;
}

function getCallbackUrl(provider: ProviderName, req?: Request): string {
  if (provider === 'spotify') {
    const override = process.env.SPOTIFY_REDIRECT_URI?.trim();
    if (override && /^https?:\/\//i.test(override)) {
      return override;
    }
  }
  return `${getAppBaseUrl(req)}/auth/${provider}/callback`;
}

function cleanupExpiredMaps(): void {
  const now = Date.now();
  for (const [key, value] of oauthStates.entries()) {
    if (now - value.createdAt > 10 * 60 * 1000) {
      oauthStates.delete(key);
    }
  }
  for (const [key, value] of pendingExchanges.entries()) {
    if (now > value.expiresAt) {
      pendingExchanges.delete(key);
    }
  }
  for (const [roomId, room] of rooms.entries()) {
    if (room.clients.size === 0 && now - room.lastActivityAt > 30 * 60 * 1000) {
      rooms.delete(roomId);
    }
  }
}

setInterval(cleanupExpiredMaps, 5 * 60 * 1000).unref();

function resolveSessionFromRawToken(rawToken: string | null | undefined): UserSession | null {
  if (!rawToken) return null;
  const trimmed = rawToken.trim();
  if (!trimmed) return null;

  const direct = sessions.get(trimmed);
  if (direct) return direct;

  if (trimmed.startsWith('v1.')) {
    const unsealed = unsealUserSession(trimmed);
    if (!unsealed) return null;
    const existing = sessions.get(unsealed.id);
    if (existing) {
      // Merge any providers present in the sealed token that aren't in memory yet
      if (unsealed.providers.spotify && !existing.providers.spotify) {
        existing.providers.spotify = unsealed.providers.spotify;
      }
      if (unsealed.providers.soundcloud && !existing.providers.soundcloud) {
        existing.providers.soundcloud = unsealed.providers.soundcloud;
      }
      return existing;
    }
    if (sessions.size >= 5000) {
      const oldestKey = sessions.keys().next().value;
      if (oldestKey) sessions.delete(oldestKey);
    }
    sessions.set(unsealed.id, unsealed);
    return unsealed;
  }

  return null;
}

function getSessionFromRequest(req: Request): UserSession | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const fromHeader = resolveSessionFromRawToken(authHeader.slice(7));
    if (fromHeader) return fromHeader;
  }
  const fromCookie = resolveSessionFromRawToken(readCookieValue(req, SESSION_COOKIE_NAME));
  if (fromCookie) return fromCookie;
  return null;
}

function createOrGetSession(existingToken?: string): UserSession {
  const existing = resolveSessionFromRawToken(existingToken);
  if (existing) {
    return existing;
  }
  const id = crypto.randomBytes(32).toString('hex');
  const session: UserSession = {
    id,
    createdAt: Date.now(),
    providers: {},
  };
  sessions.set(id, session);
  return session;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderPopupResultHtml(payload: {
  ok: boolean;
  provider: ProviderName;
  exchangeId?: string;
  error?: string;
}): string {
  const safePayload = JSON.stringify({
    type: payload.ok ? 'OAUTH_AUTH_SUCCESS' : 'OAUTH_AUTH_ERROR',
    provider: payload.provider,
    exchangeId: payload.exchangeId ?? null,
    error: payload.error ?? null,
  }).replace(/</g, '\\u003c');

  const rawStatusText = payload.ok
    ? `Connected to ${payload.provider === 'spotify' ? 'Spotify' : 'SoundCloud'}. You can close this window.`
    : payload.error
      ? `Authorization failed: ${payload.error}`
      : 'Authorization could not be completed. You can close this window and try again.';
  const statusText = escapeHtml(rawStatusText);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>WMP Visualizer Authorization</title>
    <style>
      body { font-family: system-ui, sans-serif; background: #0b0d10; color: #e4e4e7; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
      .box { max-width: 400px; border: 1px solid #27272a; background: #14171c; padding: 24px; border-radius: 8px; }
      h1 { font-size: 16px; margin: 0 0 8px; }
      p { font-size: 13px; color: #a1a1aa; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="box">
      <h1>WMP Visualizer</h1>
      <p>${statusText}</p>
    </div>
    <script>
      (function () {
        var msg = ${safePayload};
        var sent = false;
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var bc = new BroadcastChannel('wmp_oauth_channel');
            bc.postMessage(msg);
            bc.close();
            sent = true;
          }
        } catch (e) {}
        try {
          if (window.opener) {
            window.opener.postMessage(msg, window.location.origin);
            sent = true;
          }
        } catch (e) {}
        if (msg.type === 'OAUTH_AUTH_SUCCESS' && sent) {
          setTimeout(function () { window.close(); }, 450);
        }
      })();
    </script>
  </body>
</html>`;
}

const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_SCOPES =
  'streaming user-read-email user-read-currently-playing user-read-playback-state user-modify-playback-state user-read-private user-library-read user-library-modify playlist-read-private playlist-read-collaborative';
const SPOTIFY_EXPIRY_MARGIN_MS = 60_000;

function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(64).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

async function refreshSpotifyToken(tokens: ProviderTokens): Promise<ProviderTokens | null> {
  const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
  if (!clientId || !tokens.refreshToken) {
    return null;
  }

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: tokens.refreshToken,
    client_id: clientId,
  });

  const resp = await fetch(SPOTIFY_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
  });

  if (!resp.ok) return null;
  const data = (await resp.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };

  tokens.accessToken = data.access_token;
  if (data.refresh_token) {
    tokens.refreshToken = data.refresh_token;
  }
  tokens.expiresAt = Date.now() + (data.expires_in ?? 3600) * 1000 - SPOTIFY_EXPIRY_MARGIN_MS;
  return tokens;
}

async function getValidSpotifyToken(session: UserSession, res?: Response): Promise<string | null> {
  const tokens = session.providers.spotify;
  if (!tokens) return null;
  if (Date.now() >= tokens.expiresAt) {
    const refreshed = await refreshSpotifyToken(tokens);
    if (!refreshed) return null;
    if (res) {
      const updatedSeal = sealUserSession(session);
      setSessionCookie(res, updatedSeal);
      res.setHeader('X-WMP-Session', updatedSeal);
    }
  }
  return tokens.accessToken;
}

// --- Platform Configuration & Session Status ---

app.get('/api/platforms/status', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  const spotifyConfigured = Boolean(process.env.SPOTIFY_CLIENT_ID?.trim());
  const soundcloudConfigured = Boolean(
    process.env.SOUNDCLOUD_CLIENT_ID?.trim() && process.env.SOUNDCLOUD_CLIENT_SECRET?.trim(),
  );

  // Proactively validate & silently refresh Spotify token if near expiry so status stays accurate
  let spotifyConnected = false;
  if (session?.providers.spotify) {
    const validToken = await getValidSpotifyToken(session, res);
    if (validToken) {
      spotifyConnected = true;
    } else {
      delete session.providers.spotify;
    }
  }

  const hasAnyProvider = Boolean(spotifyConnected || session?.providers.soundcloud);
  const sealedSession = session && hasAnyProvider ? sealUserSession(session) : null;
  if (sealedSession) {
    setSessionCookie(res, sealedSession);
  }

  res.json({
    sessionToken: sealedSession,
    spotify: {
      configured: spotifyConfigured,
      connected: spotifyConnected,
      profile: spotifyConnected ? (session?.providers.spotify?.profile ?? null) : null,
      callbackUrl: getCallbackUrl('spotify', req),
      requiredEnvVars: ['SPOTIFY_CLIENT_ID'],
    },
    soundcloud: {
      configured: soundcloudConfigured,
      connected: Boolean(session?.providers.soundcloud),
      profile: session?.providers.soundcloud?.profile ?? null,
      callbackUrl: getCallbackUrl('soundcloud', req),
      requiredEnvVars: ['SOUNDCLOUD_CLIENT_ID', 'SOUNDCLOUD_CLIENT_SECRET'],
    },
  });
});

// --- OAuth Authorization URL Builders ---

app.get('/api/auth/:provider/url', (req: Request, res: Response) => {
  const provider = req.params.provider as ProviderName;
  if (provider !== 'spotify' && provider !== 'soundcloud') {
    res.status(400).json({ error: 'Unsupported OAuth provider.' });
    return;
  }

  const existingSession = getSessionFromRequest(req);
  const redirectUri = getCallbackUrl(provider, req);

  if (provider === 'spotify') {
    const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
    if (!clientId) {
      res.status(200).json({
        configured: false,
        provider: 'spotify',
        callbackUrl: redirectUri,
        requiredEnvVars: ['SPOTIFY_CLIENT_ID'],
      });
      return;
    }

    const state = crypto.randomBytes(24).toString('hex');
    const pkce = generatePkcePair();
    oauthStates.set(state, {
      provider: 'spotify',
      sessionId: existingSession?.id,
      redirectUri,
      codeVerifier: pkce.verifier,
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri,
      state,
      scope: SPOTIFY_SCOPES,
      code_challenge_method: 'S256',
      code_challenge: pkce.challenge,
    });

    res.json({
      configured: true,
      url: `${SPOTIFY_AUTHORIZE_URL}?${params.toString()}`,
    });
    return;
  }

  const scClientId = process.env.SOUNDCLOUD_CLIENT_ID?.trim();
  const scClientSecret = process.env.SOUNDCLOUD_CLIENT_SECRET?.trim();
  if (!scClientId || !scClientSecret) {
    res.status(200).json({
      configured: false,
      provider: 'soundcloud',
      callbackUrl: redirectUri,
      requiredEnvVars: ['SOUNDCLOUD_CLIENT_ID', 'SOUNDCLOUD_CLIENT_SECRET'],
    });
    return;
  }

  const state = crypto.randomBytes(24).toString('hex');
  oauthStates.set(state, {
    provider: 'soundcloud',
    sessionId: existingSession?.id,
    redirectUri,
    createdAt: Date.now(),
  });

  const params = new URLSearchParams({
    client_id: scClientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
  });

  res.json({
    configured: true,
    url: `https://secure.soundcloud.com/authorize?${params.toString()}`,
  });
});

// --- OAuth Callbacks (Handle trailing slash variations) ---

async function handleSpotifyCallback(req: Request, res: Response): Promise<void> {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

  if (oauthError || !code || !state) {
    res.status(400).send(renderPopupResultHtml({ ok: false, provider: 'spotify', error: oauthError || 'Missing code' }));
    return;
  }

  const pending = oauthStates.get(state);
  oauthStates.delete(state);
  if (!pending || pending.provider !== 'spotify') {
    res.status(400).send(renderPopupResultHtml({ ok: false, provider: 'spotify', error: 'Invalid state' }));
    return;
  }

  const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
  if (!clientId || !pending.codeVerifier) {
    res.status(500).send(renderPopupResultHtml({ ok: false, provider: 'spotify', error: 'Server missing PKCE state or client ID' }));
    return;
  }

  try {
    const tokenResp = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: pending.redirectUri || getCallbackUrl('spotify', req),
        client_id: clientId,
        code_verifier: pending.codeVerifier,
      }),
    });

    if (!tokenResp.ok) {
      let reason = 'Token exchange failed';
      try {
        const errBody = (await tokenResp.json()) as { error_description?: string; error?: string };
        const rawReason = errBody.error_description || errBody.error;
        if (typeof rawReason === 'string' && rawReason.trim()) {
          reason = rawReason.trim().slice(0, 140);
        }
      } catch {
        // Keep default reason
      }
      res.status(400).send(renderPopupResultHtml({ ok: false, provider: 'spotify', error: reason }));
      return;
    }

    const tokenData = (await tokenResp.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };

    let profile: ProviderTokens['profile'] | undefined;
    const meResp = await fetch('https://api.spotify.com/v1/me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (meResp.status === 403) {
      res.status(403).send(
        renderPopupResultHtml({
          ok: false,
          provider: 'spotify',
          error:
            'Add your Spotify account email under Spotify Developer Dashboard -> Settings -> User Management (Development Mode), then retry.',
        }),
      );
      return;
    }
    if (meResp.ok) {
      const me = (await meResp.json()) as {
        id: string;
        display_name?: string;
        images?: Array<{ url: string }>;
      };
      profile = {
        id: me.id,
        displayName: me.display_name || me.id,
        avatarUrl: me.images?.[0]?.url,
      };
    }

    const session = createOrGetSession(pending.sessionId);
    session.providers.spotify = {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: Date.now() + (tokenData.expires_in ?? 3600) * 1000 - SPOTIFY_EXPIRY_MARGIN_MS,
      profile,
    };

    const sealed = sealUserSession(session);
    setSessionCookie(res, sealed);

    const exchangeId = crypto.randomBytes(24).toString('hex');
    pendingExchanges.set(exchangeId, {
      sessionId: session.id,
      provider: 'spotify',
      expiresAt: Date.now() + 90_000,
    });

    res.send(renderPopupResultHtml({ ok: true, provider: 'spotify', exchangeId }));
  } catch {
    res.status(500).send(renderPopupResultHtml({ ok: false, provider: 'spotify', error: 'Authorization failed' }));
  }
}

async function handleSoundCloudCallback(req: Request, res: Response): Promise<void> {
  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

  if (oauthError || !code || !state) {
    res
      .status(400)
      .send(renderPopupResultHtml({ ok: false, provider: 'soundcloud', error: oauthError || 'Missing code' }));
    return;
  }

  const pending = oauthStates.get(state);
  oauthStates.delete(state);
  if (!pending || pending.provider !== 'soundcloud') {
    res.status(400).send(renderPopupResultHtml({ ok: false, provider: 'soundcloud', error: 'Invalid state' }));
    return;
  }

  const clientId = process.env.SOUNDCLOUD_CLIENT_ID?.trim();
  const clientSecret = process.env.SOUNDCLOUD_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    res
      .status(500)
      .send(renderPopupResultHtml({ ok: false, provider: 'soundcloud', error: 'Server missing credentials' }));
    return;
  }

  try {
    const tokenResp = await fetch('https://secure.soundcloud.com/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: pending.redirectUri || getCallbackUrl('soundcloud', req),
        code,
      }),
    });

    if (!tokenResp.ok) {
      res.status(400).send(renderPopupResultHtml({ ok: false, provider: 'soundcloud', error: 'Token exchange failed' }));
      return;
    }

    const tokenData = (await tokenResp.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
    };

    let profile: ProviderTokens['profile'] | undefined;
    const meResp = await fetch('https://api.soundcloud.com/me', {
      headers: { Authorization: `OAuth ${tokenData.access_token}` },
    });
    if (meResp.ok) {
      const me = (await meResp.json()) as {
        id: number | string;
        username?: string;
        avatar_url?: string;
      };
      profile = {
        id: String(me.id),
        displayName: me.username || `SoundCloud User`,
        avatarUrl: me.avatar_url,
      };
    }

    const session = createOrGetSession(pending.sessionId);
    session.providers.soundcloud = {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token,
      expiresAt: Date.now() + (tokenData.expires_in ?? 3600) * 1000 - 30_000,
      profile,
    };

    const sealed = sealUserSession(session);
    setSessionCookie(res, sealed);

    const exchangeId = crypto.randomBytes(24).toString('hex');
    pendingExchanges.set(exchangeId, {
      sessionId: session.id,
      provider: 'soundcloud',
      expiresAt: Date.now() + 90_000,
    });

    res.send(renderPopupResultHtml({ ok: true, provider: 'soundcloud', exchangeId }));
  } catch {
    res.status(500).send(renderPopupResultHtml({ ok: false, provider: 'soundcloud', error: 'Authorization failed' }));
  }
}

app.get(['/auth/spotify/callback', '/auth/spotify/callback/'], (req, res) => {
  void handleSpotifyCallback(req, res);
});

app.get(['/auth/soundcloud/callback', '/auth/soundcloud/callback/'], (req, res) => {
  void handleSoundCloudCallback(req, res);
});

app.post('/api/auth/session/claim', (req: Request, res: Response) => {
  const exchangeId = typeof req.body?.exchangeId === 'string' ? req.body.exchangeId : '';
  if (!exchangeId) {
    res.status(400).json({ error: 'Missing exchangeId.' });
    return;
  }

  const entry = pendingExchanges.get(exchangeId);
  pendingExchanges.delete(exchangeId);
  if (!entry || Date.now() > entry.expiresAt) {
    res.status(400).json({ error: 'Exchange code expired or invalid.' });
    return;
  }

  const session = sessions.get(entry.sessionId);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }

  const sealed = sealUserSession(session);
  setSessionCookie(res, sealed);

  res.json({
    sessionToken: sealed,
    provider: entry.provider,
    profile: session.providers[entry.provider]?.profile ?? null,
  });
});

app.post('/api/auth/:provider/disconnect', (req: Request, res: Response) => {
  const provider = req.params.provider as ProviderName;
  const session = getSessionFromRequest(req);
  if (session && (provider === 'spotify' || provider === 'soundcloud')) {
    delete session.providers[provider];
  }
  const hasRemaining = Boolean(session?.providers.spotify || session?.providers.soundcloud);
  if (session && hasRemaining) {
    const sealed = sealUserSession(session);
    setSessionCookie(res, sealed);
    res.json({ ok: true, sessionToken: sealed });
  } else {
    clearSessionCookie(res);
    res.json({ ok: true, sessionToken: null });
  }
});

// --- Spotify Live Playback & Audio Features Proxy ---

app.get('/api/spotify/now-playing', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: 'Not connected to Spotify.' });
    return;
  }

  const token = await getValidSpotifyToken(session, res);
  if (!token) {
    res.status(401).json({ error: 'Spotify session expired.' });
    return;
  }

  try {
    const resp = await fetch('https://api.spotify.com/v1/me/player?additional_types=track,episode', {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (resp.status === 204) {
      res.json({ active: false, isPlaying: false, track: null });
      return;
    }

    if (!resp.ok) {
      res.status(resp.status).json({ error: 'Could not read Spotify playback state.' });
      return;
    }

    const playback = (await resp.json()) as {
      is_playing: boolean;
      progress_ms?: number;
      currently_playing_type?: string;
      device?: { name: string; volume_percent?: number };
      actions?: {
        disallows?: {
          seeking?: boolean;
          skipping_prev?: boolean;
          skipping_next?: boolean;
          toggling_shuffle?: boolean;
          toggling_repeat_context?: boolean;
          toggling_repeat_track?: boolean;
          pausing?: boolean;
          resuming?: boolean;
        };
      };
      item?: {
        id: string;
        uri?: string;
        type?: 'track' | 'episode';
        name: string;
        explicit?: boolean;
        duration_ms: number;
        preview_url?: string | null;
        audio_preview_url?: string | null;
        external_urls?: { spotify?: string };
        artists?: Array<{ name: string }>;
        album?: { name: string; images?: Array<{ url: string }> };
        show?: { name: string; publisher?: string; images?: Array<{ url: string }> };
        images?: Array<{ url: string }>;
      };
    };

    if (!playback.item) {
      res.json({ active: false, isPlaying: false, track: null });
      return;
    }

    const isEpisode =
      playback.item.type === 'episode' ||
      playback.currently_playing_type === 'episode' ||
      Boolean(playback.item.uri?.startsWith('spotify:episode:'));

    let audioFeatures: { tempo: number; energy: number; danceability: number; valence: number } | null = null;
    if (!isEpisode) {
      if (spotifyAudioFeaturesCache.has(playback.item.id)) {
        audioFeatures = spotifyAudioFeaturesCache.get(playback.item.id) ?? null;
      } else {
        try {
          const featResp = await fetch(
            `https://api.spotify.com/v1/audio-features/${encodeURIComponent(playback.item.id)}`,
            { headers: { Authorization: `Bearer ${token}` } },
          );
          if (featResp.ok) {
            const feat = (await featResp.json()) as {
              tempo?: number;
              energy?: number;
              danceability?: number;
              valence?: number;
            };
            if (typeof feat.tempo === 'number') {
              audioFeatures = {
                tempo: feat.tempo,
                energy: feat.energy ?? 0.65,
                danceability: feat.danceability ?? 0.6,
                valence: feat.valence ?? 0.5,
              };
            }
          }
        } catch {
          // Audio features are optional
        }
        if (spotifyAudioFeaturesCache.size >= 500) {
          const oldest = spotifyAudioFeaturesCache.keys().next().value;
          if (oldest) spotifyAudioFeaturesCache.delete(oldest);
        }
        spotifyAudioFeaturesCache.set(playback.item.id, audioFeatures);
      }
    }

    const disallows = playback.actions?.disallows ?? {};
    const restrictions = {
      seeking: Boolean(disallows.seeking),
      skippingPrev: Boolean(disallows.skipping_prev),
      skippingNext: Boolean(disallows.skipping_next),
      togglingShuffle: Boolean(disallows.toggling_shuffle),
      togglingRepeat: Boolean(disallows.toggling_repeat_context || disallows.toggling_repeat_track),
      pausing: Boolean(disallows.pausing),
      resuming: Boolean(disallows.resuming),
    };

    const showName = playback.item.show?.name || '';
    const artistLabel = isEpisode
      ? showName || playback.item.show?.publisher || 'Podcast'
      : playback.item.artists?.map((a) => a.name).join(', ') || 'Unknown Artist';
    const artworkUrl = isEpisode
      ? playback.item.images?.[0]?.url || playback.item.show?.images?.[0]?.url || ''
      : playback.item.album?.images?.[0]?.url || '';

    res.json({
      active: true,
      isPlaying: playback.is_playing,
      progressMs: playback.progress_ms ?? 0,
      deviceName: playback.device?.name ?? 'Spotify Device',
      restrictions,
      track: {
        id: playback.item.id,
        uri: playback.item.uri,
        title: playback.item.name,
        artist: artistLabel,
        album: isEpisode ? showName : playback.item.album?.name || '',
        showName: isEpisode ? showName : undefined,
        mediaType: isEpisode ? 'episode' : 'track',
        explicit: Boolean(playback.item.explicit),
        durationMs: playback.item.duration_ms,
        artworkUrl,
        previewUrl: playback.item.preview_url || playback.item.audio_preview_url || null,
        externalUrl: playback.item.external_urls?.spotify || 'https://open.spotify.com',
      },
      audioFeatures,
    });
  } catch {
    res.status(502).json({ error: 'Failed to reach Spotify API.' });
  }
});

const SPOTIFY_PREMIUM_UPGRADE_MSG =
  'Spotify Premium lets you play any track, podcast episode or audiobook, ad-free and with better audio quality. Go to spotify.com/premium to try it for free.';

app.post('/api/spotify/control', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: 'Not connected to Spotify.' });
    return;
  }

  const token = await getValidSpotifyToken(session, res);
  if (!token) {
    res.status(401).json({ error: 'Spotify session expired.' });
    return;
  }

  const action = typeof req.body?.action === 'string' ? req.body.action : '';

  if (action === 'seek') {
    const positionMs = Number(req.body?.positionMs);
    if (!Number.isFinite(positionMs) || positionMs < 0) {
      res.status(400).json({ error: 'Invalid seek position.' });
      return;
    }
    try {
      const resp = await fetch(
        `https://api.spotify.com/v1/me/player/seek?position_ms=${Math.max(0, Math.round(positionMs))}`,
        {
          method: 'PUT',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!resp.ok && resp.status !== 204) {
        res.status(resp.status).json({
          error: resp.status === 403 ? SPOTIFY_PREMIUM_UPGRADE_MSG : 'Could not seek playback.',
        });
        return;
      }
      res.json({ ok: true });
    } catch {
      res.status(502).json({ error: 'Failed to send seek command to Spotify.' });
    }
    return;
  }

  const allowed: Record<string, { method: 'PUT' | 'POST'; path: string }> = {
    play: { method: 'PUT', path: 'play' },
    pause: { method: 'PUT', path: 'pause' },
    next: { method: 'POST', path: 'next' },
    previous: { method: 'POST', path: 'previous' },
  };

  const cmd = allowed[action];
  if (!cmd) {
    res.status(400).json({ error: 'Invalid playback control action.' });
    return;
  }

  try {
    const resp = await fetch(`https://api.spotify.com/v1/me/player/${cmd.path}`, {
      method: cmd.method,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok && resp.status !== 204) {
      res.status(resp.status).json({
        error: resp.status === 403 ? SPOTIFY_PREMIUM_UPGRADE_MSG : 'Control command failed.',
      });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(502).json({ error: 'Failed to send command to Spotify.' });
  }
});

// Direct Spotify Like / Unlike signaling (never stores liked tracks on partner servers)
app.get('/api/spotify/like', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: 'Not connected to Spotify.' });
    return;
  }
  const token = await getValidSpotifyToken(session, res);
  if (!token) {
    res.status(401).json({ error: 'Spotify session expired.' });
    return;
  }
  const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
  const type = req.query.type === 'episode' ? 'episodes' : 'tracks';
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) {
    res.status(400).json({ error: 'Invalid Spotify item ID.' });
    return;
  }
  try {
    const resp = await fetch(`https://api.spotify.com/v1/me/${type}/contains?ids=${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      res.json({ liked: false, supported: false });
      return;
    }
    const arr = (await resp.json()) as boolean[];
    res.json({ liked: Boolean(arr?.[0]), supported: true });
  } catch {
    res.json({ liked: false, supported: false });
  }
});

app.post('/api/spotify/like', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: 'Not connected to Spotify.' });
    return;
  }
  const token = await getValidSpotifyToken(session, res);
  if (!token) {
    res.status(401).json({ error: 'Spotify session expired.' });
    return;
  }
  const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
  const like = Boolean(req.body?.like);
  const type = req.body?.type === 'episode' ? 'episodes' : 'tracks';
  if (!/^[A-Za-z0-9]{10,40}$/.test(id)) {
    res.status(400).json({ error: 'Invalid Spotify item ID.' });
    return;
  }
  try {
    const resp = await fetch(`https://api.spotify.com/v1/me/${type}?ids=${encodeURIComponent(id)}`, {
      method: like ? 'PUT' : 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok && resp.status !== 204) {
      res.status(resp.status).json({
        error:
          resp.status === 403
            ? 'Reconnect Spotify to grant library permission for liking tracks.'
            : 'Could not update your Spotify library right now.',
      });
      return;
    }
    res.json({ ok: true, liked: like });
  } catch {
    res.status(502).json({ error: 'Failed to reach Spotify library API.' });
  }
});

// Spotify Web Playback SDK token + Playlist Import + Full-Track Playback
app.get('/api/spotify/sdk-token', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: 'Not connected to Spotify.' });
    return;
  }
  const token = await getValidSpotifyToken(session, res);
  if (!token) {
    res.status(401).json({ error: 'Spotify session expired.' });
    return;
  }
  res.json({ accessToken: token });
});

let cachedSpotifyAppToken: { token: string; expiresAt: number } | null = null;

async function getSpotifyAppAccessToken(): Promise<string | null> {
  if (cachedSpotifyAppToken && Date.now() < cachedSpotifyAppToken.expiresAt - 60_000) {
    return cachedSpotifyAppToken.token;
  }
  const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;

  try {
    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    const resp = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ grant_type: 'client_credentials' }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    cachedSpotifyAppToken = {
      token: data.access_token,
      expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    };
    return data.access_token;
  } catch {
    return null;
  }
}

app.get('/api/spotify/search', async (req: Request, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  if (!q) {
    res.status(400).json({ error: 'Enter a song or artist to search Spotify.' });
    return;
  }

  const session = getSessionFromRequest(req);
  let token = session ? await getValidSpotifyToken(session, res) : null;
  if (!token) {
    token = await getSpotifyAppAccessToken();
  }
  if (!token) {
    res.status(401).json({ error: 'Connect your Spotify account to search the Spotify directory.' });
    return;
  }

  try {
    const searchUrl = new URL('https://api.spotify.com/v1/search');
    searchUrl.searchParams.set('q', q);
    searchUrl.searchParams.set('type', 'track');
    searchUrl.searchParams.set('limit', '10');

    const resp = await fetch(searchUrl.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      res.status(resp.status).json({ error: 'Could not search the Spotify directory right now.' });
      return;
    }

    const data = (await resp.json()) as {
      tracks?: {
        items?: Array<{
          id: string;
          name: string;
          uri: string;
          explicit?: boolean;
          duration_ms?: number;
          preview_url?: string | null;
          external_urls?: { spotify?: string };
          artists?: Array<{ name?: string }>;
          album?: {
            name?: string;
            images?: Array<{ url?: string }>;
          };
        }>;
      };
    };

    const tracks = (data.tracks?.items ?? []).slice(0, 20).map((item) => {
      const previewUrl = typeof item.preview_url === 'string' && item.preview_url.startsWith('https://p.scdn.co/')
        ? item.preview_url
        : null;
      return {
        id: `spotify-${item.id}`,
        spotifyId: item.id,
        title: item.name || 'Untitled Track',
        artist: (item.artists ?? []).map((a) => a.name).filter(Boolean).join(', ') || 'Spotify',
        album: item.album?.name || '',
        durationSec: Math.max(1, Math.round((item.duration_ms ?? 180_000) / 1000)),
        artworkUrl: item.album?.images?.[1]?.url || item.album?.images?.[0]?.url || '',
        audioUrl: previewUrl ? `/api/audio-proxy?url=${encodeURIComponent(previewUrl)}` : undefined,
        externalUrl: item.external_urls?.spotify || 'https://open.spotify.com',
        spotifyUri: item.uri,
        explicit: Boolean(item.explicit),
        mediaType: 'track' as const,
        platform: 'spotify' as const,
      };
    });

    res.json({ tracks });
  } catch {
    res.status(502).json({ error: 'Failed to reach Spotify search API.' });
  }
});

app.get('/api/spotify/playlists', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: 'Not connected to Spotify.' });
    return;
  }
  const token = await getValidSpotifyToken(session, res);
  if (!token) {
    res.status(401).json({ error: 'Spotify session expired.' });
    return;
  }

  try {
    // Spotify Design Guidelines: never display more than 20 items in a content set
    const resp = await fetch('https://api.spotify.com/v1/me/playlists?limit=20', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) {
      res.status(resp.status).json({ error: 'Could not load your Spotify playlists.' });
      return;
    }
    const data = (await resp.json()) as {
      items?: Array<{
        id: string;
        name: string;
        uri: string;
        images?: Array<{ url: string }>;
        tracks?: { total?: number };
        owner?: { display_name?: string };
        external_urls?: { spotify?: string };
      }>;
    };
    res.json({
      playlists: (data.items ?? []).slice(0, 20).map((p) => ({
        id: p.id,
        name: p.name || 'Untitled Playlist',
        trackCount: p.tracks?.total ?? 0,
        artworkUrl: p.images?.[0]?.url || '',
        owner: p.owner?.display_name || 'Spotify',
        externalUrl: p.external_urls?.spotify || 'https://open.spotify.com',
        uri: p.uri,
      })),
    });
  } catch {
    res.status(502).json({ error: 'Failed to reach Spotify playlists API.' });
  }
});

app.get('/api/spotify/playlists/:playlistId/tracks', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: 'Not connected to Spotify.' });
    return;
  }
  const token = await getValidSpotifyToken(session, res);
  if (!token) {
    res.status(401).json({ error: 'Spotify session expired.' });
    return;
  }

  const playlistId = typeof req.params.playlistId === 'string' ? req.params.playlistId.trim() : '';
  if (!/^[A-Za-z0-9]{10,40}$/.test(playlistId)) {
    res.status(400).json({ error: 'Invalid Spotify playlist ID.' });
    return;
  }

  try {
    const unpacked = await unpackSpotifyCollectionWithToken('playlist', playlistId, token);
    if (!unpacked || unpacked.tracks.length === 0) {
      res.status(404).json({ error: 'No tracks found in that Spotify playlist.' });
      return;
    }
    res.json({
      name: unpacked.playlistTitle || 'Spotify Playlist',
      tracks: unpacked.tracks,
    });
  } catch {
    res.status(502).json({ error: 'Failed to load Spotify playlist tracks.' });
  }
});

app.post('/api/spotify/play-uri', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  if (!session) {
    res.status(401).json({ error: 'Not connected to Spotify.' });
    return;
  }
  const token = await getValidSpotifyToken(session, res);
  if (!token) {
    res.status(401).json({ error: 'Spotify session expired.' });
    return;
  }

  const uri = typeof req.body?.uri === 'string' ? req.body.uri.trim() : '';
  const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
  if (!/^spotify:(track|album|playlist):[A-Za-z0-9]+$/.test(uri)) {
    res.status(400).json({ error: 'Invalid Spotify URI.' });
    return;
  }

  const playUrl = deviceId
    ? `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`
    : 'https://api.spotify.com/v1/me/player/play';

  const body = uri.startsWith('spotify:track:') ? { uris: [uri] } : { context_uri: uri };

  try {
    const resp = await fetch(playUrl, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!resp.ok && resp.status !== 204) {
      res.status(resp.status).json({
        error: resp.status === 403 ? SPOTIFY_PREMIUM_UPGRADE_MSG : 'Could not start Spotify playback.',
      });
      return;
    }
    res.json({ ok: true });
  } catch {
    res.status(502).json({ error: 'Failed to start Spotify playback.' });
  }
});

// --- SoundCloud Likes Proxy ---

app.get('/api/soundcloud/likes', async (req: Request, res: Response) => {
  const session = getSessionFromRequest(req);
  const tokens = session?.providers.soundcloud;
  if (!tokens) {
    res.status(401).json({ error: 'Not connected to SoundCloud.' });
    return;
  }

  try {
    const resp = await fetch('https://api.soundcloud.com/me/likes/tracks?limit=15', {
      headers: { Authorization: `OAuth ${tokens.accessToken}` },
    });
    if (!resp.ok) {
      res.status(resp.status).json({ error: 'Failed to fetch SoundCloud likes.' });
      return;
    }
    const raw = (await resp.json()) as Array<{
      id: number;
      title: string;
      duration: number;
      permalink_url: string;
      artwork_url?: string;
      user?: { username: string };
    }>;

    res.json({
      tracks: raw.map((t) => ({
        id: `sc-${t.id}`,
        title: t.title,
        artist: t.user?.username || 'SoundCloud Artist',
        durationSec: Math.round((t.duration || 0) / 1000),
        artworkUrl: t.artwork_url?.replace('-large', '-t300x300') || '',
        externalUrl: t.permalink_url,
      })),
    });
  } catch {
    res.status(502).json({ error: 'Could not reach SoundCloud API.' });
  }
});

// --- Apple Music / iTunes Live Catalog Search ---

app.get('/api/catalog/search', async (req: Request, res: Response) => {
  const term = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  if (!term) {
    res.status(400).json({ error: 'Provide a search query.' });
    return;
  }

  try {
    const url = new URL('https://itunes.apple.com/search');
    url.searchParams.set('term', term);
    url.searchParams.set('media', 'music');
    url.searchParams.set('entity', 'song');
    url.searchParams.set('limit', '14');

    const resp = await fetch(url.toString());
    if (!resp.ok) {
      res.status(502).json({ error: 'Apple Music catalog search unavailable.' });
      return;
    }

    const data = (await resp.json()) as {
      results?: Array<{
        trackId: number;
        trackName: string;
        artistName: string;
        collectionName?: string;
        artworkUrl100?: string;
        previewUrl?: string;
        trackTimeMillis?: number;
        primaryGenreName?: string;
        trackViewUrl?: string;
      }>;
    };

    const tracks = (data.results ?? [])
      .filter((item) => Boolean(item.previewUrl))
      .map((item) => ({
        id: `apple-${item.trackId}`,
        title: item.trackName,
        artist: item.artistName,
        album: item.collectionName || '',
        genre: item.primaryGenreName || 'Music',
        durationSec: Math.round((item.trackTimeMillis ?? 30_000) / 1000),
        artworkUrl: (item.artworkUrl100 || '').replace('100x100bb', '300x300bb'),
        previewUrl: item.previewUrl!,
        externalUrl: item.trackViewUrl || '',
        platform: 'apple-music' as const,
      }));

    res.json({ tracks });
  } catch {
    res.status(502).json({ error: 'Failed to search Apple Music catalog.' });
  }
});

// --- Strictly Allowlisted Audio Preview Stream Proxy for Web Audio FFT ---
// Allows CORS-free Web Audio AnalyserNode + 10-Band EQ on Apple Music preview streams

app.get('/api/audio-proxy', async (req: Request, res: Response) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({ error: 'Missing url parameter.' });
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    res.status(400).json({ error: 'Invalid URL.' });
    return;
  }

  const host = parsed.hostname.toLowerCase();
  const isAllowedHost =
    parsed.protocol === 'https:' &&
    (host.endsWith('.mzstatic.com') || host === 'p.scdn.co');

  if (!isAllowedHost) {
    res.status(403).json({ error: 'Audio host is not in the permitted streaming allowlist.' });
    return;
  }

  try {
    const upstream = await fetch(parsed.toString(), { redirect: 'manual' });
    if (!upstream.ok || !upstream.body) {
      res.status(502).json({ error: 'Upstream audio stream unavailable.' });
      return;
    }

    const contentType = upstream.headers.get('content-type') || 'audio/mp4';
    if (!contentType.startsWith('audio/') && contentType !== 'application/octet-stream') {
      res.status(415).json({ error: 'Upstream response is not audio.' });
      return;
    }

    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    const arrayBuffer = await upstream.arrayBuffer();
    res.send(Buffer.from(arrayBuffer));
  } catch {
    res.status(502).json({ error: 'Error streaming audio preview.' });
  }
});

// --- Universal Music Platform URL Resolver (SSRF-hardened Allowlist) ---

interface ResolvedLink {
  platform: 'spotify' | 'apple-music' | 'soundcloud' | 'youtube' | 'bandcamp' | 'tidal' | 'amazon-music' | 'deezer';
  title: string;
  artist: string;
  artworkUrl: string;
  externalUrl: string;
  embedUrl: string | null;
  previewUrl: string | null;
  playlistTracks?: RoomQueueTrack[];
}

app.post('/api/resolve-link', async (req: Request, res: Response) => {
  const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
  if (!rawUrl || rawUrl.length > 500) {
    res.status(400).json({ error: 'Enter a valid music platform URL.' });
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    res.status(400).json({ error: 'Invalid URL format.' });
    return;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    res.status(400).json({ error: 'Only HTTP(S) music links are supported.' });
    return;
  }

  const host = parsed.hostname.toLowerCase();
  const session = getSessionFromRequest(req);
  const spotifyToken = session ? await getValidSpotifyToken(session, res) : null;

  try {
    // 1. Spotify (single track OR full playlist / album unpacking)
    if (host === 'open.spotify.com' || host === 'play.spotify.com') {
      const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(parsed.toString())}`;
      const resp = await fetch(oembedUrl);
      const data = resp.ok
        ? ((await resp.json()) as { title?: string; thumbnail_url?: string; author_name?: string })
        : {};

      const pathMatch = parsed.pathname.match(/\/(track|album|playlist|episode)\/([A-Za-z0-9]+)/);
      const embedUrl = pathMatch
        ? `https://open.spotify.com/embed/${pathMatch[1]}/${pathMatch[2]}?utm_source=generator&theme=0`
        : null;

      let playlistTracks: RoomQueueTrack[] | undefined;
      if (pathMatch && (pathMatch[1] === 'playlist' || pathMatch[1] === 'album')) {
        const unpacked = await resolveVoiceTracks(parsed.toString(), undefined, spotifyToken);
        if (unpacked.tracks.length > 0) {
          playlistTracks = unpacked.tracks;
        }
      }

      const resolved: ResolvedLink = {
        platform: 'spotify',
        title: data.title || 'Spotify Track',
        artist: data.author_name || 'Spotify',
        artworkUrl: data.thumbnail_url || '',
        externalUrl: parsed.toString(),
        embedUrl,
        previewUrl: null,
        playlistTracks,
      };
      res.json({ resolved });
      return;
    }

    // 2. SoundCloud
    if (host === 'soundcloud.com' || host === 'www.soundcloud.com' || host === 'm.soundcloud.com') {
      const oembedUrl = `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(parsed.toString())}`;
      const resp = await fetch(oembedUrl);
      const data = resp.ok
        ? ((await resp.json()) as { title?: string; author_name?: string; thumbnail_url?: string })
        : {};

      const embedUrl = `https://w.soundcloud.com/player/?url=${encodeURIComponent(parsed.toString())}&color=%2322c55e&auto_play=false&hide_related=true&show_comments=false&show_user=true`;

      const resolved: ResolvedLink = {
        platform: 'soundcloud',
        title: data.title || 'SoundCloud Track',
        artist: data.author_name || 'SoundCloud',
        artworkUrl: data.thumbnail_url || '',
        externalUrl: parsed.toString(),
        embedUrl,
        previewUrl: null,
      };
      res.json({ resolved });
      return;
    }

    // 3. Apple Music (single track OR full album unpacking)
    if (host === 'music.apple.com' || host === 'itunes.apple.com') {
      const idParam = parsed.searchParams.get('i');
      const pathIds = parsed.pathname.match(/\/(\d+)(?:\/|$)/);
      const trackId = idParam || pathIds?.[1];
      let title = 'Apple Music Track';
      let artist = 'Apple Music';
      let artworkUrl = '';
      let previewUrl: string | null = null;
      let playlistTracks: RoomQueueTrack[] | undefined;

      if (!idParam && trackId) {
        const unpacked = await resolveVoiceTracks(parsed.toString());
        if (unpacked.tracks.length > 1) {
          playlistTracks = unpacked.tracks;
          title = unpacked.playlistTitle || unpacked.tracks[0].album || title;
          artist = unpacked.tracks[0].artist || artist;
          artworkUrl = unpacked.tracks[0].artworkUrl || '';
        }
      }

      if (!playlistTracks && trackId) {
        const lookup = await fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(trackId)}`);
        if (lookup.ok) {
          const json = (await lookup.json()) as {
            results?: Array<{
              trackName?: string;
              collectionName?: string;
              artistName?: string;
              artworkUrl100?: string;
              previewUrl?: string;
            }>;
          };
          const hit = json.results?.[0];
          if (hit) {
            title = hit.trackName || hit.collectionName || title;
            artist = hit.artistName || artist;
            artworkUrl = (hit.artworkUrl100 || '').replace('100x100bb', '300x300bb');
            previewUrl = hit.previewUrl || null;
          }
        }
      }

      const embedUrl = `https://embed.music.apple.com${parsed.pathname}${parsed.search}`;

      const resolved: ResolvedLink = {
        platform: 'apple-music',
        title,
        artist,
        artworkUrl,
        externalUrl: parsed.toString(),
        embedUrl,
        previewUrl,
        playlistTracks,
      };
      res.json({ resolved });
      return;
    }

    // 4. YouTube / YouTube Music (video OR playlist unpacking)
    if (
      host === 'www.youtube.com' ||
      host === 'youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtu.be'
    ) {
      const oembedUrl = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(parsed.toString())}`;
      const resp = await fetch(oembedUrl);
      const data = resp.ok
        ? ((await resp.json()) as { title?: string; author_name?: string; thumbnail_url?: string })
        : {};

      let videoId = parsed.searchParams.get('v');
      if (!videoId && host === 'youtu.be') {
        videoId = parsed.pathname.replace(/^\//, '').split('/')[0] || null;
      }

      let playlistTracks: RoomQueueTrack[] | undefined;
      let playlistTitle: string | undefined;
      if (parsed.searchParams.get('list')) {
        const unpacked = await resolveVoiceTracks(parsed.toString());
        if (unpacked.tracks.length > 0) {
          playlistTracks = unpacked.tracks;
          playlistTitle = unpacked.playlistTitle;
        }
      }

      const resolved: ResolvedLink = {
        platform: 'youtube',
        title: playlistTitle || data.title || 'YouTube Music Track',
        artist: data.author_name || 'YouTube Music',
        artworkUrl: data.thumbnail_url || playlistTracks?.[0]?.artworkUrl || '',
        externalUrl: parsed.toString(),
        embedUrl: videoId ? `https://www.youtube.com/embed/${encodeURIComponent(videoId)}` : null,
        previewUrl: null,
        playlistTracks,
      };
      res.json({ resolved });
      return;
    }

    // 5. Tidal / Bandcamp / Amazon Music / Deezer
    if (host === 'tidal.com' || host === 'listen.tidal.com') {
      res.json({
        resolved: {
          platform: 'tidal',
          title: 'Tidal Stream Link',
          artist: 'Tidal — Use Live Tab Audio Capture for real-time FFT visualization',
          artworkUrl: '',
          externalUrl: parsed.toString(),
          embedUrl: null,
          previewUrl: null,
        } satisfies ResolvedLink,
      });
      return;
    }

    if (host.endsWith('.bandcamp.com') || host === 'bandcamp.com') {
      res.json({
        resolved: {
          platform: 'bandcamp',
          title: decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || 'Bandcamp Release').replace(
            /-/g,
            ' ',
          ),
          artist: host.replace('.bandcamp.com', ''),
          artworkUrl: '',
          externalUrl: parsed.toString(),
          embedUrl: null,
          previewUrl: null,
        } satisfies ResolvedLink,
      });
      return;
    }

    if (host === 'music.amazon.com' || host.endsWith('.deezer.com') || host === 'deezer.com') {
      const isDeezer = host.includes('deezer');
      res.json({
        resolved: {
          platform: isDeezer ? 'deezer' : 'amazon-music',
          title: isDeezer ? 'Deezer Stream Link' : 'Amazon Music Link',
          artist: 'Use Live Tab Audio Capture to visualize live playback',
          artworkUrl: '',
          externalUrl: parsed.toString(),
          embedUrl: null,
          previewUrl: null,
        } satisfies ResolvedLink,
      });
      return;
    }

    res.status(400).json({
      error:
        'Supported URLs: Spotify, Apple Music, SoundCloud, YouTube / YouTube Music, Tidal, Bandcamp, Amazon Music, and Deezer.',
    });
  } catch {
    res.status(502).json({ error: 'Could not resolve track metadata from that platform.' });
  }
});

// --- Discord Activity Configuration, OAuth2 Token Exchange & Slash Command Registration ---

app.get('/api/discord/config', (req: Request, res: Response) => {
  const clientId = process.env.DISCORD_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.DISCORD_CLIENT_SECRET?.trim() || '';
  const publicKey = process.env.DISCORD_PUBLIC_KEY?.trim() || '';
  const botToken = process.env.DISCORD_BOT_TOKEN?.trim() || '';
  const appUrl = getAppBaseUrl(req);
  let urlMappingTarget = appUrl;
  try {
    urlMappingTarget = new URL(appUrl).host;
  } catch {
    // Keep fallback
  }

  res.json({
    configured: Boolean(clientId && clientSecret),
    interactionsConfigured: Boolean(publicKey),
    botConfigured: Boolean(clientId && botToken),
    clientId,
    installUrl: clientId
      ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(clientId)}`
      : '',
    appUrl,
    interactionsUrl: `${appUrl}/api/discord/interactions`,
    oauthCallbackUrl: `${appUrl}/auth/discord/callback`,
    urlMappingTarget,
  });
});

app.post('/api/discord/token', async (req: Request, res: Response) => {
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  if (!code || code.length > 256) {
    res.status(400).json({ error: 'Missing or invalid authorization code.' });
    return;
  }

  const clientId = process.env.DISCORD_CLIENT_ID?.trim();
  const clientSecret = process.env.DISCORD_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    res.status(503).json({ error: 'Discord Activity credentials are not configured on the server.' });
    return;
  }

  try {
    const tokenResp = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: 'authorization_code',
        code,
      }),
    });

    if (!tokenResp.ok) {
      res.status(502).json({ error: 'Discord token exchange failed.' });
      return;
    }

    const data = (await tokenResp.json()) as { access_token?: string };
    if (!data.access_token) {
      res.status(502).json({ error: 'Discord did not return an access token.' });
      return;
    }

    res.json({ access_token: data.access_token });
  } catch {
    res.status(502).json({ error: 'Could not reach Discord OAuth API.' });
  }
});

app.get(['/auth/discord/callback', '/auth/discord/callback/'], (_req: Request, res: Response) => {
  res.send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>WMP Visualizer Discord</title>
    <style>
      body { font-family: system-ui, sans-serif; background: #0b0d10; color: #e4e4e7; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; text-align: center; }
      .box { max-width: 380px; border: 1px solid #27272a; background: #14171c; padding: 24px; border-radius: 8px; }
    </style>
  </head>
  <body>
    <div class="box">
      <h1 style="font-size:16px;margin:0 0 8px;">WMP Visualizer for Discord</h1>
      <p style="font-size:13px;color:#a1a1aa;margin:0;">Authorization complete. You can close this window and return to Discord.</p>
    </div>
  </body>
</html>`);
});

app.post('/api/room/command', async (req: Request, res: Response) => {
  const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
  const rawRoomId = typeof req.body?.roomId === 'string' ? req.body.roomId.trim() : '';
  const senderName =
    typeof req.body?.name === 'string' && req.body.name.trim()
      ? req.body.name.trim().slice(0, 40)
      : 'Listener';

  if (!command) {
    res.status(400).json({ ok: false, error: 'Enter a command like V!P <song or playlist URL> or V!Next.' });
    return;
  }

  const session = getSessionFromRequest(req);
  const spotifyToken = session ? await getValidSpotifyToken(session) : null;

  try {
    if (rawRoomId && ROOM_ID_RE.test(rawRoomId)) {
      const room = getOrCreateRoom(rawRoomId);
      const result = await executeVoiceCommand(room, command, senderName, spotifyToken);
      res.json(result);
      return;
    }

    // Standalone local command execution (for solo browser playback outside a room)
    const ephemeralRoom: RoomState = {
      roomId: 'solo',
      visualizerMode: 'ambience',
      visualizerColorId: 'cycle',
      customColorHex: '#38bdf8',
      isPlaying: true,
      trackTitle: BUILTIN_ROOM_DEMO_TRACKS[0].title,
      trackArtist: BUILTIN_ROOM_DEMO_TRACKS[0].artist,
      trackId: BUILTIN_ROOM_DEMO_TRACKS[0].id,
      queue: Array.isArray(req.body?.queue) ? (req.body.queue as RoomQueueTrack[]).slice(0, 60) : [],
      queueIndex: typeof req.body?.queueIndex === 'number' ? req.body.queueIndex : 0,
      updatedAt: Date.now(),
      lastActivityAt: Date.now(),
      clients: new Map(),
    };
    const result = await executeVoiceCommand(ephemeralRoom, command, senderName, spotifyToken);
    res.json(result);
  } catch {
    res.status(502).json({ ok: false, error: 'Could not run voice command right now.' });
  }
});

app.post('/api/discord/register-commands', async (_req: Request, res: Response) => {
  const clientId = process.env.DISCORD_CLIENT_ID?.trim();
  const botToken = process.env.DISCORD_BOT_TOKEN?.trim();
  if (!clientId || !botToken) {
    res.status(400).json({
      error: 'Add DISCORD_CLIENT_ID and DISCORD_BOT_TOKEN in Settings -> Secrets first to register Discord commands.',
    });
    return;
  }

  const commandsPayload = [
    {
      name: 'visualizer',
      description: 'Launch WMP Visualizer right on your Discord VC screen',
      type: 1,
      integration_types: [0, 1],
      contexts: [0, 1, 2],
      options: [
        {
          name: 'style',
          description: 'Pick a visualizer style to open with',
          type: 3,
          required: false,
          choices: [
            { name: 'Water', value: 'ambience' },
            { name: 'Starburst', value: 'wmp-starburst' },
            { name: 'Firestorm', value: 'firestorm' },
            { name: 'Aurora', value: 'aurora' },
            { name: 'Solar Eclipse', value: 'eclipse' },
            { name: 'Kaleidoscope', value: 'kaleidoscope' },
            { name: 'Electric Nebula', value: 'electric-nebula' },
            { name: 'Planet Earth', value: 'planet-earth' },
            { name: 'Fractal Spiral', value: 'fractal-spiral' },
            { name: 'Liquid Chrome', value: 'liquid-chrome' },
            { name: 'Optical Vortex', value: 'optical-vortex' },
            { name: 'Escher Cubes', value: 'escher-cubes' },
            { name: 'Liquid Silk', value: 'alchemy' },
            { name: 'Color Swirl', value: 'milkdrop-vortex' },
            { name: 'Star Tunnel', value: 'starfield-tunnel' },
            { name: 'Lava Lamp', value: 'geiss-plasma' },
            { name: 'Classic Bars', value: 'bars-waves' },
          ],
        },
        {
          name: 'color',
          description: 'Pick a visualizer color theme',
          type: 3,
          required: false,
          choices: [
            { name: 'Auto', value: 'cycle' },
            { name: 'Blue', value: 'cobalt' },
            { name: 'Green', value: 'emerald' },
            { name: 'Purple', value: 'violet' },
            { name: 'Gold', value: 'amber' },
            { name: 'Red', value: 'crimson' },
            { name: 'Pink', value: 'rose' },
          ],
        },
      ],
    },
    {
      name: 'vp',
      description: 'Queue and play a song in the VC visualizer (like V!P)',
      type: 1,
      integration_types: [0, 1],
      contexts: [0, 1, 2],
      options: [
        {
          name: 'song',
          description: 'Song name, artist, or Spotify / Apple Music / YouTube URL',
          type: 3,
          required: true,
        },
      ],
    },
    {
      name: 'vnext',
      description: 'Skip to the next song in the VC visualizer queue (like V!Next)',
      type: 1,
      integration_types: [0, 1],
      contexts: [0, 1, 2],
    },
    {
      name: 'vpause',
      description: 'Pause or resume the VC visualizer playback (like V!Pause)',
      type: 1,
      integration_types: [0, 1],
      contexts: [0, 1, 2],
    },
    {
      name: 'vqueue',
      description: 'Show the current VC visualizer song queue (like V!Queue)',
      type: 1,
      integration_types: [0, 1],
      contexts: [0, 1, 2],
    },
  ];

  try {
    const commandsUrl = `https://discord.com/api/v10/applications/${encodeURIComponent(clientId)}/commands`;
    const authHeaders = {
      Authorization: `Bot ${botToken}`,
      'Content-Type': 'application/json',
    };

    // Preserve Discord Activity's Primary Entry Point command (type 4) so bulk PUT never fails with error 50240
    const preservedEntryPoints: Array<Record<string, unknown>> = [];
    const existingResp = await fetch(commandsUrl, { method: 'GET', headers: authHeaders });
    if (existingResp.ok) {
      const existingList = (await existingResp.json()) as Array<{
        id?: string;
        name?: string;
        description?: string;
        type?: number;
        handler?: number;
        integration_types?: number[];
        contexts?: number[];
      }>;
      for (const cmd of existingList) {
        if (cmd.type === 4) {
          preservedEntryPoints.push({
            id: cmd.id,
            name: cmd.name || 'launch',
            description: cmd.description || 'Launch WMP Visualizer',
            type: 4,
            handler: cmd.handler ?? 2,
            integration_types: cmd.integration_types ?? [0, 1],
            contexts: cmd.contexts ?? [0, 1, 2],
          });
        }
      }
    }

    const bulkPayload = [...preservedEntryPoints, ...commandsPayload];
    const resp = await fetch(commandsUrl, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify(bulkPayload),
    });

    if (resp.ok) {
      const registered = (await resp.json()) as Array<{ id?: string; name?: string }>;
      res.json({
        ok: true,
        commandName: 'visualizer',
        commands: registered.map((c) => c.name).filter(Boolean),
      });
      return;
    }

    // Fallback: register each slash command individually via POST (never touches the Primary Entry Point command)
    const registeredNames: string[] = [];
    let lastErrorStatus = resp.status;
    let lastErrorText = await resp.text().catch(() => '');

    for (const cmd of commandsPayload) {
      const singleResp = await fetch(commandsUrl, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(cmd),
      });
      if (singleResp.ok) {
        const created = (await singleResp.json()) as { name?: string };
        if (created.name) registeredNames.push(created.name);
      } else {
        lastErrorStatus = singleResp.status;
        lastErrorText = await singleResp.text().catch(() => '');
      }
    }

    if (registeredNames.length > 0) {
      res.json({
        ok: true,
        commandName: 'visualizer',
        commands: registeredNames,
      });
      return;
    }

    res.status(lastErrorStatus).json({
      error: `Discord rejected command registration (${lastErrorStatus}). Check your Bot Token & Client ID.`,
      detail: lastErrorText.slice(0, 240),
    });
  } catch {
    res.status(502).json({ error: 'Could not reach Discord API to register commands.' });
  }
});

// --- WebSocket Real-Time Room Sync for Discord Voice Channels & Shared Watch Parties ---

function attachRoomWebSocketServer(server: http.Server): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on('upgrade', (request, socket, head) => {
    try {
      const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (reqUrl.pathname === '/ws/room') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket) => {
    let activeRoom: RoomState | null = null;
    const participantId = crypto.randomBytes(8).toString('hex');

    ws.on('message', (raw) => {
      let msg: {
        type?: string;
        roomId?: string;
        name?: string;
        avatarUrl?: string;
        source?: string;
        command?: string;
        patch?: {
          visualizerMode?: string;
          visualizerColorId?: string;
          customColorHex?: string;
          isPlaying?: boolean;
          trackTitle?: string;
          trackArtist?: string;
          trackId?: string;
        };
      };
      try {
        msg = JSON.parse(String(raw)) as typeof msg;
      } catch {
        return;
      }

      if (msg.type === 'ping') {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
        return;
      }

      if (msg.type === 'room:join') {
        const roomId = typeof msg.roomId === 'string' ? msg.roomId.trim() : '';
        if (!ROOM_ID_RE.test(roomId)) {
          return;
        }

        // Leave previous room if switching
        if (activeRoom) {
          activeRoom.clients.delete(ws);
          activeRoom.lastActivityAt = Date.now();
          broadcastRoomState(activeRoom);
        }

        const room = getOrCreateRoom(roomId);
        if (room.clients.size >= 100) {
          ws.send(JSON.stringify({ type: 'room:error', error: 'Room is full.' }));
          return;
        }

        const cleanName =
          typeof msg.name === 'string' && msg.name.trim()
            ? msg.name.trim().slice(0, 40)
            : 'Listener';
        const cleanAvatar =
          typeof msg.avatarUrl === 'string' && /^https:\/\/cdn\.discordapp\.com\//.test(msg.avatarUrl)
            ? msg.avatarUrl.slice(0, 240)
            : undefined;
        const source: 'discord' | 'web' = msg.source === 'discord' ? 'discord' : 'web';

        const participant: RoomParticipant = {
          id: participantId,
          name: cleanName,
          avatarUrl: cleanAvatar,
          source,
        };

        room.clients.set(ws, participant);
        room.lastActivityAt = Date.now();
        activeRoom = room;

        // Send authoritative state to the joining client and broadcast updated presence to everyone
        ws.send(JSON.stringify({ type: 'room:init', state: serializeRoom(room), selfId: participantId }));
        broadcastRoomState(room, ws);
        return;
      }

      if (msg.type === 'room:command' && activeRoom && typeof msg.command === 'string') {
        const roomRef = activeRoom;
        const sender = roomRef.clients.get(ws);
        void executeVoiceCommand(roomRef, msg.command, sender?.name || 'Listener').then((result) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'room:command:result',
                ok: result.ok,
                message: result.message,
              }),
            );
          }
        });
        return;
      }

      if (msg.type === 'room:update' && activeRoom && msg.patch && typeof msg.patch === 'object') {
        const p = msg.patch;
        let changed = false;

        if (typeof p.visualizerMode === 'string' && VALID_VISUALIZER_MODES.has(p.visualizerMode)) {
          activeRoom.visualizerMode = p.visualizerMode;
          changed = true;
        }
        if (typeof p.visualizerColorId === 'string' && VALID_COLOR_IDS.has(p.visualizerColorId)) {
          activeRoom.visualizerColorId = p.visualizerColorId;
          changed = true;
        }
        if (typeof p.customColorHex === 'string' && HEX_COLOR_RE.test(p.customColorHex)) {
          activeRoom.customColorHex = p.customColorHex;
          changed = true;
        }
        if (typeof p.isPlaying === 'boolean') {
          activeRoom.isPlaying = p.isPlaying;
          changed = true;
        }
        if (typeof p.trackTitle === 'string' && p.trackTitle.trim()) {
          activeRoom.trackTitle = p.trackTitle.trim().slice(0, 100);
          changed = true;
        }
        if (typeof p.trackArtist === 'string' && p.trackArtist.trim()) {
          activeRoom.trackArtist = p.trackArtist.trim().slice(0, 100);
          changed = true;
        }
        if (typeof p.trackId === 'string' && p.trackId.length <= 80) {
          activeRoom.trackId = p.trackId;
          changed = true;
        }

        if (changed) {
          const sender = activeRoom.clients.get(ws);
          activeRoom.updatedBy = sender?.name;
          activeRoom.updatedAt = Date.now();
          activeRoom.lastActivityAt = Date.now();
          broadcastRoomState(activeRoom, ws);
        }
      }
    });

    ws.on('close', () => {
      if (activeRoom) {
        activeRoom.clients.delete(ws);
        activeRoom.lastActivityAt = Date.now();
        broadcastRoomState(activeRoom);
        activeRoom = null;
      }
    });
  });
}

async function startServer(): Promise<void> {
  const httpServer = http.createServer(app);
  attachRoomWebSocketServer(httpServer);

  const distPath = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      '/assets',
      express.static(path.join(distPath, 'assets'), {
        immutable: true,
        maxAge: '1y',
      }),
      (_req, res) => {
        res.status(404).end();
      },
    );

    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === 'index.html' || base === 'sw.js' || base === 'registerSW.js' || base === 'manifest.webmanifest') {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      }),
    );

    app.get('*', (req, res) => {
      // Never serve index.html for missing JS/CSS/image/font assets (prevents MIME-type white screen)
      if (/\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|json|webmanifest)$/i.test(req.path)) {
        res.status(404).end();
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`WMP Visualizer server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
