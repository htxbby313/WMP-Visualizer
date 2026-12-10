import { DiscordSDK } from '@discord/embedded-app-sdk';
import type { DiscordConfigInfo } from '../types/player';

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

export function getDiscordClientIdFromHost(): string | null {
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname.toLowerCase();
  if (host.endsWith('.discordsays.com')) {
    const sub = host.slice(0, -'.discordsays.com'.length);
    if (/^\d{15,22}$/.test(sub)) return sub;
  }
  return null;
}

// Kick off the Discord Activity HANDSHAKE immediately at module load time (0ms network delay)
// so Discord dismisses its "Starting Activity..." overlay right away.
let eagerSdk: DiscordSDK | null = null;
let eagerReadyPromise: Promise<void> | null = null;

function ensureEagerDiscordSdk(fallbackClientId?: string): DiscordSDK | null {
  if (eagerSdk) return eagerSdk;
  if (!isRunningInsideDiscord()) return null;

  const clientId = getDiscordClientIdFromHost() || fallbackClientId?.trim() || '';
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

    try {
      await sdk.subscribe('ACTIVITY_LAYOUT_MODE_UPDATE', handleLayout);
    } catch {
      // Optional event subscription
    }

    // Best-effort Rich Presence update (type 2 = Listening) matching the user's Discord Presence settings
    void updateDiscordRichPresence('90s-2000s retro visualizer', 'Nostalgia');

    const roomId = sdk.channelId
      ? `ch-${sdk.channelId}`
      : sdk.instanceId
        ? `inst-${sdk.instanceId}`
        : fallbackRoomId;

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
  details = '90s-2000s retro visualizer',
  state = 'Nostalgia',
): Promise<void> {
  if (!eagerSdk) return;
  try {
    await eagerSdk.commands.setActivity({
      activity: {
        type: 2, // ActivityTypes.Listening
        details: details.slice(0, 120),
        state: state.slice(0, 120),
      },
    });
  } catch {
    // Rich Presence requires rpc.activities.write; ignore gracefully if unavailable
  }
}
