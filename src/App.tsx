import { useCallback, useEffect, useRef, useState } from 'react';
import { Disc3, MessageSquare, MonitorSpeaker, Radio, Search, Send, Terminal, X } from 'lucide-react';
import { DiscordPanel } from './components/DiscordPanel';
import { EqualizerRack } from './components/EqualizerRack';
import { LegalPage } from './components/LegalPage';
import { MediaDeck } from './components/MediaDeck';
import { MusicPickerDrawer } from './components/MusicPickerDrawer';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PlatformHub } from './components/PlatformHub';
import { PlaylistDrawer } from './components/PlaylistDrawer';
import { PWAInstallButton } from './components/PWAInstallButton';
import { VisualizerStage } from './components/VisualizerStage';
import { useRoomSync } from './hooks/useRoomSync';
import { audioEngine } from './lib/audioEngine';
import {
  connectDiscordActivity,
  getInitialRoomIdFromUrl,
  isRunningInsideDiscord,
  openDiscordExternalUrl,
  updateDiscordRichPresence,
  type DiscordActivitySession,
} from './lib/discordActivity';
import {
  BUILTIN_SYNTH_TRACKS,
  EQ_PRESETS,
  getPlatformLabel,
  PLAYER_SKINS,
  VISUALIZER_COLORS,
  VISUALIZER_MODES,
} from './lib/skins';
import {
  activateSpotifyElement,
  connectSpotifyWebPlayer,
  disconnectSpotifyWebPlayer,
  getSpotifyWebPlayerState,
  nextSpotifyWebTrack,
  pauseSpotifyWebPlayer,
  previousSpotifyWebTrack,
  seekSpotifyWebPlayer,
  setSpotifyWebVolume,
  toggleSpotifyWebPause,
} from './lib/spotifySdk';
import type {
  AudioInputKind,
  DiscordConfigInfo,
  PlatformStatusResponse,
  PlayerSkinId,
  SharedRoomState,
  SpotifyNowPlaying,
  SpotifyPlaylistSummary,
  Track,
  VisualizerColorId,
  VisualizerMode,
} from './types/player';

type NavView = 'deck' | 'platforms' | 'discord' | 'catalog' | 'terms' | 'privacy';
type ActiveDrawer = 'none' | 'music' | 'playlist' | 'eq' | 'settings' | 'commands';

function getInitialNavViewFromPath(): NavView {
  if (typeof window === 'undefined') return 'deck';
  const p = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (p === '/terms' || p === '/tos' || p === '/terms-of-service') return 'terms';
  if (p === '/privacy' || p === '/privacy-policy') return 'privacy';
  return 'deck';
}

const STORAGE_PREFS_KEY = 'pulseamp_ui_prefs_v2';

interface SavedUiPrefs {
  skinId?: PlayerSkinId;
  visualizerMode?: VisualizerMode;
  visualizerColorId?: VisualizerColorId;
  customColorHex?: string;
  eqPresetId?: string;
}

function loadPrefs(): SavedUiPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as SavedUiPrefs;
  } catch {
    return {};
  }
}

