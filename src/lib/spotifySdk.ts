// Lightweight wrapper around the official Spotify Web Playback SDK
// Enables full-length Spotify Premium track & playlist playback directly inside WMP Visualizer

export interface SpotifySdkTrackInfo {
  id: string;
  uri: string;
  name: string;
  artist: string;
  album: string;
  artworkUrl: string;
  durationMs: number;
}

export interface SpotifySdkRestrictions {
  seeking: boolean;
  skippingPrev: boolean;
  skippingNext: boolean;
  togglingShuffle: boolean;
  togglingRepeat: boolean;
  pausing: boolean;
  resuming: boolean;
}

export interface SpotifySdkStateSnapshot {
  paused: boolean;
  positionMs: number;
  durationMs: number;
  track: SpotifySdkTrackInfo | null;
  restrictions: SpotifySdkRestrictions;
}

export type SpotifySdkStateUpdate = SpotifySdkStateSnapshot;

interface RawSpotifyPlaybackState {
  paused?: boolean;
  position?: number;
  duration?: number;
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
  track_window?: {
    current_track?: {
      id?: string;
      uri?: string;
      name?: string;
      duration_ms?: number;
      artists?: Array<{ name?: string }>;
      album?: {
        name?: string;
        images?: Array<{ url?: string }>;
      };
    };
  };
}

interface SpotifySdkPlayer {
  connect: () => Promise<boolean>;
  disconnect: () => void;
  activateElement?: () => Promise<void>;
  getCurrentState?: () => Promise<RawSpotifyPlaybackState | null>;
  togglePlay: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  nextTrack?: () => Promise<void>;
  previousTrack?: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
  addListener: (event: string, cb: (payload: unknown) => void) => void;
}

declare global {
  interface Window {
    onSpotifyWebPlaybackSDKReady?: () => void;
    Spotify?: {
      Player: new (opts: {
        name: string;
        getOAuthToken: (cb: (token: string) => void) => void;
        volume?: number;
      }) => SpotifySdkPlayer;
    };
  }
}

let sdkLoadPromise: Promise<void> | null = null;
let activePlayer: SpotifySdkPlayer | null = null;
let activeDeviceId: string | null = null;

function mapRawState(state: RawSpotifyPlaybackState | null): SpotifySdkStateSnapshot | null {
  if (!state || typeof state.paused !== 'boolean') return null;
  const rawTrack = state.track_window?.current_track;
  const track: SpotifySdkTrackInfo | null =
    rawTrack && rawTrack.name
      ? {
          id: rawTrack.id || rawTrack.uri || 'spotify-track',
          uri: rawTrack.uri || '',
          name: rawTrack.name,
          artist: (rawTrack.artists ?? []).map((a) => a.name).filter(Boolean).join(', ') || 'Spotify',
          album: rawTrack.album?.name || '',
          artworkUrl: rawTrack.album?.images?.[0]?.url || '',
          durationMs: state.duration ?? rawTrack.duration_ms ?? 0,
        }
      : null;

  const d = state.disallows ?? {};
  return {
    paused: state.paused,
    positionMs: state.position ?? 0,
    durationMs: state.duration ?? rawTrack?.duration_ms ?? 0,
    track,
    restrictions: {
      seeking: Boolean(d.seeking),
      skippingPrev: Boolean(d.skipping_prev),
      skippingNext: Boolean(d.skipping_next),
      togglingShuffle: Boolean(d.toggling_shuffle),
      togglingRepeat: Boolean(d.toggling_repeat_context || d.toggling_repeat_track),
      pausing: Boolean(d.pausing),
      resuming: Boolean(d.resuming),
    },
  };
}

function loadSpotifySdkScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.Spotify?.Player) return Promise.resolve();
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      sdkLoadPromise = null;
      reject(new Error('Spotify Web Playback SDK timed out while loading.'));
    }, 10_000);

    window.onSpotifyWebPlaybackSDKReady = () => {
      window.clearTimeout(timeout);
      resolve();
    };

    const existing = document.querySelector<HTMLScriptElement>('script[src="https://sdk.scdn.co/spotify-player.js"]');
    if (existing) return;

    const script = document.createElement('script');
    script.src = 'https://sdk.scdn.co/spotify-player.js';
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timeout);
      sdkLoadPromise = null;
      reject(new Error('Could not load Spotify Web Playback SDK.'));
    };
    document.body.appendChild(script);
  });

  return sdkLoadPromise;
}

