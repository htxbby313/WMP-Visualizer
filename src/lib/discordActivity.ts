import { DiscordSDK } from '@discord/embedded-app-sdk';
import type { DiscordConfigInfo, VisualizerMode } from '../types/player';

export interface DiscordActivitySession {
  inDiscord: boolean;
  ready: boolean;
  isPip: boolean;
  channelName: string | null;
  roomId: string | null;
  user: {
    id: string;
    username: string;
    displayName: string;
    avatarUrl?: string;
  } | null;
  error: string | null;
}

export interface DiscordRichPresenceOptions {
  details: string;
  state: string;
  visualizerMode?: VisualizerMode;
  visualizerName?: string;
  isPlaying?: boolean;
  isLiveCapture?: boolean;
  roomId?: string | null;
  participantCount?: number;
}

const PUBLIC_DISCOVERY_BASE = 'https://wmp-visualizer.ai.studio/discovery';

const VISUALIZER_RICH_PRESENCE_ART: Partial<Record<VisualizerMode, string>> = {
  'starfield-tunnel': `${PUBLIC_DISCOVERY_BASE}/star-tunnel.jpeg`,
  'all-seeing-eye': `${PUBLIC_DISCOVERY_BASE}/cosmic-eye.jpeg`,
  firestorm: `${PUBLIC_DISCOVERY_BASE}/firestorm.jpeg`,
  'geiss-plasma': `${PUBLIC_DISCOVERY_BASE}/lava-lamp.jpeg`,
};

const DEFAULT_COVER_ART_URL = `${PUBLIC_DISCOVERY_BASE}/cover-art.jpg`;

export function isRunningInsideDiscord(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return (
    params.has('frame_id') ||
    params.has('instance_id') ||
    window.location.hostname.endsWith('.discordsays.com')
  );
}

export function getInitialRoomIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const channelId = params.get('channel_id');
  if (channelId && /^[A-Za-z0-9_-]{2,64}$/.test(channelId)) {
    return `ch-${channelId}`;
  }
  const instanceId = params.get('instance_id');
  if (instanceId && /^[A-Za-z0-9_-]{2,64}$/.test(instanceId)) {
    return `inst-${instanceId}`;
  }
  const webRoom = params.get('room');
  if (webRoom && /^[A-Za-z0-9_-]{2,64}$/.test(webRoom)) {
    return webRoom;
  }
  return null;
}

export function getDiscordGuildIdFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const guildId = params.get('guild_id');
  if (guildId && /^\d{15,22}$/.test(guildId)) {
    return guildId;
  }
  return null;
}

export function getDiscordClientIdFromHost(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const paramClientId = params.get('client_id');
  if (paramClientId && /^\d{15,22}$/.test(paramClientId)) {
    return paramClientId;
  }
  const host = window.location.hostname.toLowerCase();
  if (host.endsWith('.discordsays.com')) {
    const firstLabel = host.split('.')[0] || '';
    if (/^\d{15,22}$/.test(firstLabel)) return firstLabel;
  }
  return null;
}

// Kick off the Discord Activity HANDSHAKE immediately at module load time (0ms network delay)
// so Discord dismisses its "Starting Activity..." overlay right away.
let eagerSdk: DiscordSDK | null = null;
let eagerReadyPromise: Promise<void> | null = null;
let sessionStartSec: number = Math.floor(Date.now() / 1000);

export function hasEagerDiscordSdk(): boolean {
  return Boolean(eagerSdk);
}

function ensureEagerDiscordSdk(fallbackClientId?: string): DiscordSDK | null {
  if (eagerSdk) return eagerSdk;
  if (!isRunningInsideDiscord()) return null;

  const envClientId =
    typeof import.meta !== 'undefined' && typeof import.meta.env?.VITE_DISCORD_CLIENT_ID === 'string'
      ? import.meta.env.VITE_DISCORD_CLIENT_ID.trim()
      : '';
  const clientId = getDiscordClientIdFromHost() || fallbackClientId?.trim() || envClientId;
  if (!clientId) return null;

  try {
    eagerSdk = new DiscordSDK(clientId, { disableConsoleLogOverride: true });
    eagerReadyPromise = eagerSdk.ready().catch(() => {});
    return eagerSdk;
  } catch {
    return null;
  }
}

// Fire immediately when loaded inside Discord's iframe
if (typeof window !== 'undefined' && isRunningInsideDiscord()) {
  ensureEagerDiscordSdk();
}

/**
 * Connects to the already-bootstrapped Discord Embedded App SDK when launched inside Discord.
 * Safe no-op in regular desktop/mobile browsers.
 */