export default function App() {
  const initialPrefs = useRef<SavedUiPrefs>(loadPrefs()).current;

  const [navView, setNavView] = useState<NavView>(getInitialNavViewFromPath);
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>('none');
  const [skinId, setSkinId] = useState<PlayerSkinId>(
    initialPrefs.skinId && PLAYER_SKINS[initialPrefs.skinId] ? initialPrefs.skinId : 'wmp-chrome',
  );
  const [visualizerMode, setVisualizerMode] = useState<VisualizerMode>(
    initialPrefs.visualizerMode && VISUALIZER_MODES.some((v) => v.id === initialPrefs.visualizerMode)
      ? initialPrefs.visualizerMode
      : 'ambience',
  );
  const [visualizerColorId, setVisualizerColorId] = useState<VisualizerColorId>(
    initialPrefs.visualizerColorId ?? 'cycle',
  );
  const [customColorHex, setCustomColorHex] = useState<string>(initialPrefs.customColorHex || '#38bdf8');
  const [sensitivity, setSensitivity] = useState(1.15);
  const [autoCycle, setAutoCycle] = useState(false);

  // Playlist & Playback State
  const [playlist, setPlaylist] = useState<Track[]>(BUILTIN_SYNTH_TRACKS);
  const [currentTrack, setCurrentTrack] = useState<Track>(BUILTIN_SYNTH_TRACKS[0]);
  const [inputKind, setInputKind] = useState<AudioInputKind>('synth');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(BUILTIN_SYNTH_TRACKS[0].durationSec);
  const [volume, setVolume] = useState(0.78);
  const [muted, setMuted] = useState(false);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(false);

  // 10-Band EQ State
  const [eqEnabled, setEqEnabled] = useState(true);
  const [activeEqPresetId, setActiveEqPresetId] = useState(initialPrefs.eqPresetId || 'flat');
  const [preamp, setPreamp] = useState(0);
  const [eqBands, setEqBands] = useState<number[]>(new Array(10).fill(0));

  // Spotify OAuth Session Token kept strictly in React memory
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [platformStatus, setPlatformStatus] = useState<PlatformStatusResponse | null>(null);
  const [spotifyNowPlaying, setSpotifyNowPlaying] = useState<SpotifyNowPlaying | null>(null);
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<SpotifyPlaylistSummary[]>([]);
  const [loadingSpotifyPlaylists, setLoadingSpotifyPlaylists] = useState(false);
  const [importingPlaylistId, setImportingPlaylistId] = useState<string | null>(null);
  const [spotifyWebPlayerReady, setSpotifyWebPlayerReady] = useState(false);
  const spotifyDeviceIdRef = useRef<string | null>(null);

  // Keep browser URL synced for direct /terms and /privacy routes (e.g. Discord / Spotify review links)
  const navigateTo = useCallback((nextView: NavView) => {
    setNavView(nextView);
    if (typeof window === 'undefined') return;
    const targetPath = nextView === 'terms' ? '/terms' : nextView === 'privacy' ? '/privacy' : '/';
    const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
    if (currentPath !== targetPath && (nextView === 'terms' || nextView === 'privacy' || currentPath === '/terms' || currentPath === '/tos' || currentPath === '/privacy')) {
      try {
        window.history.pushState({}, '', `${targetPath}${window.location.search}`);
      } catch {
        // Ignore history restrictions inside sandboxed iframes
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setNavView(getInitialNavViewFromPath());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Discord Activity & Live Room Sync State
  const [discordConfig, setDiscordConfig] = useState<DiscordConfigInfo | null>(null);
  const [discordSession, setDiscordSession] = useState<DiscordActivitySession>(() => ({
    inDiscord: isRunningInsideDiscord(),
    ready: false,
    isPip: false,
    channelName: null,
    roomId: getInitialRoomIdFromUrl(),
    user: null,
    error: null,
  }));
  const [activeRoomId, setActiveRoomId] = useState<string | null>(() => getInitialRoomIdFromUrl());
  const [discordPreviewMode, setDiscordPreviewMode] = useState(false);

  // V! Voice Channel Command Bar state (Jockie-style V!P, V!Next, V!Pause, V!Style, V!Color)
  const [commandInput, setCommandInput] = useState('');
  const [commandRunning, setCommandRunning] = useState(false);
  const [commandFeedback, setCommandFeedback] = useState<string | null>(null);
  const currentTrackIdRef = useRef<string>(BUILTIN_SYNTH_TRACKS[0].id);
  currentTrackIdRef.current = currentTrack.id;
  const isPlayingRef = useRef<boolean>(false);
  isPlayingRef.current = isPlaying;
  const inputKindRef = useRef<AudioInputKind>(inputKind);
  inputKindRef.current = inputKind;

  // Clean in-app toast notification
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const skin = PLAYER_SKINS[skinId];

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  const pendingRemoteTrackRef = useRef<Track | null>(null);

  // Bootstrap Discord Activity SDK immediately (never blocked on config fetch) & load public Discord setup URLs
  useEffect(() => {
    let cleanupSdk = () => {};
    let cancelled = false;

    const unlockOnGesture = () => {
      void audioEngine.unlockAudio().then((unlocked) => {
        if (unlocked) {
          const pending = pendingRemoteTrackRef.current;
          if (pending && pending.audioUrl) {
            pendingRemoteTrackRef.current = null;
            void audioEngine
              .playAudioUrl(pending.audioUrl)
              .then(() => {
                setInputKind('file-or-stream');
                setIsPlaying(true);
              })
              .catch(() => {});
          }
          window.removeEventListener('pointerdown', unlockOnGesture);
          window.removeEventListener('keydown', unlockOnGesture);
        }
      });
    };

    const inDiscordNow = isRunningInsideDiscord();
    if (inDiscordNow) {
      // Start visuals immediately when launched inside Discord VC
      const first = BUILTIN_SYNTH_TRACKS[0];
      if (first.synthPresetId) {
        audioEngine.playSynth(first.synthPresetId, first.durationSec);
        setIsPlaying(true);
        window.addEventListener('pointerdown', unlockOnGesture, { passive: true });
        window.addEventListener('keydown', unlockOnGesture, { passive: true });
      }
    }

    // Fetch public Discord setup URLs in the background without blocking Activity startup
    const configPromise: Promise<DiscordConfigInfo | null> = fetch('/api/discord/config')
      .then(async (resp) => {
        if (!resp.ok || cancelled) return null;
        const cfg = (await resp.json()) as DiscordConfigInfo;
        if (!cancelled) setDiscordConfig(cfg);
        return cfg;
      })
      .catch(() => null);

    const initDiscord = async () => {
      try {
        const cfg = await configPromise;
        if (cancelled) return;

        const { session, cleanup } = await connectDiscordActivity(cfg, (isPip) => {
          setDiscordSession((prev) => ({ ...prev, isPip }));
        });
        cleanupSdk = cleanup;
        if (cancelled) {
          cleanup();
          return;
        }
        setDiscordSession(session);
        if (session.roomId) {
          setActiveRoomId(session.roomId);
        }
      } catch {
        // Offline or server restarting
      }
    };

    void initDiscord();
    return () => {
      cancelled = true;
      window.removeEventListener('pointerdown', unlockOnGesture);
      window.removeEventListener('keydown', unlockOnGesture);
      cleanupSdk();
    };
  }, []);

  useEffect(() => {
    if (!discordSession.inDiscord || !discordSession.ready) return;
    void updateDiscordRichPresence(
      isPlaying ? `${currentTrack.title} — ${currentTrack.artist}` : 'WMP Visualizer Paused',
      discordSession.channelName ? `In ${discordSession.channelName}` : 'Discord VC',
    );
  }, [discordSession.inDiscord, discordSession.ready, discordSession.channelName, currentTrack.title, currentTrack.artist, isPlaying]);

  const playRemoteTrack = useCallback(
    async (track: Track, shouldPlay: boolean) => {
      setCurrentTrack(track);
      setDurationSec(track.durationSec || 30);
      setCurrentSec(0);
      pendingRemoteTrackRef.current = null;
      if (!shouldPlay) {
        audioEngine.stopAllPlayback();
        setIsPlaying(false);
        return;
      }

      void audioEngine.unlockAudio();

      if (track.platform === 'synth' && track.synthPresetId) {
        audioEngine.playSynth(track.synthPresetId, track.durationSec);
        setInputKind('synth');
        setIsPlaying(true);
        return;
      }

      let streamUrl = track.audioUrl;
      if (!streamUrl && (track.platform === 'spotify' || track.platform === 'youtube' || track.platform === 'soundcloud')) {
        try {
          const cleanArtist = track.artist.split('·')[0].trim();
          const resp = await fetch(`/api/catalog/search?q=${encodeURIComponent(`${track.title} ${cleanArtist}`)}`);
          if (resp.ok) {
            const data = (await resp.json()) as { tracks?: Array<{ previewUrl?: string }> };
            const previewUrl = data.tracks?.find((t) => t.previewUrl)?.previewUrl;
            if (previewUrl) {
              streamUrl = `/api/audio-proxy?url=${encodeURIComponent(previewUrl)}`;
            }
          }
        } catch {
          // Ignore lookup errors
        }
      }

      if (streamUrl) {
        const resolvedTrack: Track = { ...track, audioUrl: streamUrl };
        try {
          await audioEngine.playAudioUrl(streamUrl);
          setInputKind('file-or-stream');
          setIsPlaying(true);
        } catch {
          pendingRemoteTrackRef.current = resolvedTrack;
          setIsPlaying(false);
          notify(`Click Play (or tap anywhere) to hear "${track.title}".`);
        }
      }
    },
    [notify],
  );

  const handleRemoteRoomState = useCallback(
    (state: SharedRoomState, isInit: boolean) => {
      if (VISUALIZER_MODES.some((m) => m.id === state.visualizerMode)) {
        setVisualizerMode(state.visualizerMode);
      }
      if (state.visualizerColorId) {
        setVisualizerColorId(state.visualizerColorId);
      }
      if (state.customColorHex && /^#[0-9a-fA-F]{6}$/.test(state.customColorHex)) {
        setCustomColorHex(state.customColorHex);
      }

      // Sync shared VC queue & active track
      const remoteQueue = Array.isArray(state.queue) ? state.queue : [];
      if (remoteQueue.length > 0) {
        const mappedQueue: Track[] = remoteQueue.map((q) => ({
          id: q.id,
          title: q.title,
          artist: q.requestedBy ? `${q.artist} · req. ${q.requestedBy}` : q.artist,
          album: q.album,
          durationSec: q.durationSec || 30,
          platform: q.platform,
          artworkUrl: q.artworkUrl,
          audioUrl: q.audioUrl,
          externalUrl: q.externalUrl,
          embedUrl: q.embedUrl,
          synthPresetId: q.synthPresetId,
          spotifyUri: q.spotifyUri,
        }));
        setPlaylist([...mappedQueue, ...BUILTIN_SYNTH_TRACKS]);

        const targetTrack =
          mappedQueue.find((t) => t.id === state.trackId) ||
          mappedQueue[state.queueIndex] ||
          mappedQueue[0];

        if (targetTrack && targetTrack.id !== currentTrackIdRef.current) {
          void playRemoteTrack(targetTrack, state.isPlaying);
        } else if (typeof state.isPlaying === 'boolean' && state.isPlaying !== isPlayingRef.current) {
          void audioEngine.togglePlayPause().then((nowPlaying) => setIsPlaying(nowPlaying));
        }
      } else {
        if (state.trackId && state.trackId !== currentTrackIdRef.current) {
          const demo = BUILTIN_SYNTH_TRACKS.find((t) => t.id === state.trackId);
          if (demo) {
            void playRemoteTrack(demo, state.isPlaying);
          }
        } else if (typeof state.isPlaying === 'boolean' && state.isPlaying !== isPlayingRef.current) {
          void audioEngine.togglePlayPause().then((nowPlaying) => setIsPlaying(nowPlaying));
        }
      }

      if (state.lastCommandNotice) {
        setCommandFeedback(state.lastCommandNotice);
        if (!isInit) {
          notify(state.lastCommandNotice);
        }
      } else if (!isInit && state.updatedBy) {
        const presetName = VISUALIZER_MODES.find((m) => m.id === state.visualizerMode)?.name || state.visualizerMode;
        notify(`${state.updatedBy} switched visualizer to ${presetName}.`);
      }
    },
    [notify, playRemoteTrack],
  );

  const {
    connected: roomConnected,
    participants: roomParticipants,
    publishUpdate: publishRoomUpdate,
    sendCommand: sendRoomCommand,
  } = useRoomSync({
    roomId: activeRoomId,
    displayName: discordSession.user?.displayName || 'Listener',
    avatarUrl: discordSession.user?.avatarUrl,
    source: discordSession.inDiscord ? 'discord' : 'web',
    onRemoteState: handleRemoteRoomState,
    onCommandResult: (res) => {
      setCommandRunning(false);
      setCommandFeedback(res.message);
      notify(res.message);
    },
  });

  const handleRunVoiceCommand = useCallback(
    async (rawCmd: string) => {
      const trimmed = rawCmd.trim();
      if (!trimmed) return;
      setCommandRunning(true);
      setCommandInput('');

      // If connected to a live VC / shared room WebSocket, execute authoritatively over WS
      if (activeRoomId && roomConnected && sendRoomCommand(trimmed)) {
        return;
      }

      // Otherwise execute via HTTP endpoint (works for both solo local playback and rooms)
      try {
        const userQueue = playlist
          .filter((t) => t.platform !== 'synth')
          .map((t) => ({
            id: t.id,
            title: t.title,
            artist: t.artist,
            album: t.album,
            durationSec: t.durationSec,
            platform: t.platform,
            artworkUrl: t.artworkUrl,
            audioUrl: t.audioUrl,
            externalUrl: t.externalUrl,
            embedUrl: t.embedUrl,
          }));
        const currentUserIdx = Math.max(
          0,
          userQueue.findIndex((t) => t.id === currentTrack.id),
        );

        const cmdHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        if (sessionToken) cmdHeaders.Authorization = `Bearer ${sessionToken}`;
        const resp = await fetch('/api/room/command', {
          method: 'POST',
          headers: cmdHeaders,
          body: JSON.stringify({
            command: trimmed,
            roomId: activeRoomId || undefined,
            name: discordSession.user?.displayName || 'You',
            queue: userQueue,
            queueIndex: currentUserIdx,
          }),
        });
        const data = (await resp.json()) as {
          ok?: boolean;
          message?: string;
          error?: string;
          state?: SharedRoomState;
        };
        const msg = data.message || data.error || 'Command executed.';
        setCommandFeedback(msg);
        notify(msg);

        if (data.ok && data.state) {
          // If user cleared the queue in solo mode, reset playlist back to built-in demo tracks
          if (/^(?:v!|!|\/)?clear\b/i.test(trimmed)) {
            setPlaylist(BUILTIN_SYNTH_TRACKS);
          } else {
            handleRemoteRoomState(data.state, false);
          }
        }
      } catch {
        const msg = 'Could not reach the server to run that command.';
        setCommandFeedback(msg);
        notify(msg);
      } finally {
        setCommandRunning(false);
      }
    },
    [
      activeRoomId,
      roomConnected,
      sendRoomCommand,
      playlist,
      currentTrack.id,
      sessionToken,
      discordSession.user?.displayName,
      notify,
      handleRemoteRoomState,
    ],
  );

  const handleVisualizerModeChange = useCallback(
    (nextMode: VisualizerMode) => {
      setVisualizerMode(nextMode);
      publishRoomUpdate({ visualizerMode: nextMode });
    },
    [publishRoomUpdate],
  );

  const handleColorIdChange = useCallback(
    (nextColor: VisualizerColorId) => {
      setVisualizerColorId(nextColor);
      publishRoomUpdate({ visualizerColorId: nextColor });
    },
    [publishRoomUpdate],
  );

  const handleCustomColorChange = useCallback(
    (nextHex: string) => {
      setCustomColorHex(nextHex);
      publishRoomUpdate({ visualizerColorId: 'custom', customColorHex: nextHex });
    },
    [publishRoomUpdate],
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_PREFS_KEY,
        JSON.stringify({
          skinId,
          visualizerMode,
          visualizerColorId,
          customColorHex,
          eqPresetId: activeEqPresetId,
        }),
      );
    } catch {
      // Ignore storage restrictions
    }
  }, [skinId, visualizerMode, visualizerColorId, customColorHex, activeEqPresetId]);

  const refreshPlatformStatus = useCallback(
    async (tokenOverride?: string | null) => {
      const token = tokenOverride !== undefined ? tokenOverride : sessionToken;
      try {
        const resp = await fetch('/api/platforms/status', {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (resp.ok) {
          const data = (await resp.json()) as PlatformStatusResponse;
          setPlatformStatus(data);
        }
      } catch {
        // Offline or server restarting
      }
    },
    [sessionToken],
  );

  useEffect(() => {
    void refreshPlatformStatus();
  }, [refreshPlatformStatus]);

  const refreshSpotifyNowPlaying = useCallback(
    async (tokenOverride?: string | null) => {
      const token = tokenOverride !== undefined ? tokenOverride : sessionToken;
      if (!token) return;
      try {
        const resp = await fetch('/api/spotify/now-playing', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (resp.ok) {
          const data = (await resp.json()) as SpotifyNowPlaying;
          setSpotifyNowPlaying(data);
        }
      } catch {
        // Ignore transient network errors
      }
    },
    [sessionToken],
  );

  const refreshSpotifyPlaylists = useCallback(
    async (tokenOverride?: string | null) => {
      const token = tokenOverride !== undefined ? tokenOverride : sessionToken;
      if (!token) return;
      setLoadingSpotifyPlaylists(true);
      try {
        const resp = await fetch('/api/spotify/playlists', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (resp.ok) {
          const data = (await resp.json()) as { playlists?: SpotifyPlaylistSummary[] };
          setSpotifyPlaylists(data.playlists ?? []);
        }
      } catch {
        // Ignore transient network errors
      } finally {
        setLoadingSpotifyPlaylists(false);
      }
    },
    [sessionToken],
  );

  const initSpotifyWebPlayer = useCallback(async (token: string) => {
    const res = await connectSpotifyWebPlayer(
      async () => {
        try {
          const r = await fetch('/api/spotify/sdk-token', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!r.ok) return null;
          const d = (await r.json()) as { accessToken?: string };
          return d.accessToken ?? null;
        } catch {
          return null;
        }
      },
      (state) => {
        if (inputKindRef.current === 'spotify-sync') {
          setIsPlaying(!state.paused);
          audioEngine.setSpotifySyncPlaying(!state.paused);
          audioEngine.syncSpotifyPosition(state.positionMs);
          setCurrentSec(state.positionMs / 1000);
          if (state.durationMs > 0) {
            setDurationSec(state.durationMs / 1000);
          }
          if (state.track) {
            const sdkTrack = state.track;
            setCurrentTrack((prev) => {
              if (prev.spotifyUri === sdkTrack.uri && prev.title === sdkTrack.name) {
                return prev;
              }
              return {
                id: `sp-${sdkTrack.id}`,
                title: sdkTrack.name,
                artist: sdkTrack.artist,
                album: sdkTrack.album,
                durationSec: Math.max(1, Math.round(sdkTrack.durationMs / 1000)),
                platform: 'spotify',
                artworkUrl: sdkTrack.artworkUrl || prev.artworkUrl,
                spotifyUri: sdkTrack.uri,
                bpm: prev.bpm ?? 120,
              };
            });
          }
        }
      },
    );
    if (res.ok && res.deviceId) {
      spotifyDeviceIdRef.current = res.deviceId;
      setSpotifyWebPlayerReady(true);
    } else if (res.error) {
      spotifyDeviceIdRef.current = null;
      setSpotifyWebPlayerReady(false);
      if (!isRunningInsideDiscord()) {
        notify(res.error);
      }
    }
  }, [notify]);

  const claimedExchangeIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const handleOAuthPayload = async (data: {
      type?: string;
      exchangeId?: string | null;
      error?: string | null;
    }) => {
      if (data?.type === 'OAUTH_AUTH_ERROR') {
        notify(`Could not connect Spotify: ${data.error || 'Authorization declined.'}`);
        return;
      }
      if (data?.type === 'OAUTH_AUTH_SUCCESS' && data.exchangeId) {
        if (claimedExchangeIdsRef.current.has(data.exchangeId)) return;
        claimedExchangeIdsRef.current.add(data.exchangeId);
        try {
          const resp = await fetch('/api/auth/session/claim', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ exchangeId: data.exchangeId }),
          });
          if (!resp.ok) {
            notify('Authorization session expired. Please try connecting again.');
            return;
          }
          const claimed = (await resp.json()) as {
            sessionToken: string;
            profile?: { displayName?: string } | null;
          };
          setSessionToken(claimed.sessionToken);
          await refreshPlatformStatus(claimed.sessionToken);
          await refreshSpotifyNowPlaying(claimed.sessionToken);
          void refreshSpotifyPlaylists(claimed.sessionToken);
          void initSpotifyWebPlayer(claimed.sessionToken);
          notify(
            `Connected to Spotify${claimed.profile?.displayName ? ` as ${claimed.profile.displayName}` : ''}.`,
          );
        } catch {
          notify('Failed to finalize Spotify connection.');
        }
      }
    };

    const onMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.endsWith('.ai.studio') &&
        !origin.includes('localhost') &&
        !origin.includes('127.0.0.1')
      ) {
        return;
      }
      void handleOAuthPayload(event.data as Parameters<typeof handleOAuthPayload>[0]);
    };

    window.addEventListener('message', onMessage);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('wmp_oauth_channel');
        channel.onmessage = (event: MessageEvent) => {
          void handleOAuthPayload(event.data as Parameters<typeof handleOAuthPayload>[0]);
        };
      }
    } catch {
      // BroadcastChannel unavailable in restricted contexts
    }

    return () => {
      window.removeEventListener('message', onMessage);
      channel?.close();
    };
  }, [notify, refreshPlatformStatus, refreshSpotifyNowPlaying, refreshSpotifyPlaylists, initSpotifyWebPlayer]);

  const playRequestIdRef = useRef(0);

  const playTrack = useCallback(
    async (track: Track) => {
      const requestId = ++playRequestIdRef.current;
      setCurrentTrack(track);
      setDurationSec(track.durationSec || 30);
      setCurrentSec(0);

      void audioEngine.unlockAudio();

      if (track.platform === 'synth' && track.synthPresetId) {
        void pauseSpotifyWebPlayer();
        audioEngine.playSynth(track.synthPresetId, track.durationSec);
        setInputKind('synth');
        setIsPlaying(true);
        publishRoomUpdate({
          isPlaying: true,
          trackTitle: track.title,
          trackArtist: track.artist,
          trackId: track.id,
          activeTrack: track,
        });
        return;
      }

      if (track.spotifyUri && sessionToken && spotifyDeviceIdRef.current) {
        try {
          await activateSpotifyElement();
          const resp = await fetch('/api/spotify/play-uri', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${sessionToken}`,
            },
            body: JSON.stringify({
              uri: track.spotifyUri,
              deviceId: spotifyDeviceIdRef.current,
            }),
          });
          if (requestId !== playRequestIdRef.current) return;
          if (resp.ok) {
            audioEngine.stopAllPlayback();
            audioEngine.setSpotifySyncPulse(true, track.bpm ?? 120, 0.76, 0.7);
            setInputKind('spotify-sync');
            setIsPlaying(true);
            publishRoomUpdate({
              isPlaying: true,
              trackTitle: track.title,
              trackArtist: track.artist,
              trackId: track.id,
              activeTrack: track,
            });
            return;
          } else {
            const errData = (await resp.json().catch(() => ({}))) as { error?: string };
            if (errData.error && !track.audioUrl) {
              notify(errData.error);
            }
          }
        } catch {
          // Fall back to preview stream if available
        }
      }

      if (requestId !== playRequestIdRef.current) return;

      if (track.audioUrl) {
        try {
          void pauseSpotifyWebPlayer();
          await audioEngine.playAudioUrl(track.audioUrl);
          if (requestId !== playRequestIdRef.current) return;
          setInputKind('file-or-stream');
          setIsPlaying(true);
          if (track.platform !== 'local' && !track.audioUrl.startsWith('blob:')) {
            publishRoomUpdate({
              isPlaying: true,
              trackTitle: track.title,
              trackArtist: track.artist,
              trackId: track.id,
              activeTrack: track,
            });
          }
        } catch {
          if (requestId !== playRequestIdRef.current) return;
          setIsPlaying(false);
          notify('Playback was blocked or the stream could not be decoded. Click Play to retry.');
        }
        return;
      }

      if (track.platform === 'spotify' || track.platform === 'youtube' || track.platform === 'soundcloud') {
        try {
          void pauseSpotifyWebPlayer();
          const cleanArtist = track.artist.split('·')[0].trim();
          const resp = await fetch(`/api/catalog/search?q=${encodeURIComponent(`${track.title} ${cleanArtist}`)}`);
          if (requestId !== playRequestIdRef.current) return;
          if (resp.ok) {
            const data = (await resp.json()) as { tracks?: Array<{ previewUrl?: string }> };
            const previewUrl = data.tracks?.find((t) => t.previewUrl)?.previewUrl;
            if (previewUrl) {
              const streamUrl = `/api/audio-proxy?url=${encodeURIComponent(previewUrl)}`;
              const resolvedTrack: Track = { ...track, audioUrl: streamUrl };
              setPlaylist((prev) => prev.map((t) => (t.id === track.id ? resolvedTrack : t)));
              setCurrentTrack((prev) => (prev.id === track.id ? resolvedTrack : prev));
              setDurationSec(30);
              await audioEngine.playAudioUrl(streamUrl);
              if (requestId !== playRequestIdRef.current) return;
              setInputKind('file-or-stream');
              setIsPlaying(true);
              publishRoomUpdate({
                isPlaying: true,
                trackTitle: track.title,
                trackArtist: track.artist,
                trackId: track.id,
                activeTrack: resolvedTrack,
              });
              return;
            }
          }
        } catch {
          // Fall through to helpful notice
        }
      }

      if (requestId !== playRequestIdRef.current) return;
      setIsPlaying(false);
      notify('Connect Spotify Premium (or click Listen to Browser Tab) to play this track.');
    },
    [notify, publishRoomUpdate, sessionToken],
  );

  const handleImportTrackList = useCallback(
    (tracks: Track[], playlistName?: string) => {
      if (tracks.length === 0) return;
      setPlaylist((prev) => {
        const existingIds = new Set(tracks.map((t) => t.id));
        const remaining = prev.filter((t) => !existingIds.has(t.id));
        return [...tracks, ...remaining];
      });
      void playTrack(tracks[0]);
      setNavView('deck');
      notify(
        `Loaded ${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}${
          playlistName ? ` from "${playlistName}"` : ''
        } — now playing "${tracks[0].title}".`,
      );
    },
    [playTrack, notify],
  );

  const handleImportSpotifyPlaylist = useCallback(
    async (pl: SpotifyPlaylistSummary) => {
      if (!sessionToken) return;
      setImportingPlaylistId(pl.id);
      try {
        const resp = await fetch(`/api/spotify/playlists/${encodeURIComponent(pl.id)}/tracks`, {
          headers: { Authorization: `Bearer ${sessionToken}` },
        });
        const data = (await resp.json()) as { name?: string; tracks?: Track[]; error?: string };
        if (!resp.ok || !data.tracks || data.tracks.length === 0) {
          notify(data.error || 'Could not load tracks from that Spotify playlist.');
          return;
        }
        handleImportTrackList(data.tracks, data.name || pl.name);
      } catch {
        notify('Could not reach Spotify to load that playlist.');
      } finally {
        setImportingPlaylistId(null);
      }
    },
    [sessionToken, handleImportTrackList, notify],
  );

  const handleNextRef = useRef<() => void>(() => {});

  const handleNext = useCallback(() => {
    if (inputKind === 'spotify-sync' && spotifyDeviceIdRef.current && playlist.every((t) => t.platform === 'synth')) {
      void nextSpotifyWebTrack();
      return;
    }
    if (playlist.length === 0) {
      if (activeRoomId && roomConnected) {
        sendRoomCommand('V!Next');
      }
      return;
    }
    if (repeat) {
      void playTrack(currentTrack);
      return;
    }
    const idx = playlist.findIndex((t) => t.id === currentTrack.id);
    let nextIdx = (idx + 1) % playlist.length;
    if (shuffle && playlist.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * playlist.length);
      } while (nextIdx === idx);
    }
    void playTrack(playlist[nextIdx]);
  }, [inputKind, activeRoomId, roomConnected, sendRoomCommand, playlist, repeat, shuffle, currentTrack, playTrack]);

  handleNextRef.current = handleNext;

  const handlePrev = useCallback(() => {
    if (inputKind === 'spotify-sync' && spotifyDeviceIdRef.current && playlist.every((t) => t.platform === 'synth')) {
      void previousSpotifyWebTrack();
      return;
    }
    if (playlist.length === 0) {
      if (activeRoomId && roomConnected) {
        sendRoomCommand('V!Prev');
      }
      return;
    }
    const idx = playlist.findIndex((t) => t.id === currentTrack.id);
    const prevIdx = idx <= 0 ? playlist.length - 1 : idx - 1;
    void playTrack(playlist[prevIdx]);
  }, [inputKind, activeRoomId, roomConnected, sendRoomCommand, playlist, currentTrack, playTrack]);

  useEffect(() => {
    audioEngine.setCallbacks({
      onEnded: () => handleNextRef.current(),
      onLiveCaptureEnded: () => {
        setIsPlaying(false);
        setInputKind('synth');
        notify('Live audio capture stopped.');
      },
    });
  }, [notify]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      if (inputKind === 'spotify-sync') {
        if (spotifyDeviceIdRef.current) {
          void getSpotifyWebPlayerState().then((sdkState) => {
            if (!sdkState) return;
            audioEngine.syncSpotifyPosition(sdkState.positionMs);
            setCurrentSec(sdkState.positionMs / 1000);
            if (sdkState.durationMs > 0) {
              setDurationSec(sdkState.durationMs / 1000);
            }
            const sdkPlaying = !sdkState.paused;
            if (sdkPlaying !== isPlayingRef.current) {
              setIsPlaying(sdkPlaying);
              audioEngine.setSpotifySyncPlaying(sdkPlaying);
            }
          });
        } else {
          setCurrentSec((prev) => Math.min(durationSec || prev + 0.25, prev + 0.25));
        }
        return;
      }
      if (inputKind === 'tab-capture' || inputKind === 'mic-capture') {
        setCurrentSec((prev) => prev + 0.25);
        return;
      }
      const timing = audioEngine.getTiming();
      setCurrentSec(timing.currentSec);
      if (timing.durationSec > 0) {
        setDurationSec(timing.durationSec);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [isPlaying, inputKind, durationSec]);

  useEffect(() => {
    if (!sessionToken) return;
    if (navView !== 'platforms' && !(inputKind === 'spotify-sync' && !spotifyDeviceIdRef.current)) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshSpotifyNowPlaying();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [sessionToken, navView, inputKind, refreshSpotifyNowPlaying]);

  const handleStartTabCapture = async () => {
    const res = await audioEngine.startTabAudioCapture();
    if (!res.ok) {
      notify(res.error || 'Tab audio capture did not start.');
      return;
    }
    setInputKind('tab-capture');
    setIsPlaying(true);
    setCurrentTrack({
      id: 'live-tab-capture',
      title: res.label || 'Browser Tab Live Audio',
      artist: 'Live Platform Audio',
      durationSec: 0,
      platform: 'live-capture',
    });
    setNavView('deck');
    notify('Capturing live tab audio from your music platform.');
  };

  const handleStartMicCapture = async (opts?: { deviceId?: string; protectVoiceMic?: boolean }) => {
    const res = await audioEngine.startMicCapture(opts);
    if (!res.ok) {
      notify(res.error || 'Audio input capture did not start.');
      return;
    }
    setInputKind('mic-capture');
    setIsPlaying(true);
    setCurrentTrack({
      id: 'live-mic-capture',
      title: res.label || 'Line-In / Audio Input',
      artist: 'Live External Audio (Echo-Free)',
      durationSec: 0,
      platform: 'live-capture',
    });
    setNavView('deck');
    notify('Live audio input active (visual-only, zero speaker/mic echo).');
  };

  const handleStopCapture = () => {
    audioEngine.stopLiveCapture();
    setIsPlaying(false);
    setInputKind('synth');
    setCurrentTrack(playlist[0] ?? BUILTIN_SYNTH_TRACKS[0]);
    notify('Live audio capture stopped.');
  };

  const spotifyPollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (spotifyPollTimerRef.current) {
        window.clearInterval(spotifyPollTimerRef.current);
      }
    };
  }, []);

  const startSpotifyStatePolling = useCallback(
    (oauthState: string) => {
      if (spotifyPollTimerRef.current) {
        window.clearInterval(spotifyPollTimerRef.current);
        spotifyPollTimerRef.current = null;
      }
      let attempts = 0;
      spotifyPollTimerRef.current = window.setInterval(() => {
        attempts += 1;
        if (attempts > 80) {
          if (spotifyPollTimerRef.current) {
            window.clearInterval(spotifyPollTimerRef.current);
            spotifyPollTimerRef.current = null;
          }
          return;
        }
        void fetch(`/api/auth/spotify/poll?state=${encodeURIComponent(oauthState)}`)
          .then(async (resp) => {
            if (!resp.ok) return;
            const res = (await resp.json()) as {
              status?: 'pending' | 'complete' | 'error' | 'expired';
              sessionToken?: string;
              profile?: { displayName?: string } | null;
              error?: string;
            };
            if (res.status === 'complete' && res.sessionToken) {
              if (spotifyPollTimerRef.current) {
                window.clearInterval(spotifyPollTimerRef.current);
                spotifyPollTimerRef.current = null;
              }
              setSessionToken(res.sessionToken);
              await refreshPlatformStatus(res.sessionToken);
              await refreshSpotifyNowPlaying(res.sessionToken);
              void refreshSpotifyPlaylists(res.sessionToken);
              void initSpotifyWebPlayer(res.sessionToken);
              notify(
                `Connected to Spotify${res.profile?.displayName ? ` as ${res.profile.displayName}` : ''}.`,
              );
            } else if (res.status === 'error' || res.status === 'expired') {
              if (spotifyPollTimerRef.current) {
                window.clearInterval(spotifyPollTimerRef.current);
                spotifyPollTimerRef.current = null;
              }
              if (res.error) notify(`Could not connect Spotify: ${res.error}`);
            }
          })
          .catch(() => {});
      }, 1500);
    },
    [initSpotifyWebPlayer, notify, refreshPlatformStatus, refreshSpotifyNowPlaying, refreshSpotifyPlaylists],
  );

  const handleConnectSpotify = async () => {
    const insideDiscord = discordSession.inDiscord || isRunningInsideDiscord();
    const popup = insideDiscord ? null : window.open('about:blank', 'pulseamp_spotify_oauth', 'width=560,height=720');
    try {
      const resp = await fetch('/api/auth/spotify/url', {
        headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined,
      });
      const data = (await resp.json()) as {
        configured?: boolean;
        url?: string;
        state?: string;
        requiredEnvVars?: string[];
      };

      if (!data.configured || !data.url) {
        popup?.close();
        notify(
          `Spotify OAuth requires ${data.requiredEnvVars?.join(' and ') || 'SPOTIFY_CLIENT_ID'} in your server environment.`,
        );
        return;
      }

      if (data.state) {
        startSpotifyStatePolling(data.state);
      }

      if (insideDiscord) {
        const opened = await openDiscordExternalUrl(data.url);
        if (!opened) {
          window.open(data.url, '_blank', 'noopener,noreferrer');
        }
        notify('Finish signing in to Spotify in your browser — this Activity will connect automatically.');
        return;
      }

      if (popup && !popup.closed) {
        popup.location.href = data.url;
      } else {
        notify('Browser blocked the sign-in popup. Allow popups for this site and try again.');
      }
    } catch {
      popup?.close();
      notify('Could not initialize Spotify authorization flow.');
    }
  };

  const handleDisconnectSpotify = async () => {
    if (sessionToken) {
      await fetch('/api/auth/spotify/disconnect', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` },
      }).catch(() => {});
    }
    setSpotifyNowPlaying(null);
    setSpotifyPlaylists([]);
    setSpotifyWebPlayerReady(false);
    spotifyDeviceIdRef.current = null;
    disconnectSpotifyWebPlayer();
    await refreshPlatformStatus();
    notify('Disconnected Spotify.');
  };

  const handleSpotifyControl = async (action: 'play' | 'pause' | 'next' | 'previous') => {
    if (!sessionToken) return;
    try {
      const resp = await fetch('/api/spotify/control', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ action }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok) {
        notify(data.error || 'Spotify playback command failed.');
      } else {
        window.setTimeout(() => void refreshSpotifyNowPlaying(), 600);
      }
    } catch {
      notify('Could not reach Spotify playback controls.');
    }
  };

  const handleSyncSpotifyVisualizer = () => {
    const np = spotifyNowPlaying;
    if (!np?.active || !np.track) {
      notify('No active Spotify track detected. Start playing on Spotify and click Refresh.');
      return;
    }
    const bpm = np.audioFeatures?.tempo ?? 120;
    const energy = np.audioFeatures?.energy ?? 0.72;
    const danceability = np.audioFeatures?.danceability ?? 0.68;
    audioEngine.setSpotifySyncPulse(true, bpm, energy, danceability);
    setInputKind('spotify-sync');
    setIsPlaying(true);
    const syncedDurationSec = Math.round(np.track.durationMs / 1000);
    const syncedProgressSec = Math.round((np.progressMs ?? 0) / 1000);
    setDurationSec(syncedDurationSec);
    setCurrentSec(syncedProgressSec);
    setCurrentTrack({
      id: `sp-${np.track.id}`,
      title: np.track.title,
      artist: np.track.artist,
      album: np.track.album,
      durationSec: syncedDurationSec,
      platform: 'spotify',
      artworkUrl: np.track.artworkUrl,
      externalUrl: np.track.externalUrl,
      bpm: Math.round(bpm),
    });
    setNavView('deck');
    notify(`Synced visualizer tempo to Spotify (${Math.round(bpm)} BPM).`);
  };

  const handleTogglePlay = async () => {
    void audioEngine.unlockAudio();
    if (pendingRemoteTrackRef.current) {
      const pending = pendingRemoteTrackRef.current;
      pendingRemoteTrackRef.current = null;
      await playTrack(pending);
      return;
    }
    if (inputKind === 'tab-capture' || inputKind === 'mic-capture') {
      handleStopCapture();
      return;
    }
    if (inputKind === 'spotify-sync' && spotifyDeviceIdRef.current) {
      await activateSpotifyElement();
      await toggleSpotifyWebPause();
      const next = !isPlaying;
      setIsPlaying(next);
      audioEngine.setSpotifySyncPlaying(next);
      publishRoomUpdate({ isPlaying: next });
      return;
    }
    if (!isPlaying && currentSec === 0 && currentTrack.platform === 'synth' && currentTrack.synthPresetId) {
      audioEngine.playSynth(currentTrack.synthPresetId, currentTrack.durationSec);
      setInputKind('synth');
      setIsPlaying(true);
      publishRoomUpdate({ isPlaying: true });
      return;
    }
    if (!isPlaying && (currentTrack.platform === 'spotify' || (currentTrack.audioUrl && inputKind !== 'file-or-stream'))) {
      await playTrack(currentTrack);
      return;
    }
    const nowPlaying = await audioEngine.togglePlayPause();
    setIsPlaying(nowPlaying);
    publishRoomUpdate({ isPlaying: nowPlaying });
  };

  const handleStop = () => {
    pendingRemoteTrackRef.current = null;
    void pauseSpotifyWebPlayer();
    audioEngine.stopAllPlayback();
    setIsPlaying(false);
    setCurrentSec(0);
    publishRoomUpdate({ isPlaying: false });
    if (inputKind === 'tab-capture' || inputKind === 'mic-capture' || inputKind === 'spotify-sync') {
      setInputKind('synth');
      setCurrentTrack(playlist[0] ?? BUILTIN_SYNTH_TRACKS[0]);
    }
  };

  const handleSelectEqPreset = (presetId: string) => {
    const preset = EQ_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setActiveEqPresetId(preset.id);
    setPreamp(preset.preamp);
    setEqBands([...preset.bands]);
    if (eqEnabled) {
      audioEngine.applyEqPreset(preset.preamp, preset.bands);
    }
  };

  const handleToggleEqEnabled = () => {
    const next = !eqEnabled;
    setEqEnabled(next);
    if (next) {
      audioEngine.applyEqPreset(preamp, eqBands);
    } else {
      audioEngine.applyEqPreset(0, new Array(10).fill(0));
    }
  };

  const handlePreampChange = (db: number) => {
    setPreamp(db);
    setActiveEqPresetId('custom');
    if (eqEnabled) audioEngine.setPreamp(db);
  };

  const handleEqBandChange = (index: number, db: number) => {
    setEqBands((prev) => {
      const next = [...prev];
      next[index] = db;
      return next;
    });
    setActiveEqPresetId('custom');
    if (eqEnabled) audioEngine.setEqBand(index, db);
  };

  const handleUploadFiles = (files: FileList) => {
    const added: Track[] = [];
    Array.from(files).forEach((file, idx) => {
      const url = URL.createObjectURL(file);
      const cleanName = file.name.replace(/\.[^/.]+$/, '');
      const parts = cleanName.split(' - ');
      const artist = parts.length > 1 ? parts[0].trim() : 'Local Audio File';
      const title = parts.length > 1 ? parts.slice(1).join(' - ').trim() : cleanName;
      added.push({
        id: `local-${Date.now()}-${idx}`,
        title,
        artist,
        durationSec: 180,
        platform: 'local',
        audioUrl: url,
      });
    });

    if (added.length > 0) {
      setPlaylist((prev) => [...added, ...prev]);
      void playTrack(added[0]);
      setNavView('deck');
      notify(`Loaded ${added.length} local audio ${added.length === 1 ? 'track' : 'tracks'}.`);
    }
  };

  const handleAddTrackToQueue = (track: Track) => {
    setPlaylist((prev) => (prev.some((t) => t.id === track.id) ? prev : [track, ...prev]));
  };

  const handleRemoveTrack = (id: string) => {
    setPlaylist((prev) => prev.filter((t) => t.id !== id));
  };

  const handleToggleDrawer = (drawer: 'music' | 'playlist' | 'eq' | 'settings' | 'commands') => {
    setActiveDrawer((prev) => (prev === drawer ? 'none' : drawer));
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        void handleTogglePlay();
      } else if (e.key === 'v' || e.key === 'V') {
        const idx = VISUALIZER_MODES.findIndex((m) => m.id === visualizerMode);
        handleVisualizerModeChange(VISUALIZER_MODES[(idx + 1) % VISUALIZER_MODES.length].id);
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((prev) => {
          audioEngine.setVolume(!prev ? 0 : volume);
          return !prev;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Native Desktop Media Keys & Mobile Lock-Screen Controls
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album || getPlatformLabel(currentTrack.platform),
        artwork: currentTrack.artworkUrl
          ? [{ src: currentTrack.artworkUrl, sizes: '300x300', type: 'image/jpeg' }]
          : [
              { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
              { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
            ],
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => void handleTogglePlay());
      navigator.mediaSession.setActionHandler('pause', () => void handleTogglePlay());
      navigator.mediaSession.setActionHandler('stop', () => handleStop());
      navigator.mediaSession.setActionHandler('previoustrack', () => handlePrev());
      navigator.mediaSession.setActionHandler('nexttrack', () => handleNext());
    } catch {
      // Ignore unsupported mediaSession handlers
    }
  }, [currentTrack, isPlaying, handlePrev, handleNext]);

  const isCapturing = inputKind === 'tab-capture' || inputKind === 'mic-capture';

  const transportBar = (
    <MediaDeck
      skin={skin}
      currentTrack={currentTrack}
      inputKind={inputKind}
      isPlaying={isPlaying}
      currentSec={currentSec}
      durationSec={durationSec}
      volume={volume}
      muted={muted}
      shuffle={shuffle}
      repeat={repeat}
      activeDrawer={activeDrawer}
      onTogglePlay={() => void handleTogglePlay()}
      onStop={handleStop}
      onPrev={handlePrev}
      onNext={handleNext}
      onSeek={(sec) => {
        if (inputKind === 'spotify-sync' && spotifyDeviceIdRef.current) {
          void seekSpotifyWebPlayer(sec);
        } else {
          audioEngine.seek(sec);
        }
        setCurrentSec(sec);
      }}
      onVolumeChange={(v) => {
        setVolume(v);
        setMuted(false);
        audioEngine.setVolume(v);
        void setSpotifyWebVolume(v);
      }}
      onToggleMute={() => {
        setMuted((prev) => {
          const nextVol = !prev ? 0 : volume;
          audioEngine.setVolume(nextVol);
          void setSpotifyWebVolume(nextVol);
          return !prev;
        });
      }}
      onToggleShuffle={() => setShuffle((prev) => !prev)}
      onToggleRepeat={() => setRepeat((prev) => !prev)}
      onToggleDrawer={handleToggleDrawer}
    />
  );

  const isDiscordStage = discordSession.inDiscord || discordPreviewMode;
  const stageRoomLabel = discordSession.inDiscord
    ? `${discordSession.channelName || 'Discord Voice'} (${roomConnected ? 'Synced' : 'Connecting...'})`
    : activeRoomId
      ? `Room: ${activeRoomId} (${roomConnected ? 'Synced' : 'Connecting...'})`
      : discordPreviewMode
        ? 'Discord VC Preview'
        : null;

  const commandsDrawerPanel = (
    <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-md p-3.5 sm:p-4 space-y-3`}>
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-2">
          <Terminal className={`w-4 h-4 ${skin.accentTextClass}`} />
          <h2 className="font-display text-sm font-bold text-white">VC Music Commands</h2>
          <span className="hidden sm:inline text-xs text-slate-400">
            (V!P, V!Next, V!Pause, V!Queue, V!Style, V!Color)
          </span>
        </div>
        <button
          type="button"
          onClick={() => setActiveDrawer('none')}
          aria-label="Close commands bar"
          className="text-slate-400 hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleRunVoiceCommand(commandInput);
        }}
        className="flex items-center gap-2"
      >
        <div className="flex-1 flex items-center gap-2 px-3 py-2 rounded-md wmp-lcd-bevel">
          <span className="font-mono text-xs font-bold text-sky-400 select-none">V!</span>
          <input
            type="text"
            value={commandInput}
            onChange={(e) => setCommandInput(e.target.value)}
            placeholder="V!P Daft Punk One More Time   or   V!Next   or   V!Style earth"
            className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none font-mono"
          />
        </div>
        <button
          type="submit"
          disabled={commandRunning || !commandInput.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md wmp-btn-active cursor-pointer disabled:opacity-50 shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{commandRunning ? 'Running...' : 'Run'}</span>
        </button>
      </form>

      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { label: 'V!Next', cmd: 'V!Next' },
          { label: 'V!Prev', cmd: 'V!Prev' },
          { label: isPlaying ? 'V!Pause' : 'V!Resume', cmd: isPlaying ? 'V!Pause' : 'V!Resume' },
          { label: 'V!Queue', cmd: 'V!Queue' },
          { label: 'V!Style Earth', cmd: 'V!Style earth' },
          { label: 'V!Style Firestorm', cmd: 'V!Style firestorm' },
          { label: 'V!Color Purple', cmd: 'V!Color purple' },
          { label: 'V!Clear', cmd: 'V!Clear' },
        ].map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={commandRunning}
            onClick={() => void handleRunVoiceCommand(chip.cmd)}
            className="px-2.5 py-1 text-[11px] font-mono rounded-sm wmp-btn text-slate-200 cursor-pointer disabled:opacity-50"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {commandFeedback && (
        <p className="text-xs text-sky-300 font-mono bg-black/45 border border-white/10 rounded-sm px-3 py-1.5 truncate">
          {commandFeedback}
        </p>
      )}
    </section>
  );

  const settingsDrawerPanel = (
    <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-md p-4 sm:p-5 space-y-4`}>
      <div className="flex items-center justify-between border-b border-white/10 pb-3">
        <h2 className="font-display text-sm font-bold text-white">Visualizations &amp; Colors</h2>
        <button
          type="button"
          onClick={() => setActiveDrawer('none')}
          aria-label="Close visualization options"
          className="text-slate-400 hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Visualization Collection Picker */}
        <div className="lg:col-span-7">
          <p className="text-xs font-medium text-slate-400 mb-2">Visualization Preset</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {VISUALIZER_MODES.map((preset) => {
              const active = preset.id === visualizerMode;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleVisualizerModeChange(preset.id)}
                  className={`px-3 py-2 text-left rounded-sm transition-colors cursor-pointer ${
                    active
                      ? `${skin.accentBgClass} font-semibold`
                      : `${skin.buttonBg} ${skin.buttonText} bevel-btn opacity-85 hover:opacity-100`
                  }`}
                >
                  <span className="block text-xs font-medium truncate">{preset.name}</span>
                  <span className="block text-[11px] opacity-70 truncate">{preset.collection}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Color, Theme & Reactivity */}
        <div className="lg:col-span-5 space-y-4">
          <div>
            <p className="text-xs font-medium text-slate-400 mb-2">Visualizer Color</p>
            <div className="flex flex-wrap items-center gap-2">
              {VISUALIZER_COLORS.map((c) => {
                const active = visualizerColorId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleColorIdChange(c.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-sm cursor-pointer ${
                      active
                        ? `${skin.accentBgClass} font-semibold`
                        : `${skin.buttonBg} ${skin.buttonText} bevel-btn`
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full shrink-0 border border-white/30"
                      style={{ background: c.swatch }}
                    />
                    <span>{c.name}</span>
                  </button>
                );
              })}

              <label
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-sm cursor-pointer ${
                  visualizerColorId === 'custom'
                    ? `${skin.accentBgClass} font-semibold`
                    : `${skin.buttonBg} ${skin.buttonText} bevel-btn`
                }`}
              >
                <span
                  className="w-3 h-3 rounded-full shrink-0 border border-white/40"
                  style={{ backgroundColor: customColorHex }}
                />
                <span>Custom</span>
                <input
                  type="color"
                  value={customColorHex}
                  onChange={(e) => {
                    handleCustomColorChange(e.target.value);
                  }}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          <div>
            <p className="text-xs font-medium text-slate-400 mb-2">Window Theme</p>
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(PLAYER_SKINS) as PlayerSkinId[]).map((id) => {
                const s = PLAYER_SKINS[id];
                const active = id === skinId;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSkinId(id)}
                    className={`px-3 py-2 text-xs rounded-sm text-left truncate cursor-pointer ${
                      active
                        ? `${skin.accentBgClass} font-semibold`
                        : `${skin.buttonBg} ${skin.buttonText} bevel-btn`
                    }`}
                  >
                    {s.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <label className="flex items-center gap-3 text-xs text-slate-300 flex-1">
              <span className="whitespace-nowrap">Reactivity</span>
              <input
                type="range"
                min="0.5"
                max="2.0"
                step="0.05"
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="retro-slider flex-1"
              />
            </label>

            <button
              type="button"
              onClick={() => setAutoCycle((prev) => !prev)}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${
                autoCycle ? skin.accentBgClass : `${skin.buttonBg} ${skin.buttonText} bevel-btn`
              }`}
            >
              {autoCycle ? 'Auto-Cycle On' : 'Auto-Cycle Off'}
            </button>
          </div>
        </div>
      </div>
    </section>
  );

  // Full-bleed Discord VC Activity Screen Mode — visible to the entire VC WITH the sculpted beveled ribbon & V! command tray
  if (isDiscordStage) {
    return (
      <div className="h-screen w-screen bg-black overflow-hidden">
        <VisualizerStage
          mode={visualizerMode}
          onModeChange={handleVisualizerModeChange}
          colorId={visualizerColorId}
          customColorHex={customColorHex}
          onColorChange={handleColorIdChange}
          onCustomColorChange={handleCustomColorChange}
          skin={skin}
          trackTitle={currentTrack.title}
          trackArtist={currentTrack.artist}
          platformLabel={getPlatformLabel(currentTrack.platform)}
          isPlaying={isPlaying}
          sensitivity={sensitivity}
          autoCycle={autoCycle}
          discordScreenMode
          isPip={discordSession.isPip}
          roomLabel={stageRoomLabel}
          participantCount={roomParticipants.length}
          onExitDiscordPreview={discordPreviewMode && !discordSession.inDiscord ? () => setDiscordPreviewMode(false) : undefined}
          onQuickStartDemo={() => void playTrack(currentTrack)}
        >
          {/* Floating VC Drawer Tray directly above the beveled ribbon (Music, V!, Queue, EQ, or Paint Tray) */}
          {activeDrawer !== 'none' && (
            <div className="max-h-[48vh] overflow-y-auto bg-black/90 backdrop-blur-xl border-t border-white/15 p-3">
              {activeDrawer === 'music' && (
                <MusicPickerDrawer
                  skin={skin}
                  inDiscord={discordSession.inDiscord}
                  sessionToken={sessionToken}
                  platformStatus={platformStatus}
                  spotifyNowPlaying={spotifyNowPlaying}
                  spotifyPlaylists={spotifyPlaylists}
                  loadingSpotifyPlaylists={loadingSpotifyPlaylists}
                  importingPlaylistId={importingPlaylistId}
                  onConnectSpotify={() => void handleConnectSpotify()}
                  onDisconnectSpotify={() => void handleDisconnectSpotify()}
                  onRefreshSpotify={() => void refreshSpotifyNowPlaying()}
                  onRefreshSpotifyPlaylists={() => void refreshSpotifyPlaylists()}
                  onImportSpotifyPlaylist={(pl) => {
                    void handleImportSpotifyPlaylist(pl);
                    setActiveDrawer('none');
                  }}
                  onSyncSpotifyVisualizer={handleSyncSpotifyVisualizer}
                  onPlayTrack={(track) => {
                    void playTrack(track);
                    setActiveDrawer('none');
                  }}
                  onAddTrackToQueue={handleAddTrackToQueue}
                  onImportTrackList={(tracks, name) => {
                    handleImportTrackList(tracks, name);
                    setActiveDrawer('none');
                  }}
                  onUploadFiles={(files) => {
                    handleUploadFiles(files);
                    setActiveDrawer('none');
                  }}
                  onNotify={notify}
                  onClose={() => setActiveDrawer('none')}
                />
              )}
              {activeDrawer === 'commands' && commandsDrawerPanel}
              {activeDrawer === 'playlist' && (
                <PlaylistDrawer
                  skin={skin}
                  tracks={playlist}
                  currentTrackId={currentTrack.id}
                  isPlaying={isPlaying}
                  onSelectTrack={(track) => void playTrack(track)}
                  onOpenSpotifySearch={() => setActiveDrawer('music')}
                  onRemoveTrack={handleRemoveTrack}
                  onUploadFiles={handleUploadFiles}
                />
              )}
              {activeDrawer === 'eq' && (
                <EqualizerRack
                  skin={skin}
                  enabled={eqEnabled}
                  onToggleEnabled={handleToggleEqEnabled}
                  preamp={preamp}
                  bands={eqBands}
                  activePresetId={activeEqPresetId}
                  onPreampChange={handlePreampChange}
                  onBandChange={handleEqBandChange}
                  onSelectPreset={handleSelectEqPreset}
                />
              )}
              {activeDrawer === 'settings' && settingsDrawerPanel}
            </div>
          )}

          {toast && activeDrawer !== 'commands' && (
            <div className="px-4 py-1.5 bg-black/85 border-t border-white/10 flex items-center justify-between gap-3 text-xs text-slate-200">
              <span className="truncate">{toast}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss notification"
                className="text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {transportBar}
        </VisualizerStage>
      </div>
    );
  }

  return (
    <div className={`min-h-screen flex flex-col ${skin.appBg} ${skin.textPrimary} transition-colors duration-200`}>
      {/* Quiet Top Navigation Bar (Strict 3-Zone Contract) */}
      <header
        className={`border-b ${skin.chassisBorder} ${skin.panelBg} md:sticky md:top-0 z-30 pt-[env(safe-area-inset-top)]`}
      >
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-13 md:h-14 flex items-center justify-between gap-4 md:gap-8">
          <button
            type="button"
            onClick={() => navigateTo('deck')}
            className="font-display text-lg sm:text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            WMP Visualizer
          </button>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7 text-sm font-medium">
            {(
              [
                { id: 'deck', label: 'Now Playing' },
                { id: 'discord', label: 'Discord' },
                { id: 'platforms', label: 'Platforms' },
                { id: 'catalog', label: 'Apple Music' },
              ] as const
            ).map((item) => {
              const active = navView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors border-b-2 ${
                    active
                      ? `border-current ${skin.accentTextClass}`
                      : 'border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0 flex items-center">
            {isCapturing ? (
              <button
                type="button"
                onClick={handleStopCapture}
                className="min-h-[40px] md:min-h-0 px-4 py-2 text-xs font-semibold rounded-sm bg-red-600 hover:bg-red-500 text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                Stop Capture
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleStartTabCapture}
                  className={`hidden md:inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-sm whitespace-nowrap shrink-0 cursor-pointer ${skin.accentBgClass}`}
                >
                  <MonitorSpeaker className="w-3.5 h-3.5" />
                  <span>Capture Live Audio</span>
                </button>
                <div className="md:hidden">
                  <PWAInstallButton
                    skin={skin}
                    compact
                    onInstalled={() => notify('WMP Visualizer installed! Launch it anytime from your home screen.')}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Viewport */}
      <main className="flex-1 flex flex-col max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-4 sm:py-5 pb-24 md:pb-6 gap-4">
        {toast && (
          <div
            role="status"
            className={`flex items-center justify-between gap-4 px-4 py-2.5 text-sm border ${skin.chassisBorder} ${skin.panelBg} rounded-md`}
          >
            <span className="text-slate-200">{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="text-slate-400 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* NOW PLAYING: Serene, Full-Focus Windows Media Player Window */}
        {navView === 'deck' && (
          <div className="flex-1 flex flex-col gap-4">
            <h1 className="sr-only">WMP Visualizer Now Playing</h1>
            <div className="flex-1 flex flex-col lg:flex-row gap-4 min-h-0">
              <VisualizerStage
                mode={visualizerMode}
                onModeChange={handleVisualizerModeChange}
                colorId={visualizerColorId}
                customColorHex={customColorHex}
                onColorChange={handleColorIdChange}
                onCustomColorChange={handleCustomColorChange}
                skin={skin}
                trackTitle={currentTrack.title}
                trackArtist={currentTrack.artist}
                platformLabel={getPlatformLabel(currentTrack.platform)}
                isPlaying={isPlaying}
                sensitivity={sensitivity}
                autoCycle={autoCycle}
                roomLabel={stageRoomLabel}
                participantCount={roomParticipants.length}
                onQuickStartDemo={() => void playTrack(currentTrack)}
              >
                {transportBar}
              </VisualizerStage>

              {/* Optional Right-Side Now Playing List (only opens when user toggles Playlist icon) */}
              {activeDrawer === 'playlist' && (
                <div className="lg:w-80 shrink-0">
                  <PlaylistDrawer
                    skin={skin}
                    tracks={playlist}
                    currentTrackId={currentTrack.id}
                    isPlaying={isPlaying}
                    onSelectTrack={(track) => void playTrack(track)}
                    onOpenSpotifySearch={() => navigateTo('platforms')}
                    onRemoveTrack={handleRemoveTrack}
                    onUploadFiles={handleUploadFiles}
                  />
                </div>
              )}
            </div>

            {/* Optional On-Demand Play Music Drawer */}
            {activeDrawer === 'music' && (
              <MusicPickerDrawer
                skin={skin}
                inDiscord={discordSession.inDiscord}
                sessionToken={sessionToken}
                platformStatus={platformStatus}
                spotifyNowPlaying={spotifyNowPlaying}
                spotifyPlaylists={spotifyPlaylists}
                loadingSpotifyPlaylists={loadingSpotifyPlaylists}
                importingPlaylistId={importingPlaylistId}
                onConnectSpotify={() => void handleConnectSpotify()}
                onDisconnectSpotify={() => void handleDisconnectSpotify()}
                onRefreshSpotify={() => void refreshSpotifyNowPlaying()}
                onRefreshSpotifyPlaylists={() => void refreshSpotifyPlaylists()}
                onImportSpotifyPlaylist={(pl) => {
                  void handleImportSpotifyPlaylist(pl);
                  setActiveDrawer('none');
                }}
                onSyncSpotifyVisualizer={handleSyncSpotifyVisualizer}
                onPlayTrack={(track) => {
                  void playTrack(track);
                  setActiveDrawer('none');
                }}
                onAddTrackToQueue={handleAddTrackToQueue}
                onImportTrackList={(tracks, name) => {
                  handleImportTrackList(tracks, name);
                  setActiveDrawer('none');
                }}
                onUploadFiles={(files) => {
                  handleUploadFiles(files);
                  setActiveDrawer('none');
                }}
                onNotify={notify}
                onClose={() => setActiveDrawer('none')}
              />
            )}

            {/* Optional On-Demand V! Commands Bar */}
            {activeDrawer === 'commands' && commandsDrawerPanel}

            {/* Optional On-Demand Equalizer Drawer */}
            {activeDrawer === 'eq' && (
              <EqualizerRack
                skin={skin}
                enabled={eqEnabled}
                onToggleEnabled={handleToggleEqEnabled}
                preamp={preamp}
                bands={eqBands}
                activePresetId={activeEqPresetId}
                onPreampChange={handlePreampChange}
                onBandChange={handleEqBandChange}
                onSelectPreset={handleSelectEqPreset}
              />
            )}

            {/* Optional On-Demand Visualizations & Colors Paint Tray Drawer */}
            {activeDrawer === 'settings' && settingsDrawerPanel}
          </div>
        )}

        {/* DISCORD ACTIVITY & LIVE SYNC VIEW */}
        {navView === 'discord' && (
          <div className="space-y-5">
            <DiscordPanel
              skin={skin}
              discordConfig={discordConfig}
              inDiscord={discordSession.inDiscord}
              channelName={discordSession.channelName}
              roomId={activeRoomId}
              roomConnected={roomConnected}
              participants={roomParticipants}
              discordPreviewMode={discordPreviewMode}
              onStartRoom={(id) => {
                setActiveRoomId(id);
                notify(`Joined live synced room "${id}".`);
              }}
              onLeaveRoom={() => {
                setActiveRoomId(null);
                notify('Left live synced room.');
              }}
              onToggleDiscordPreview={() => {
                setDiscordPreviewMode((prev) => {
                  const next = !prev;
                  if (next && !isPlaying) {
                    void playTrack(currentTrack);
                  }
                  return next;
                });
              }}
              onNotify={notify}
            />
            <div className={`border ${skin.chassisBorder} rounded-lg overflow-hidden`}>{transportBar}</div>
          </div>
        )}

        {/* PLATFORMS & APPLE MUSIC VIEWS */}
        {(navView === 'platforms' || navView === 'catalog') && (
          <div className="space-y-5">
            <PlatformHub
              skin={skin}
              activeTab={navView}
              sessionToken={sessionToken}
              platformStatus={platformStatus}
              spotifyNowPlaying={spotifyNowPlaying}
              spotifyPlaylists={spotifyPlaylists}
              loadingSpotifyPlaylists={loadingSpotifyPlaylists}
              importingPlaylistId={importingPlaylistId}
              spotifyWebPlayerReady={spotifyWebPlayerReady}
              inDiscord={discordSession.inDiscord}
              inputKind={inputKind}
              onStartTabCapture={() => void handleStartTabCapture()}
              onStartMicCapture={(opts) => void handleStartMicCapture(opts)}
              onStopCapture={handleStopCapture}
              onConnectSpotify={() => void handleConnectSpotify()}
              onDisconnectSpotify={() => void handleDisconnectSpotify()}
              onRefreshSpotify={() => void refreshSpotifyNowPlaying()}
              onRefreshSpotifyPlaylists={() => void refreshSpotifyPlaylists()}
              onImportSpotifyPlaylist={(pl) => void handleImportSpotifyPlaylist(pl)}
              onSpotifyControl={(action) => void handleSpotifyControl(action)}
              onSyncSpotifyVisualizer={handleSyncSpotifyVisualizer}
              onPlayTrack={(track) => {
                void playTrack(track);
                setNavView('deck');
              }}
              onAddTrackToQueue={handleAddTrackToQueue}
              onImportTrackList={handleImportTrackList}
              onUploadFiles={handleUploadFiles}
              onNotify={notify}
            />
            <div className={`border ${skin.chassisBorder} rounded-lg overflow-hidden`}>{transportBar}</div>
          </div>
        )}

        {/* TERMS OF SERVICE & PRIVACY POLICY VIEWS (/terms, /privacy) */}
        {(navView === 'terms' || navView === 'privacy') && (
          <LegalPage
            doc={navView}
            skin={skin}
            onSwitchDoc={(doc) => navigateTo(doc)}
            onBack={() => navigateTo('deck')}
          />
        )}
      </main>

      {/* Quiet Legal Footer */}
      <footer className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 pb-20 md:pb-5 pt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>WMP Visualizer</span>
        <div className="flex items-center gap-4">
          <a
            href="/terms"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('terms');
            }}
            className={`hover:text-slate-200 transition-colors ${navView === 'terms' ? 'text-slate-200' : ''}`}
          >
            Terms of Service
          </a>
          <a
            href="/privacy"
            onClick={(e) => {
              e.preventDefault();
              navigateTo('privacy');
            }}
            className={`hover:text-slate-200 transition-colors ${navView === 'privacy' ? 'text-slate-200' : ''}`}
          >
            Privacy Policy
          </a>
        </div>
      </footer>

      {/* Mobile Thumb-Zone Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className={`md:hidden fixed bottom-0 inset-x-0 z-40 border-t ${skin.chassisBorder} ${skin.panelBg}/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]`}
      >
        <div className="grid grid-cols-4 h-15">
          {(
            [
              { id: 'deck', label: 'Now Playing', Icon: Disc3 },
              { id: 'discord', label: 'Discord', Icon: MessageSquare },
              { id: 'platforms', label: 'Platforms', Icon: Radio },
              { id: 'catalog', label: 'Apple Music', Icon: Search },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = navView === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => navigateTo(id)}
                className={`flex flex-col items-center justify-center gap-1 min-h-[48px] cursor-pointer transition-colors ${
                  active ? skin.accentTextClass : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] font-medium leading-none">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}