export interface SpotifySdkConnectResult {
  ok: boolean;
  deviceId?: string;
  error?: string;
}

export async function connectSpotifyWebPlayer(
  getAccessToken: () => Promise<string | null>,
  onStateChange?: (state: SpotifySdkStateSnapshot) => void,
): Promise<SpotifySdkConnectResult> {
  if (activePlayer && activeDeviceId) {
    return { ok: true, deviceId: activeDeviceId };
  }

  try {
    await loadSpotifySdkScript();
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Spotify SDK unavailable.' };
  }

  if (!window.Spotify?.Player) {
    return { ok: false, error: 'Spotify Web Playback SDK not available in this browser.' };
  }

  return new Promise<SpotifySdkConnectResult>((resolve) => {
    let settled = false;
    const finish = (result: SpotifySdkConnectResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const player = new window.Spotify!.Player({
      name: 'WMP Visualizer Web Deck',
      getOAuthToken: (cb) => {
        void getAccessToken().then((token) => {
          if (token) cb(token);
        });
      },
      volume: 0.8,
    });

    player.addListener('ready', (payload) => {
      const data = payload as { device_id?: string };
      if (data?.device_id) {
        activePlayer = player;
        activeDeviceId = data.device_id;
        finish({ ok: true, deviceId: data.device_id });
      }
    });

    player.addListener('not_ready', () => {
      activeDeviceId = null;
    });

    player.addListener('account_error', () => {
      finish({
        ok: false,
        error:
          'Spotify Premium lets you play any track, podcast episode or audiobook, ad-free and with better audio quality. Go to spotify.com/premium to try it for free.',
      });
    });

    player.addListener('initialization_error', () => {
      finish({ ok: false, error: 'Browser blocked Spotify DRM playback initialization.' });
    });

    player.addListener('authentication_error', () => {
      finish({ ok: false, error: 'Spotify session needs reconnect with streaming permission.' });
    });

    player.addListener('player_state_changed', (payload) => {
      const mapped = mapRawState(payload as RawSpotifyPlaybackState | null);
      if (mapped) {
        onStateChange?.(mapped);
      }
    });

    void player.connect().then((connected) => {
      if (!connected) {
        finish({ ok: false, error: 'Could not connect to Spotify Web Player.' });
      }
    });

    window.setTimeout(() => {
      finish({ ok: false, error: 'Timed out waiting for Spotify Web Player to become ready.' });
    }, 9000);
  });
}

export async function activateSpotifyElement(): Promise<void> {
  if (activePlayer?.activateElement) {
    await activePlayer.activateElement().catch(() => {});
  }
}

export async function getSpotifyWebPlayerState(): Promise<SpotifySdkStateSnapshot | null> {
  if (!activePlayer?.getCurrentState) return null;
  try {
    const raw = await activePlayer.getCurrentState();
    return mapRawState(raw);
  } catch {
    return null;
  }
}

export function getSpotifyWebDeviceId(): string | null {
  return activeDeviceId;
}

export async function setSpotifyWebVolume(volume: number): Promise<void> {
  if (activePlayer) {
    await activePlayer.setVolume(Math.max(0, Math.min(1, volume))).catch(() => {});
  }
}

export async function toggleSpotifyWebPause(): Promise<void> {
  if (activePlayer) {
    await activePlayer.togglePlay().catch(() => {});
  }
}

export async function pauseSpotifyWebPlayer(): Promise<void> {
  if (activePlayer) {
    await activePlayer.pause().catch(() => {});
  }
}

export async function nextSpotifyWebTrack(): Promise<void> {
  if (activePlayer?.nextTrack) {
    await activePlayer.nextTrack().catch(() => {});
  }
}

export async function previousSpotifyWebTrack(): Promise<void> {
  if (activePlayer?.previousTrack) {
    await activePlayer.previousTrack().catch(() => {});
  }
}

export async function seekSpotifyWebPlayer(sec: number): Promise<void> {
  if (activePlayer) {
    await activePlayer.seek(Math.max(0, Math.round(sec * 1000))).catch(() => {});
  }
}

export function disconnectSpotifyWebPlayer(): void {
  if (activePlayer) {
    activePlayer.disconnect();
    activePlayer = null;
  }
  activeDeviceId = null;
}
