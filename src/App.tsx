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
  getDiscordGuildIdFromUrl,
  getInitialRoomIdFromUrl,
  hasEagerDiscordSdk,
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
  SpotifyPlaybackRestrictions,
  SpotifyPlaylistSummary,
  Track,
  VisualizerColorId,
  VisualizerMode,
} from './types/player';
import {
  SPOTIFY_PREMIUM_UPGRADE_MESSAGE,
  SPOTIFY_PREMIUM_URL,
  SpotifyActionLink,
  SpotifyFullLogo,
} from './components/SpotifyBrand';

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
  starTunnelSpeed?: number;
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
  const [starTunnelSpeed, setStarTunnelSpeed] = useState<number>(
    typeof initialPrefs.starTunnelSpeed === 'number'
      ? Math.max(0.2, Math.min(1.5, initialPrefs.starTunnelSpeed))
      : 0.55,
  );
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

  // Persistent OAuth Session Token (AES-256-GCM sealed by server so it survives reloads & restarts)
  const [sessionToken, setSessionTokenState] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem('wmp_oauth_session_v1');
    } catch {
      return null;
    }
  });
  const persistSessionToken = useCallback((nextToken: string | null) => {
    setSessionTokenState(nextToken);
    try {
      if (nextToken) {
        window.localStorage.setItem('wmp_oauth_session_v1', nextToken);
      } else {
        window.localStorage.removeItem('wmp_oauth_session_v1');
      }
    } catch {
      // Ignore storage restrictions
    }
  }, []);
  const [platformStatus, setPlatformStatus] = useState<PlatformStatusResponse | null>(null);
  const [spotifyNowPlaying, setSpotifyNowPlaying] = useState<SpotifyNowPlaying | null>(null);
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<SpotifyPlaylistSummary[]>([]);
  const [loadingSpotifyPlaylists, setLoadingSpotifyPlaylists] = useState(false);
  const [importingPlaylistId, setImportingPlaylistId] = useState<string | null>(null);
  const [spotifyWebPlayerReady, setSpotifyWebPlayerReady] = useState(false);
  const [spotifyRestrictions, setSpotifyRestrictions] = useState<SpotifyPlaybackRestrictions>({});
  const [spotifyLiked, setSpotifyLiked] = useState(false);
  const [spotifyLikeBusy, setSpotifyLikeBusy] = useState(false);
  const spotifyDeviceIdRef = useRef<string | null>(null);
  const spotifyExternalSyncRef = useRef(false);
  const spotifyBootstrappedRef = useRef(false);
  const inputKindRef = useRef<AudioInputKind>(inputKind);
  inputKindRef.current = inputKind;
  const currentTrackRef = useRef<Track>(currentTrack);
  currentTrackRef.current = currentTrack;
  const currentSecRef = useRef<number>(currentSec);
  currentSecRef.current = currentSec;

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
      // Start visuals immediately when launched inside Discord VC (never let AudioContext restrictions block SDK init)
      try {
        const first = BUILTIN_SYNTH_TRACKS[0];
        if (first.synthPresetId) {
          audioEngine.playSynth(first.synthPresetId, first.durationSec);
          setIsPlaying(true);
          if (audioEngine.isContextSuspended()) {
            window.addEventListener('pointerdown', unlockOnGesture, { passive: true });
            window.addEventListener('keydown', unlockOnGesture, { passive: true });
          }
        }
      } catch {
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
        // Inside Discord, connect immediately when eager SDK is already bootstrapped; otherwise await config for clientId
        const cfg = inDiscordNow && hasEagerDiscordSdk() ? null : await configPromise;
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
          spotifyId: q.spotifyId,
          title: q.title,
          artist: q.artist,
          album: q.album,
          durationSec: q.durationSec || 30,
          platform: q.platform,
          artworkUrl: q.artworkUrl,
          audioUrl: q.audioUrl,
          externalUrl: q.externalUrl,
          embedUrl: q.embedUrl,
          synthPresetId: q.synthPresetId,
          spotifyUri: q.spotifyUri,
          explicit: q.explicit,
          mediaType: q.mediaType,
          showName: q.showName,
          requestedBy: q.requestedBy,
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
    guildId: getDiscordGuildIdFromUrl(),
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
          starTunnelSpeed,
        }),
      );
    } catch {
      // Ignore storage restrictions
    }
  }, [skinId, visualizerMode, visualizerColorId, customColorHex, activeEqPresetId, starTunnelSpeed]);

  // Keep Discord Rich Presence live-synced with the active visualizer, now-playing track, and room listeners
  useEffect(() => {
    if (!discordSession.inDiscord || !discordSession.ready) return;

    const timer = window.setTimeout(() => {
      const vizMeta = VISUALIZER_MODES.find((v) => v.id === visualizerMode);
      const vizName = vizMeta?.name ?? 'Star Tunnel';
      const vizCollection = vizMeta?.collection ?? 'Classic';
      const colorName =
        visualizerColorId === 'custom'
          ? 'Custom'
          : VISUALIZER_COLORS.find((c) => c.id === visualizerColorId)?.name ?? 'Auto';

      const isLive = inputKind === 'tab-capture';
      const details = isLive
        ? `${vizName} • Live Audio`
        : isPlaying && currentTrack
          ? `${vizName} • ${currentTrack.title}${currentTrack.artist ? ` — ${currentTrack.artist}` : ''}`
          : `${vizName} Visualizer`;

      const listenerCount = Math.max(1, roomParticipants.length);
      const state =
        listenerCount > 1
          ? `Listening together • ${vizCollection}`
          : `${vizCollection} Collection • ${colorName}`;

      void updateDiscordRichPresence({
        details,
        state,
        visualizerMode,
        visualizerName: vizName,
        isPlaying,
        isLiveCapture: isLive,
        roomId: activeRoomId || discordSession.roomId,
        participantCount: listenerCount,
      });
    }, 650);

    return () => window.clearTimeout(timer);
  }, [
    discordSession.inDiscord,
    discordSession.ready,
    discordSession.roomId,
    visualizerMode,
    visualizerColorId,
    currentTrack,
    isPlaying,
    inputKind,
    activeRoomId,
    roomParticipants.length,
  ]);

  const captureRefreshedSessionHeader = useCallback(
    (resp: Response) => {
      const updated = resp.headers.get('X-WMP-Session');
      if (updated && updated.startsWith('v1.')) {
        persistSessionToken(updated);
      }
    },
    [persistSessionToken],
  );

  const applySpotifyNowPlayingToDeck = useCallback((np: SpotifyNowPlaying, force = false) => {
    const activeInput = inputKindRef.current;
    const isLiveCapturing = activeInput === 'tab-capture';

    if (!np.active || !np.track) {
      if (activeInput === 'spotify-sync' && spotifyExternalSyncRef.current && isPlayingRef.current) {
        setIsPlaying(false);
      }
      return;
    }

    // Do not interrupt an actively playing local file, Apple preview, or synth track unless forced
    const isLocallyPlayingOther =
      !isLiveCapturing && isPlayingRef.current && activeInput !== 'spotify-sync';
    if (!force && isLocallyPlayingOther) {
      return;
    }

    // If paused on an idle demo track and Spotify is also paused, wait until Spotify plays (unless forced or already capturing)
    if (!force && !isLiveCapturing && !np.isPlaying && activeInput !== 'spotify-sync') {
      return;
    }

    const bpm = np.audioFeatures?.tempo ?? 120;
    const energy = np.audioFeatures?.energy ?? 0.72;
    const danceability = np.audioFeatures?.danceability ?? 0.68;
    const trackId = `sp-${np.track.id}`;
    const syncedDurationSec = Math.max(1, Math.round(np.track.durationMs / 1000));
    const syncedProgressSec = Math.max(0, (np.progressMs ?? 0) / 1000);
    const isTrackChanged = currentTrackRef.current.id !== trackId;

    const isExternalDevice = !spotifyDeviceIdRef.current || np.deviceName !== 'WMP Visualizer Web Deck';
    spotifyExternalSyncRef.current = isExternalDevice;
    if (np.restrictions) {
      setSpotifyRestrictions(np.restrictions);
    }

    if (isLiveCapturing) {
      // Keep real live audio capture running uninterrupted while syncing live Spotify song info & controls
      setIsPlaying(np.isPlaying);
    } else if (np.isPlaying) {
      if (activeInput !== 'spotify-sync' || isTrackChanged) {
        audioEngine.stopAllPlayback();
      }
      audioEngine.setSpotifySyncPulse(true, bpm, energy, danceability);
      setInputKind('spotify-sync');
      setIsPlaying(true);
    } else if (activeInput === 'spotify-sync' || force) {
      setInputKind('spotify-sync');
      setIsPlaying(false);
    }

    setDurationSec(syncedDurationSec);
    if (isTrackChanged || force || Math.abs(currentSecRef.current - syncedProgressSec) > 2.2) {
      setCurrentSec(syncedProgressSec);
    }

    if (isTrackChanged || force) {
      setCurrentTrack({
        id: trackId,
        spotifyId: np.track.id,
        spotifyUri: np.track.uri,
        title: np.track.title,
        artist: np.track.artist,
        album: np.track.album,
        showName: np.track.showName,
        mediaType: np.track.mediaType ?? 'track',
        explicit: np.track.explicit,
        durationSec: syncedDurationSec,
        platform: 'spotify',
        artworkUrl: np.track.artworkUrl,
        externalUrl: np.track.externalUrl || 'https://open.spotify.com',
        bpm: Math.round(bpm),
      });
    }
  }, []);

  const refreshSpotifyNowPlaying = useCallback(
    async (tokenOverride?: string | null, autoApply = true) => {
      const token = tokenOverride !== undefined ? tokenOverride : sessionToken;
      try {
        const resp = await fetch('/api/spotify/now-playing', {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        captureRefreshedSessionHeader(resp);
        if (resp.ok) {
          const data = (await resp.json()) as SpotifyNowPlaying;
          setSpotifyNowPlaying(data);
          if (autoApply) {
            applySpotifyNowPlayingToDeck(data, false);
          }
          return data;
        }
      } catch {
        // Ignore transient network errors
      }
      return null;
    },
    [sessionToken, captureRefreshedSessionHeader, applySpotifyNowPlayingToDeck],
  );

  const refreshSpotifyPlaylists = useCallback(
    async (tokenOverride?: string | null) => {
      const token = tokenOverride !== undefined ? tokenOverride : sessionToken;
      setLoadingSpotifyPlaylists(true);
      try {
        const resp = await fetch('/api/spotify/playlists', {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        captureRefreshedSessionHeader(resp);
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
    [sessionToken, captureRefreshedSessionHeader],
  );

  const initSpotifyWebPlayer = useCallback(
    async (token: string | null) => {
      const res = await connectSpotifyWebPlayer(
        async () => {
          try {
            const r = await fetch('/api/spotify/sdk-token', {
              credentials: 'include',
              headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            });
            captureRefreshedSessionHeader(r);
            if (!r.ok) return null;
            const d = (await r.json()) as { accessToken?: string };
            return d.accessToken ?? null;
          } catch {
            return null;
          }
        },
        (state) => {
          setSpotifyRestrictions(state.restrictions);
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
                  spotifyId: sdkTrack.id,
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
    },
    [captureRefreshedSessionHeader, notify],
  );

  const refreshPlatformStatus = useCallback(
    async (tokenOverride?: string | null) => {
      const token = tokenOverride !== undefined ? tokenOverride : sessionToken;
      try {
        const resp = await fetch('/api/platforms/status', {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        captureRefreshedSessionHeader(resp);
        if (resp.ok) {
          const data = (await resp.json()) as PlatformStatusResponse;
          setPlatformStatus(data);
          if (data.sessionToken && data.sessionToken !== token) {
            persistSessionToken(data.sessionToken);
          } else if (!data.spotify.connected && token) {
            persistSessionToken(null);
          }
          if (data.spotify.connected && !spotifyBootstrappedRef.current) {
            spotifyBootstrappedRef.current = true;
            const activeTok = data.sessionToken ?? token ?? null;
            void refreshSpotifyNowPlaying(activeTok, true);
            void refreshSpotifyPlaylists(activeTok);
            void initSpotifyWebPlayer(activeTok);
          } else if (!data.spotify.connected) {
            spotifyBootstrappedRef.current = false;
          }
        }
      } catch {
        // Offline or server restarting
      }
    },
    [
      sessionToken,
      captureRefreshedSessionHeader,
      persistSessionToken,
      refreshSpotifyNowPlaying,
      refreshSpotifyPlaylists,
      initSpotifyWebPlayer,
    ],
  );

  useEffect(() => {
    void refreshPlatformStatus();
  }, [refreshPlatformStatus]);

  // Continuously auto-sync with active Spotify playback (Desktop, Mobile, or Web) every 3s
  useEffect(() => {
    if (!platformStatus?.spotify.connected) return;
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      void refreshSpotifyNowPlaying(undefined, true);
    }, 3000);
    return () => window.clearInterval(poll);
  }, [platformStatus?.spotify.connected, refreshSpotifyNowPlaying]);

  // Check Spotify liked status directly from Spotify API (never persisted locally)
  useEffect(() => {
    const itemId = currentTrack.platform === 'spotify' ? currentTrack.spotifyId : undefined;
    if (!platformStatus?.spotify.connected || !itemId) {
      setSpotifyLiked(false);
      return;
    }
    let cancelled = false;
    const itemType = currentTrack.mediaType === 'episode' ? 'episode' : 'track';
    void fetch(`/api/spotify/like?id=${encodeURIComponent(itemId)}&type=${itemType}`, {
      credentials: 'include',
      headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined,
    })
      .then(async (resp) => {
        if (!resp.ok || cancelled) return;
        const data = (await resp.json()) as { liked?: boolean };
        if (!cancelled) setSpotifyLiked(Boolean(data.liked));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [currentTrack.platform, currentTrack.spotifyId, currentTrack.mediaType, platformStatus?.spotify.connected, sessionToken]);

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
            credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ exchangeId: data.exchangeId }),
          });
          if (!resp.ok) {
            notify('Authorization session expired. Please try connecting again.');
            return;
          }
          const claimed = (await resp.json()) as {
            sessionToken: string;
            provider?: string;
            profile?: { displayName?: string } | null;
          };
          persistSessionToken(claimed.sessionToken);
          spotifyBootstrappedRef.current = !claimed.provider || claimed.provider === 'spotify';
          await refreshPlatformStatus(claimed.sessionToken);
          await refreshSpotifyNowPlaying(claimed.sessionToken, true);
          void refreshSpotifyPlaylists(claimed.sessionToken);
          void initSpotifyWebPlayer(claimed.sessionToken);
          notify(
            `Connected to Spotify${
              claimed.profile?.displayName ? ` as ${claimed.profile.displayName}` : ''
            }. Auto-sync is now active.`,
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
  }, [
    notify,
    persistSessionToken,
    refreshPlatformStatus,
    refreshSpotifyNowPlaying,
    refreshSpotifyPlaylists,
    initSpotifyWebPlayer,
  ]);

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

      // Full-length Spotify Premium playback via Web Playback SDK OR active Spotify app (desktop/phone)
      if (track.spotifyUri && (sessionToken || platformStatus?.spotify.connected)) {
        const useWebDevice = Boolean(spotifyDeviceIdRef.current);
        try {
          await activateSpotifyElement();
          const resp = await fetch('/api/spotify/play-uri', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
            },
            body: JSON.stringify({
              uri: track.spotifyUri,
              ...(useWebDevice && spotifyDeviceIdRef.current ? { deviceId: spotifyDeviceIdRef.current } : {}),
            }),
          });
          captureRefreshedSessionHeader(resp);
          if (requestId !== playRequestIdRef.current) return;
          if (resp.ok) {
            spotifyExternalSyncRef.current = !useWebDevice;
            const alreadyCapturing = inputKindRef.current === 'tab-capture';
            if (!alreadyCapturing) {
              audioEngine.stopAllPlayback();
              audioEngine.setSpotifySyncPulse(true, track.bpm ?? 120, 0.76, 0.7);
              setInputKind('spotify-sync');
            }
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
    [notify, publishRoomUpdate, sessionToken, platformStatus?.spotify.connected, captureRefreshedSessionHeader],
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
      setImportingPlaylistId(pl.id);
      try {
        const resp = await fetch(`/api/spotify/playlists/${encodeURIComponent(pl.id)}/tracks`, {
          credentials: 'include',
          headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined,
        });
        captureRefreshedSessionHeader(resp);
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
    [sessionToken, captureRefreshedSessionHeader, handleImportTrackList, notify],
  );

  const handleNextRef = useRef<() => void>(() => {});

  const handleSpotifyControl = useCallback(
    async (action: 'play' | 'pause' | 'next' | 'previous' | 'seek', positionMs?: number) => {
      try {
        const resp = await fetch('/api/spotify/control', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
          },
          body: JSON.stringify(action === 'seek' ? { action, positionMs } : { action }),
        });
        captureRefreshedSessionHeader(resp);
        const data = (await resp.json()) as { ok?: boolean; error?: string };
        if (!resp.ok) {
          notify(resp.status === 403 ? SPOTIFY_PREMIUM_UPGRADE_MESSAGE : data.error || 'Spotify playback command failed.');
        } else {
          window.setTimeout(() => void refreshSpotifyNowPlaying(undefined, true), 550);
        }
      } catch {
        notify('Could not reach Spotify playback controls.');
      }
    },
    [sessionToken, captureRefreshedSessionHeader, notify, refreshSpotifyNowPlaying],
  );

  const handleToggleSpotifyLike = useCallback(async () => {
    const itemId = currentTrack.platform === 'spotify' ? currentTrack.spotifyId : undefined;
    if (!itemId || !platformStatus?.spotify.connected) return;
    const isEpisode = currentTrack.mediaType === 'episode';
    const nextLiked = !spotifyLiked;
    setSpotifyLikeBusy(true);
    try {
      const resp = await fetch('/api/spotify/like', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {}),
        },
        body: JSON.stringify({
          id: itemId,
          like: nextLiked,
          type: isEpisode ? 'episode' : 'track',
        }),
      });
      captureRefreshedSessionHeader(resp);
      const data = (await resp.json()) as { ok?: boolean; liked?: boolean; error?: string };
      if (!resp.ok) {
        notify(data.error || 'Could not update your Spotify library right now.');
      } else {
        setSpotifyLiked(nextLiked);
        // Official Spotify Like messaging per Design & Branding Guidelines
        if (nextLiked) {
          notify(isEpisode ? 'Added to New Episodes' : 'Added to Liked Songs');
        } else {
          notify(isEpisode ? 'Removed from New Episodes' : 'Removed from Liked Songs');
        }
      }
    } catch {
      notify('Could not reach Spotify to save your preference.');
    } finally {
      setSpotifyLikeBusy(false);
    }
  }, [
    currentTrack.platform,
    currentTrack.spotifyId,
    currentTrack.mediaType,
    platformStatus?.spotify.connected,
    spotifyLiked,
    sessionToken,
    captureRefreshedSessionHeader,
    notify,
  ]);

  const handleSkipSeconds = useCallback(
    (deltaSec: number) => {
      const targetSec = Math.max(0, Math.min(durationSec || 0, currentSecRef.current + deltaSec));
      if (inputKindRef.current === 'spotify-sync' || currentTrackRef.current.platform === 'spotify') {
        if (spotifyExternalSyncRef.current) {
          void handleSpotifyControl('seek', Math.round(targetSec * 1000));
        } else if (spotifyDeviceIdRef.current) {
          void seekSpotifyWebPlayer(targetSec);
        }
      } else {
        audioEngine.seek(targetSec);
      }
      setCurrentSec(targetSec);
    },
    [durationSec, handleSpotifyControl],
  );

  const handleNext = useCallback(() => {
    if (
      (inputKindRef.current === 'spotify-sync' || currentTrackRef.current.platform === 'spotify') &&
      spotifyExternalSyncRef.current
    ) {
      void handleSpotifyControl('next');
      return;
    }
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
  }, [inputKind, activeRoomId, roomConnected, sendRoomCommand, playlist, repeat, shuffle, currentTrack, playTrack, handleSpotifyControl]);

  handleNextRef.current = handleNext;

  const handlePrev = useCallback(() => {
    if (
      (inputKindRef.current === 'spotify-sync' || currentTrackRef.current.platform === 'spotify') &&
      spotifyExternalSyncRef.current
    ) {
      void handleSpotifyControl('previous');
      return;
    }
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
  }, [inputKind, activeRoomId, roomConnected, sendRoomCommand, playlist, currentTrack, playTrack, handleSpotifyControl]);

  useEffect(() => {
    audioEngine.setCallbacks({
      onEnded: () => handleNextRef.current(),
      onLiveCaptureEnded: () => {
        if (currentTrackRef.current.platform === 'spotify') {
          setInputKind('spotify-sync');
        } else {
          setIsPlaying(false);
          setInputKind('synth');
        }
        notify('Live audio capture stopped.');
      },
    });
  }, [notify]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      if (inputKind === 'spotify-sync' && spotifyDeviceIdRef.current && !spotifyExternalSyncRef.current) {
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
        return;
      }
      if (inputKind === 'spotify-sync' || inputKind === 'tab-capture' || inputKind === 'mic-capture') {
        setCurrentSec((prev) => {
          const next = prev + 0.25;
          if (
            (inputKind === 'spotify-sync' || currentTrackRef.current.platform === 'spotify') &&
            durationSec > 0 &&
            next >= durationSec
          ) {
            if (spotifyExternalSyncRef.current) {
              // External Spotify app handles its own queue; trigger an immediate sync check
              window.setTimeout(() => void refreshSpotifyNowPlaying(undefined, true), 300);
            } else {
              // Auto-advance when a Spotify Web Player track reaches the end
              window.setTimeout(() => handleNextRef.current(), 0);
            }
            return durationSec;
          }
          return next;
        });
        return;
      }
      const timing = audioEngine.getTiming();
      setCurrentSec(timing.currentSec);
      if (timing.durationSec > 0) {
        setDurationSec(timing.durationSec);
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [isPlaying, inputKind, durationSec, refreshSpotifyNowPlaying]);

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
      notify(res.error || 'System/tab audio capture did not start.');
      return;
    }
    setInputKind('tab-capture');
    setIsPlaying(true);
    // Preserve active Spotify track metadata so song info & controls stay synced while visualizing live audio
    if (currentTrackRef.current.platform !== 'spotify') {
      setCurrentTrack({
        id: 'live-tab-capture',
        title: res.label || 'System / Browser Tab Audio',
        artist: 'Live Audio Input',
        durationSec: 0,
        platform: 'live-capture',
      });
    }
    setNavView('deck');
    notify('Live audio capture active — visualizer is now reacting directly to your music.');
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
    if (currentTrackRef.current.platform === 'spotify') {
      setInputKind('spotify-sync');
    } else {
      setIsPlaying(false);
      setInputKind('synth');
      setCurrentTrack(playlist[0] ?? BUILTIN_SYNTH_TRACKS[0]);
    }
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
              persistSessionToken(res.sessionToken);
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
    [initSpotifyWebPlayer, notify, persistSessionToken, refreshPlatformStatus, refreshSpotifyNowPlaying, refreshSpotifyPlaylists],
  );

  const handleConnectSpotify = async () => {
    const insideDiscord = discordSession.inDiscord || isRunningInsideDiscord();
    const popup = insideDiscord ? null : window.open('about:blank', 'pulseamp_spotify_oauth', 'width=560,height=720');
    try {
      const resp = await fetch('/api/auth/spotify/url', {
        credentials: 'include',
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
        // Fallback poll on popup close in case COOP severs window.opener
        const closePoll = window.setInterval(() => {
          if (popup.closed) {
            window.clearInterval(closePoll);
            void refreshPlatformStatus();
          }
        }, 600);
        window.setTimeout(() => window.clearInterval(closePoll), 180_000);
      } else {
        notify('Browser blocked the sign-in popup. Allow popups for this site and try again.');
      }
    } catch {
      popup?.close();
      notify('Could not initialize Spotify authorization flow.');
    }
  };

  const handleDisconnectSpotify = async () => {
    try {
      const resp = await fetch('/api/auth/spotify/disconnect', {
        method: 'POST',
        credentials: 'include',
        headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : undefined,
      });
      if (resp.ok) {
        const data = (await resp.json()) as { sessionToken?: string | null };
        persistSessionToken(data.sessionToken ?? null);
      } else {
        persistSessionToken(null);
      }
    } catch {
      persistSessionToken(null);
    }
    spotifyBootstrappedRef.current = false;
    spotifyExternalSyncRef.current = false;
    setSpotifyNowPlaying(null);
    setSpotifyPlaylists([]);
    setSpotifyWebPlayerReady(false);
    spotifyDeviceIdRef.current = null;
    disconnectSpotifyWebPlayer();
    await refreshPlatformStatus(null);
    notify('Disconnected Spotify.');
  };

  const handleSyncSpotifyVisualizer = async () => {
    const np = (await refreshSpotifyNowPlaying(undefined, false)) ?? spotifyNowPlaying;
    if (!np?.active || !np.track) {
      notify('No active Spotify track detected. Start playing on Spotify — WMP Visualizer will react automatically.');
      return;
    }
    applySpotifyNowPlayingToDeck(np, true);
    setNavView('deck');
    notify(`Synced visualizer to "${np.track.title}".`);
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
    const isSpotifyActive = inputKind === 'spotify-sync' || currentTrack.platform === 'spotify';
    if (isSpotifyActive) {
      if (spotifyExternalSyncRef.current) {
        const next = !isPlaying;
        setIsPlaying(next);
        audioEngine.setSpotifySyncPlaying(next);
        publishRoomUpdate({ isPlaying: next });
        void handleSpotifyControl(next ? 'play' : 'pause');
        return;
      }
      if (spotifyDeviceIdRef.current) {
        await activateSpotifyElement();
        await toggleSpotifyWebPause();
        const next = !isPlaying;
        setIsPlaying(next);
        audioEngine.setSpotifySyncPlaying(next);
        publishRoomUpdate({ isPlaying: next });
        return;
      }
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
    if (inputKind === 'tab-capture' || inputKind === 'spotify-sync') {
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

  const isCapturing = inputKind === 'tab-capture';

  const spotifyCanSeek =
    inputKind !== 'spotify-sync' ||
    (!spotifyRestrictions.seeking && Boolean(spotifyDeviceIdRef.current) && !spotifyExternalSyncRef.current);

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
      spotifyConnected={Boolean(platformStatus?.spotify.connected)}
      spotifyRestrictions={spotifyRestrictions}
      spotifyCanSeek={spotifyCanSeek}
      spotifyLiked={spotifyLiked}
      spotifyLikeBusy={spotifyLikeBusy}
      onToggleSpotifyLike={() => void handleToggleSpotifyLike()}
      onSkipSeconds={handleSkipSeconds}
      onTogglePlay={() => void handleTogglePlay()}
      onStop={handleStop}
      onPrev={handlePrev}
      onNext={handleNext}
      onSeek={(sec) => {
        if (inputKind === 'spotify-sync' || currentTrack.platform === 'spotify') {
          if (spotifyRestrictions.seeking || !spotifyCanSeek) {
            notify(SPOTIFY_PREMIUM_UPGRADE_MESSAGE);
            return;
          }
          if (spotifyDeviceIdRef.current) {
            void seekSpotifyWebPlayer(sec);
          }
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
      onStartTabCapture={() => void handleStartTabCapture()}
      onStopCapture={handleStopCapture}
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

          {visualizerMode === 'starfield-tunnel' && (
            <div className="flex items-center justify-between gap-4 pt-1">
              <label className="flex items-center gap-3 text-xs text-slate-300 flex-1">
                <span className="whitespace-nowrap">Star Tunnel Speed</span>
                <input
                  type="range"
                  min="0.2"
                  max="1.5"
                  step="0.05"
                  value={starTunnelSpeed}
                  onChange={(e) => setStarTunnelSpeed(Number(e.target.value))}
                  className="retro-slider flex-1"
                />
                <span className="tabular-nums text-slate-300 w-10 text-right">
                  {starTunnelSpeed.toFixed(2)}x
                </span>
              </label>
            </div>
          )}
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
          inputKind={inputKind}
          isCapturing={isCapturing}
          isPlaying={isPlaying}
          sensitivity={sensitivity}
          starTunnelSpeed={starTunnelSpeed}
          onStarTunnelSpeedChange={setStarTunnelSpeed}
          autoCycle={autoCycle}
          discordScreenMode
          isPip={discordSession.isPip}
          roomLabel={stageRoomLabel}
          participantCount={roomParticipants.length}
          onExitDiscordPreview={discordPreviewMode && !discordSession.inDiscord ? () => setDiscordPreviewMode(false) : undefined}
          onStartTabCapture={() => void handleStartTabCapture()}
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

          <div className="shrink-0 flex items-center gap-2">
            {isCapturing ? (
              <>
                <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm bg-emerald-500/15 border border-emerald-400/30 text-[11px] font-semibold text-emerald-300 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span>Live Audio</span>
                </span>
                <button
                  type="button"
                  onClick={handleStopCapture}
                  className="min-h-[38px] md:min-h-0 px-3.5 py-2 text-xs font-semibold rounded-sm bg-red-600 hover:bg-red-500 text-white whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Stop Capture
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleStartTabCapture}
                  className={`inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs font-semibold rounded-sm whitespace-nowrap shrink-0 cursor-pointer ${skin.accentBgClass}`}
                >
                  <MonitorSpeaker className="w-3.5 h-3.5" />
                  <span>Capture Live Audio</span>
                </button>
                <div className="hidden sm:block md:hidden">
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
            <div className="flex flex-wrap items-center gap-2 text-slate-200">
              <span>{toast}</span>
              {toast.includes('spotify.com/premium') && (
                <a
                  href={SPOTIFY_PREMIUM_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-[#1ED760] hover:underline whitespace-nowrap"
                >
                  spotify.com/premium
                </a>
              )}
            </div>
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
                inputKind={inputKind}
                isCapturing={isCapturing}
                isPlaying={isPlaying}
                sensitivity={sensitivity}
                starTunnelSpeed={starTunnelSpeed}
                onStarTunnelSpeedChange={setStarTunnelSpeed}
                autoCycle={autoCycle}
                roomLabel={stageRoomLabel}
                participantCount={roomParticipants.length}
                onStartTabCapture={() => void handleStartTabCapture()}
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
                    sessionToken={sessionToken}
                    spotifyConnected={Boolean(platformStatus?.spotify.connected)}
                    onSelectTrack={(track) => void playTrack(track)}
                    onOpenSpotifySearch={() => navigateTo('platforms')}
                    onAddTrackToQueue={handleAddTrackToQueue}
                    onConnectSpotify={() => void handleConnectSpotify()}
                    onNotify={notify}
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

            {/* Quiet Spotify attribution tucked neatly under the player only when playing a Spotify track */}
            {currentTrack.platform === 'spotify' && (
              <div className="flex items-center justify-between gap-3 px-3 py-1.5 rounded-md bg-black/50 border border-white/10 text-xs text-slate-300">
                <a
                  href={currentTrack.externalUrl || 'https://open.spotify.com'}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open on Spotify"
                  className="shrink-0"
                >
                  <SpotifyFullLogo iconHeight={21} color="green" />
                </a>
                <SpotifyActionLink href={currentTrack.externalUrl} label="LISTEN ON SPOTIFY" />
              </div>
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
