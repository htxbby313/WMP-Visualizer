export type MusicPlatform =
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

export type VisualizerMode =
  | 'ambience'
  | 'wmp-starburst'
  | 'firestorm'
  | 'aurora'
  | 'eclipse'
  | 'kaleidoscope'
  | 'electric-nebula'
  | 'planet-earth'
  | 'fractal-spiral'
  | 'liquid-chrome'
  | 'optical-vortex'
  | 'escher-cubes'
  | 'optical-beans'
  | 'cafe-wall'
  | 'optical-chess'
  | 'optical-curves'
  | 'kametanjo'
  | 'optical-lines'
  | 'escher-color'
  | 'escher-weave'
  | 'vitriol-mandala'
  | 'prayer-wheel'
  | 'all-seeing-eye'
  | 'neon-heart'
  | 'bio-cells'
  | 'cloud-drift'
  | 'chroma-wash'
  | 'reef-aquarium'
  | 'moss-scales'
  | 'ancient-ruins'
  | 'mosaic-kite'
  | 'iron-wrenches'
  | 'retro-mask'
  | 'alchemy'
  | 'milkdrop-vortex'
  | 'starfield-tunnel'
  | 'geiss-plasma'
  | 'avs-fractal'
  | 'battery'
  | 'bars-waves'
  | 'scope'
  | 'plenoptic';

export type PlayerSkinId =
  | 'winamp-graphite'
  | 'wmp-chrome'
  | 'itunes-brushed'
  | 'crt-amber';

export type VisualizerColorId =
  | 'cycle'
  | 'cobalt'
  | 'emerald'
  | 'violet'
  | 'amber'
  | 'crimson'
  | 'rose'
  | 'custom';

export interface VisualizerColorSpec {
  mode: 'cycle' | 'fixed';
  baseHue: number;
  spread: number;
  palette: [string, string, string, string];
}

export type SynthPresetId = 'y2k-trance' | 'jungle-97' | 'acid-303' | 'triphop-01';

export type AudioInputKind = 'file-or-stream' | 'synth' | 'tab-capture' | 'mic-capture' | 'spotify-sync';

export interface SpotifyPlaybackRestrictions {
  seeking?: boolean;
  skippingPrev?: boolean;
  skippingNext?: boolean;
  togglingShuffle?: boolean;
  togglingRepeat?: boolean;
  pausing?: boolean;
  resuming?: boolean;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec: number;
  platform: MusicPlatform;
  artworkUrl?: string;
  audioUrl?: string;
  externalUrl?: string;
  embedUrl?: string | null;
  synthPresetId?: SynthPresetId;
  bpm?: number;
  spotifyUri?: string;
  spotifyId?: string;
  explicit?: boolean;
  mediaType?: 'track' | 'episode';
  showName?: string;
  requestedBy?: string;
}

export interface AudioFrame {
  freqData: Uint8Array;
  timeData: Uint8Array;
  bass: number;
  mid: number;
  treble: number;
  rms: number;
  beat: number;
  sampleRate: number;
  isSignalActive: boolean;
}

export interface EqPreset {
  id: string;
  name: string;
  preamp: number;
  bands: number[]; // 10 bands, -12 to +12 dB
}

export interface ProviderConnectionInfo {
  configured: boolean;
  connected: boolean;
  profile: {
    id: string;
    displayName: string;
    avatarUrl?: string;
  } | null;
  callbackUrl: string;
  requiredEnvVars: string[];
}

export interface PlatformStatusResponse {
  sessionToken?: string | null;
  spotify: ProviderConnectionInfo;
  soundcloud: ProviderConnectionInfo;
}

export interface SpotifyNowPlaying {
  active: boolean;
  isPlaying: boolean;
  progressMs?: number;
  deviceName?: string;
  restrictions?: SpotifyPlaybackRestrictions;
  track: {
    id: string;
    uri?: string;
    title: string;
    artist: string;
    album: string;
    showName?: string;
    mediaType?: 'track' | 'episode';
    explicit?: boolean;
    durationMs: number;
    artworkUrl: string;
    previewUrl: string | null;
    externalUrl: string;
  } | null;
  audioFeatures: {
    tempo: number;
    energy: number;
    danceability: number;
    valence: number;
  } | null;
}

export interface SpotifyPlaylistSummary {
  id: string;
  name: string;
  trackCount: number;
  artworkUrl: string;
  owner: string;
  externalUrl: string;
  uri: string;
}

export interface ResolvedLink {
  platform: 'spotify' | 'apple-music' | 'soundcloud' | 'youtube' | 'bandcamp' | 'tidal' | 'amazon-music' | 'deezer';
  title: string;
  artist: string;
  artworkUrl: string;
  externalUrl: string;
  embedUrl: string | null;
  previewUrl: string | null;
  playlistTracks?: Track[];
}

export interface DiscordConfigInfo {
  configured: boolean;
  interactionsConfigured: boolean;
  botConfigured: boolean;
  clientId: string;
  installUrl: string;
  appUrl: string;
  interactionsUrl: string;
  oauthCallbackUrl: string;
  urlMappingTarget: string;
}

export interface RoomParticipant {
  id: string;
  name: string;
  avatarUrl?: string;
  source: 'discord' | 'web';
}

export interface RoomQueueTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec: number;
  platform: MusicPlatform;
  artworkUrl?: string;
  audioUrl?: string;
  externalUrl?: string;
  embedUrl?: string | null;
  synthPresetId?: SynthPresetId;
  requestedBy?: string;
  spotifyUri?: string;
  spotifyId?: string;
  explicit?: boolean;
  mediaType?: 'track' | 'episode';
  showName?: string;
}

export interface SharedRoomState {
  roomId: string;
  visualizerMode: VisualizerMode;
  visualizerColorId: VisualizerColorId;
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
  participants: RoomParticipant[];
}