export async function connectDiscordActivity(
  config: DiscordConfigInfo | null,
  onLayoutChange: (isPip: boolean) => void,
): Promise<{ session: DiscordActivitySession; cleanup: () => void }> {
  const inDiscord = isRunningInsideDiscord();
  if (!inDiscord) {
    return {
      session: {
        inDiscord: false,
        ready: false,
        isPip: false,
        channelName: null,
        roomId: getInitialRoomIdFromUrl(),
        user: null,
        error: null,
      },
      cleanup: () => {},
    };
  }

  const fallbackRoomId = getInitialRoomIdFromUrl() || 'discord-lobby';
  const sdk = ensureEagerDiscordSdk(config?.clientId);

  if (!sdk) {
    return {
      session: {
        inDiscord: true,
        ready: true,
        isPip: false,
        channelName: 'Voice Channel',
        roomId: fallbackRoomId,
        user: null,
        error: null,
      },
      cleanup: () => {},
    };
  }

  const handleLayout = (event: { layout_mode?: number }) => {
    // Discord LayoutMode: 0 = FOCUSED, 1 = PIP (Picture-in-Picture)
    onLayoutChange(event.layout_mode === 1);
  };

  try {
    // Never hang indefinitely on ready() (guards against Discord iframe reload ghost-handshake)
    await Promise.race([
      eagerReadyPromise ?? sdk.ready(),
      new Promise<void>((resolve) => window.setTimeout(resolve, 3500)),
    ]);

    sessionStartSec = Math.floor(Date.now() / 1000);

    try {
      await sdk.subscribe('ACTIVITY_LAYOUT_MODE_UPDATE', handleLayout);
    } catch {
      // Optional event subscription
    }

    const roomId = sdk.channelId
      ? `ch-${sdk.channelId}`
      : sdk.instanceId
        ? `inst-${sdk.instanceId}`
        : fallbackRoomId;

    // Best-effort initial Rich Presence update (type 2 = Listening)
    void updateDiscordRichPresence({
      details: '90s-2000s Retro Music Visualizer',
      state: 'Nostalgia • 19 Visualizers',
      roomId,
      participantCount: 1,
    });

    return {
      session: {
        inDiscord: true,
        ready: true,
        isPip: false,
        channelName: 'Voice Channel',
        roomId,
        user: null,
        error: null,
      },
      cleanup: () => {
        void sdk.unsubscribe('ACTIVITY_LAYOUT_MODE_UPDATE', handleLayout).catch(() => {});
      },
    };
  } catch {
    return {
      session: {
        inDiscord: true,
        ready: true,
        isPip: false,
        channelName: 'Voice Channel',
        roomId: fallbackRoomId,
        user: null,
        error: null,
      },
      cleanup: () => {},
    };
  }
}

export async function updateDiscordRichPresence(
  input: DiscordRichPresenceOptions | string = '90s-2000s Retro Music Visualizer',
  legacyState = 'Nostalgia',
): Promise<void> {
  if (!eagerSdk) return;

  const opts: DiscordRichPresenceOptions =
    typeof input === 'string' ? { details: input, state: legacyState } : input;

  const details = opts.details.trim().slice(0, 120) || 'WMP Visualizer';
  const state = opts.state.trim().slice(0, 120) || 'Nostalgia';
  const largeImage =
    (opts.visualizerMode && VISUALIZER_RICH_PRESENCE_ART[opts.visualizerMode]) || DEFAULT_COVER_ART_URL;
  const largeText = (
    opts.visualizerName ? `${opts.visualizerName} — WMP Visualizer` : 'WMP Visualizer'
  ).slice(0, 120);
  const smallText = opts.isLiveCapture
    ? 'Live Audio Reactive'
    : opts.isPlaying
      ? 'Now Playing'
      : 'WMP Visualizer';

  const party =
    opts.roomId && opts.roomId.length >= 2
      ? {
          id: opts.roomId.slice(0, 64),
          size: [Math.max(1, Math.min(25, opts.participantCount ?? 1)), 25],
        }
      : undefined;

  const baseActivity = {
    type: 2, // ActivityTypes.Listening
    details,
    state,
    timestamps: {
      start: sessionStartSec,
    },
    ...(party ? { party } : {}),
    instance: true,
  };

  try {
    await eagerSdk.commands.setActivity({
      activity: {
        ...baseActivity,
        assets: {
          large_image: largeImage,
          large_text: largeText,
          small_image: DEFAULT_COVER_ART_URL,
          small_text: smallText,
        },
      },
    });
  } catch {
    // Fallback without external assets if Discord client rejects URL assets or lacks rpc.activities.write
    try {
      await eagerSdk.commands.setActivity({
        activity: baseActivity,
      });
    } catch {
      // Rich Presence requires rpc.activities.write; ignore gracefully if unavailable
    }
  }
}
