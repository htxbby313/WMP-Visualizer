// Lightweight wrapper around the official Spotify Web Playback SDK
// Enables full-length Spotify Premium track & playlist playback directly inside WMP Visualizer

interface SpotifySdkPlayer {
  connect: () => Promise<boolean>;
  disconnect: () => void;
  togglePlay: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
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

function loadSpotifySdkScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.Spotify?.Player) return Promise.resolve();
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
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
  onStateChange?: (state: { paused: boolean; positionMs: number; durationMs: number }) => void,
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

    player.addListener('account_error', () => {
      finish({ ok: false, error: 'Spotify Premium is required for full-length in-browser Spotify playback.' });
    });

    player.addListener('initialization_error', () => {
      finish({ ok: false, error: 'Browser blocked Spotify DRM playback initialization.' });
    });

    player.addListener('authentication_error', () => {
      finish({ ok: false, error: 'Spotify session needs reconnect with streaming permission.' });
    });

    player.addListener('player_state_changed', (payload) => {
      const state = payload as { paused?: boolean; position?: number; duration?: number } | null;
      if (state && typeof state.paused === 'boolean') {
        onStateChange?.({
          paused: state.paused,
          positionMs: state.position ?? 0,
          durationMs: state.duration ?? 0,
        });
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
