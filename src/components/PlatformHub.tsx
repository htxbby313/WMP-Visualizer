import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Disc3,
  ExternalLink,
  Link2,
  Mic,
  MonitorSpeaker,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Search,
  SkipBack,
  SkipForward,
  Upload,
} from 'lucide-react';
import { audioEngine } from '../lib/audioEngine';
import type { PlayerSkinConfig } from '../lib/skins';
import type {
  AudioInputKind,
  PlatformStatusResponse,
  ResolvedLink,
  SpotifyNowPlaying,
  SpotifyPlaylistSummary,
  Track,
} from '../types/player';
import {
  SPOTIFY_HOME_URL,
  SpotifyActionLink,
  SpotifyArtwork,
  SpotifyExplicitBadge,
  SpotifyFullLogo,
} from './SpotifyBrand';

interface PlatformHubProps {
  skin: PlayerSkinConfig;
  activeTab: 'platforms' | 'catalog';
  sessionToken?: string | null;
  platformStatus: PlatformStatusResponse | null;
  spotifyNowPlaying: SpotifyNowPlaying | null;
  spotifyPlaylists?: SpotifyPlaylistSummary[];
  loadingSpotifyPlaylists?: boolean;
  importingPlaylistId?: string | null;
  spotifyWebPlayerReady?: boolean;
  inDiscord?: boolean;
  inputKind: AudioInputKind;
  onStartTabCapture: () => void;
  onStartMicCapture: (opts?: { deviceId?: string; protectVoiceMic?: boolean }) => void;
  onStopCapture: () => void;
  onConnectSpotify: () => void;
  onDisconnectSpotify: () => void;
  onRefreshSpotify: () => void;
  onRefreshSpotifyPlaylists?: () => void;
  onImportSpotifyPlaylist?: (playlist: SpotifyPlaylistSummary) => void;
  onSpotifyControl: (action: 'play' | 'pause' | 'next' | 'previous') => void;
  onSyncSpotifyVisualizer: () => void;
  onPlayTrack: (track: Track) => void;
  onAddTrackToQueue: (track: Track) => void;
  onImportTrackList?: (tracks: Track[], playlistName?: string) => void;
  onUploadFiles: (files: FileList) => void;
  onNotify: (msg: string) => void;
}

export function PlatformHub({
  skin,
  activeTab,
  sessionToken,
  platformStatus,
  spotifyNowPlaying,
  spotifyPlaylists = [],
  loadingSpotifyPlaylists = false,
  importingPlaylistId = null,
  spotifyWebPlayerReady = false,
  inDiscord = false,
  inputKind,
  onStartTabCapture,
  onStartMicCapture,
  onStopCapture,
  onConnectSpotify,
  onDisconnectSpotify,
  onRefreshSpotify,
  onRefreshSpotifyPlaylists,
  onImportSpotifyPlaylist,
  onSpotifyControl,
  onSyncSpotifyVisualizer,
  onPlayTrack,
  onAddTrackToQueue,
  onImportTrackList,
  onUploadFiles,
  onNotify,
}: PlatformHubProps) {
  const [linkInput, setLinkInput] = useState('');
  const [resolvingLink, setResolvingLink] = useState(false);
  const [resolvedLink, setResolvedLink] = useState<ResolvedLink | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const [catalogQuery, setCatalogQuery] = useState('Daft Punk');
  const [catalogTracks, setCatalogTracks] = useState<Track[]>([]);
  const [searchingCatalog, setSearchingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);

  const [spotifySearchQuery, setSpotifySearchQuery] = useState('');
  const [spotifySearchResults, setSpotifySearchResults] = useState<Track[]>([]);
  const [searchingSpotifyDir, setSearchingSpotifyDir] = useState(false);
  const [spotifyDirError, setSpotifyDirError] = useState<string | null>(null);
  const [showDevSetup, setShowDevSetup] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [audioInputs, setAudioInputs] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [selectedInputId, setSelectedInputId] = useState('');
  const [protectVoiceMic, setProtectVoiceMic] = useState(true);
  const inputSelectId = useId();
  const protectCheckboxId = useId();

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      onNotify('Copy failed — copy the URI manually.');
    }
  };

  useEffect(() => {
    void audioEngine.listAudioInputs().then(setAudioInputs);
  }, []);

  const handleResolveLink = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = linkInput.trim();
    if (!trimmed) return;
    setResolvingLink(true);
    setLinkError(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      const resp = await fetch('/api/resolve-link', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ url: trimmed }),
      });
      const data = (await resp.json()) as { resolved?: ResolvedLink; error?: string };
      if (!resp.ok || !data.resolved) {
        setLinkError(
          data.error ||
            'Could not load that link. Try a song or playlist URL from Spotify, Apple Music, SoundCloud, or YouTube.',
        );
        setResolvedLink(null);
      } else {
        setResolvedLink(data.resolved);
        if (data.resolved.playlistTracks && data.resolved.playlistTracks.length > 0 && onImportTrackList) {
          onImportTrackList(data.resolved.playlistTracks, data.resolved.title);
        } else if (data.resolved.previewUrl) {
          const track: Track = {
            id: `resolved-${Date.now()}`,
            title: data.resolved.title,
            artist: data.resolved.artist,
            durationSec: 30,
            platform: data.resolved.platform,
            artworkUrl: data.resolved.artworkUrl,
            audioUrl: `/api/audio-proxy?url=${encodeURIComponent(data.resolved.previewUrl)}`,
            externalUrl: data.resolved.externalUrl,
            embedUrl: data.resolved.embedUrl,
          };
          onAddTrackToQueue(track);
          onPlayTrack(track);
          onNotify(`Now playing "${data.resolved.title}".`);
        } else {
          onNotify(`Loaded "${data.resolved.title}". Press Play below, then click "Listen to Browser Tab" to visualize it.`);
        }
      }
    } catch {
      setLinkError('Could not load that link right now. Please try again.');
    } finally {
      setResolvingLink(false);
    }
  };

  const handleCatalogSearch = async (e?: FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const q = (overrideQuery ?? catalogQuery).trim();
    if (!q) return;
    setSearchingCatalog(true);
    setCatalogError(null);
    setHasSearched(true);

    try {
      const resp = await fetch(`/api/catalog/search?q=${encodeURIComponent(q)}`);
      const data = (await resp.json()) as {
        tracks?: Array<{
          id: string;
          title: string;
          artist: string;
          album: string;
          durationSec: number;
          artworkUrl: string;
          previewUrl: string;
          externalUrl: string;
        }>;
        error?: string;
      };
      if (!resp.ok) {
        setCatalogError(data.error || 'Search unavailable right now.');
        setCatalogTracks([]);
      } else {
        const mapped: Track[] = (data.tracks ?? []).map((t) => ({
          id: t.id,
          title: t.title,
          artist: t.artist,
          album: t.album,
          durationSec: 30,
          platform: 'apple-music',
          artworkUrl: t.artworkUrl,
          audioUrl: `/api/audio-proxy?url=${encodeURIComponent(t.previewUrl)}`,
          externalUrl: t.externalUrl,
        }));
        setCatalogTracks(mapped);
      }
    } catch {
      setCatalogError('Unable to search Apple Music right now.');
    } finally {
      setSearchingCatalog(false);
    }
  };

  const handleSpotifyDirectorySearch = async (e?: FormEvent, overrideQuery?: string) => {
    e?.preventDefault();
    const q = (overrideQuery ?? spotifySearchQuery).trim();
    if (!q) return;
    setSearchingSpotifyDir(true);
    setSpotifyDirError(null);

    try {
      const headers: Record<string, string> = {};
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      const resp = await fetch(`/api/spotify/search?q=${encodeURIComponent(q)}`, {
        credentials: 'include',
        headers,
      });
      const data = (await resp.json()) as { tracks?: Track[]; error?: string };
      if (!resp.ok) {
        setSpotifyDirError(data.error || 'Could not search Spotify right now.');
        setSpotifySearchResults([]);
      } else {
        const found = data.tracks ?? [];
        setSpotifySearchResults(found);
        if (found.length === 0) {
          setSpotifyDirError(`No Spotify songs found for "${q}".`);
        }
      }
    } catch {
      setSpotifyDirError('Unable to reach Spotify search right now.');
    } finally {
      setSearchingSpotifyDir(false);
    }
  };

  const isCapturing = inputKind === 'tab-capture' || inputKind === 'mic-capture';

  if (activeTab === 'catalog') {
    const quickQueries = ['Daft Punk', 'The Chemical Brothers', 'Massive Attack', 'Aphex Twin', 'Air', 'Portishead'];

    return (
      <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5 sm:p-6`}>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-white/10">
          <div>
            <h1 className="font-display text-lg font-bold text-white">Apple Music Preview Search</h1>
            <p className="mt-1 text-sm text-slate-400">
              Search any song or artist and play 30-second previews straight into the visualizer.
            </p>
          </div>
          <search className="w-full sm:w-auto">
            <form onSubmit={handleCatalogSearch} className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={catalogQuery}
                  onChange={(e) => setCatalogQuery(e.target.value)}
                  placeholder="Search artist or song..."
                  aria-label="Search Apple Music catalog"
                  className="w-full pl-9 pr-3 py-2 text-sm bg-black/50 border border-white/15 rounded-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-white/40"
                />
              </div>
              <button
                type="submit"
                disabled={searchingCatalog}
                className={`min-h-[38px] px-4 py-2 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap shrink-0 ${skin.accentBgClass} disabled:opacity-60`}
              >
                {searchingCatalog ? 'Searching...' : 'Search'}
              </button>
            </form>
          </search>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
          <span className="text-slate-400">Try:</span>
          {quickQueries.map((artist) => (
            <button
              key={artist}
              type="button"
              onClick={() => {
                setCatalogQuery(artist);
                void handleCatalogSearch(undefined, artist);
              }}
              className="text-slate-300 hover:text-white underline underline-offset-4 decoration-white/20 hover:decoration-white/70 cursor-pointer"
            >
              {artist}
            </button>
          ))}
        </div>

        {catalogError && (
          <p className="mt-4 text-sm text-red-400 border border-red-500/30 bg-red-950/30 px-3 py-2 rounded-sm">
            {catalogError}
          </p>
        )}

        {!hasSearched && catalogTracks.length === 0 && (
          <div className="mt-6 py-10 text-center border border-dashed border-white/10 rounded-md">
            <Disc3 className="w-7 h-7 text-slate-500 mx-auto mb-2.5" />
            <p className="text-sm text-slate-300">Search any artist to start playing and visualizing immediately.</p>
            <button
              type="button"
              onClick={() => void handleCatalogSearch(undefined, 'Daft Punk')}
              className={`mt-3 px-4 py-2 text-xs font-semibold rounded-sm cursor-pointer ${skin.accentBgClass}`}
            >
              Play Daft Punk Previews
            </button>
          </div>
        )}

        {hasSearched && !searchingCatalog && catalogTracks.length === 0 && !catalogError && (
          <p className="mt-6 text-sm text-slate-400 text-center py-8">
            No songs found for &ldquo;{catalogQuery}&rdquo;. Try another artist or title.
          </p>
        )}

        {catalogTracks.length > 0 && (
          <div className="mt-5 divide-y divide-white/8 border-t border-white/8">
            {catalogTracks.map((track) => (
              <div
                key={track.id}
                className="flex items-center justify-between gap-4 py-2.5 hover:bg-white/[0.03] px-2 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {track.artworkUrl ? (
                    <img
                      src={track.artworkUrl}
                      alt={`${track.title} album art`}
                      width={40}
                      height={40}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-xs object-cover shrink-0 bg-slate-900"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-xs bg-slate-800 flex items-center justify-center shrink-0">
                      <Disc3 className="w-5 h-5 text-slate-500" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-100 truncate">{track.title}</p>
                    <p className="text-xs text-slate-400 truncate">
                      {track.artist}
                      {track.album ? ` · ${track.album}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      onAddTrackToQueue(track);
                      onPlayTrack(track);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap ${skin.accentBgClass}`}
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Play</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onAddTrackToQueue(track);
                      onNotify(`Added "${track.title}" to playlist.`);
                    }}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                  >
                    Queue
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="max-w-4xl mx-auto w-full space-y-5">
      {/* 1. Dedicated Full-Width Spotify Section (Official #191414 Surface, Never Paired With Other Brands) */}
      <section
        style={{ fontFamily: "system-ui, -apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif" }}
        className="border border-white/15 bg-[#191414] rounded-lg p-5 sm:p-6 space-y-5"
        aria-label="Spotify integration"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-3 -ml-3">
              <a
                href={SPOTIFY_HOME_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Spotify"
                className="inline-flex items-center"
              >
                <SpotifyFullLogo iconHeight={24} color="green" withExclusionZone />
              </a>
            </div>
            <p className="text-xs text-slate-300">
              Connect your Spotify account to sync your currently playing track, browse up to 20 playlists, or search songs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {platformStatus?.spotify.connected ? (
              <>
                <SpotifyActionLink href={SPOTIFY_HOME_URL} label="OPEN SPOTIFY" variant="button" />
                <button
                  type="button"
                  onClick={onDisconnectSpotify}
                  className="min-h-[36px] px-3.5 py-1.5 text-xs font-medium rounded-sm border border-white/25 text-white hover:bg-white/10 cursor-pointer whitespace-nowrap"
                >
                  Disconnect
                </button>
              </>
            ) : (
              <>
                <SpotifyActionLink label="GET SPOTIFY FREE" variant="button" />
                <button
                  type="button"
                  onClick={onConnectSpotify}
                  className="min-h-[36px] px-4 py-1.5 text-xs font-bold rounded-sm bg-[#1ED760] hover:brightness-110 text-[#191414] cursor-pointer whitespace-nowrap"
                >
                  Connect Spotify
                </button>
              </>
            )}
          </div>
        </div>

        {platformStatus && !platformStatus.spotify.configured && (
          <div className="border border-amber-500/30 bg-amber-950/25 rounded-sm p-3.5 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs font-semibold text-amber-200">
                Spotify App credentials missing in <code className="text-amber-100">.env</code>
              </p>
              <button
                type="button"
                onClick={() => {
                  void copyText('spotify-cb-banner', platformStatus.spotify.callbackUrl);
                  onNotify(`Copied Redirect URI: ${platformStatus.spotify.callbackUrl}`);
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-sm cursor-pointer shrink-0 border border-white/20 text-white hover:bg-white/10"
              >
                <Copy className="w-3 h-3" />
                <span>Copy Redirect URI</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Add <code className="text-amber-100">SPOTIFY_CLIENT_ID</code> and{' '}
              <code className="text-amber-100">SPOTIFY_CLIENT_SECRET</code> to <code className="text-amber-100">.env</code>,
              add <code className="text-[#1ED760]">{platformStatus.spotify.callbackUrl}</code> as the Redirect URI in your
              Spotify Developer Dashboard, then restart the server.
            </p>
            <details className="text-[11px] text-slate-400">
              <summary className="cursor-pointer text-slate-300 hover:text-white select-none">
                Why 127.0.0.1 instead of localhost?
              </summary>
              <p className="mt-1.5 pl-3 border-l border-white/15 leading-relaxed">
                Spotify OAuth rejects <code className="text-slate-200">localhost</code> redirect URIs and requires explicit
                loopback <code className="text-slate-200">127.0.0.1</code>. Note: Spotify Web Playback SDK also requires
                Spotify Premium and DRM prevents raw audio from entering Web Audio FFT — use{' '}
                <strong className="text-slate-200">Listen to Browser Tab</strong> below for live FFT audio capture, or{' '}
                <strong className="text-slate-200">Apple Music Previews</strong> for direct in-app playback.
              </p>
            </details>
          </div>
        )}

        {/* Connected Spotify Live Now Playing Strip */}
        {platformStatus?.spotify.connected && (
          <div className="pt-4 border-t border-white/12 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              {spotifyNowPlaying?.track && (
                <SpotifyArtwork
                  src={spotifyNowPlaying.track.artworkUrl}
                  alt={spotifyNowPlaying.track.title}
                  sizeClass="w-12 h-12"
                  href={spotifyNowPlaying.track.externalUrl}
                />
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <p
                    title={spotifyNowPlaying?.track?.title}
                    className="text-sm font-semibold text-white truncate"
                  >
                    {spotifyNowPlaying?.active && spotifyNowPlaying.track
                      ? spotifyNowPlaying.track.title
                      : `Connected as ${platformStatus.spotify.profile?.displayName ?? 'Spotify User'}`}
                  </p>
                  {spotifyNowPlaying?.track?.explicit && <SpotifyExplicitBadge />}
                </div>
                <p
                  title={spotifyNowPlaying?.track?.artist}
                  className="text-xs text-slate-300 truncate mt-0.5"
                >
                  {spotifyNowPlaying?.active && spotifyNowPlaying.track
                    ? `${spotifyNowPlaying.track.mediaType === 'episode' ? spotifyNowPlaying.track.showName || spotifyNowPlaying.track.artist : spotifyNowPlaying.track.artist}${spotifyNowPlaying.deviceName ? ` · ${spotifyNowPlaying.deviceName}` : ''}`
                    : 'Start playing on Spotify (desktop, mobile, or web) and your visualizer follows automatically.'}
                </p>
                {spotifyNowPlaying?.active && spotifyNowPlaying.track && (
                  <div className="mt-1.5">
                    <SpotifyActionLink
                      href={spotifyNowPlaying.track.externalUrl}
                      label="LISTEN ON SPOTIFY"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onRefreshSpotify}
                aria-label="Refresh Spotify"
                className="p-2 rounded-sm border border-white/20 text-white hover:bg-white/10 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={Boolean(spotifyNowPlaying?.restrictions?.skippingPrev)}
                onClick={() => onSpotifyControl('previous')}
                aria-label="Spotify previous"
                title={
                  spotifyNowPlaying?.restrictions?.skippingPrev
                    ? 'Previous track is restricted on Spotify Free'
                    : 'Previous'
                }
                className="p-2 rounded-sm border border-white/20 text-white hover:bg-white/10 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onSpotifyControl(spotifyNowPlaying?.isPlaying ? 'pause' : 'play')}
                aria-label="Spotify play or pause"
                className="p-2 rounded-sm border border-white/20 text-white hover:bg-white/10 cursor-pointer"
              >
                {spotifyNowPlaying?.isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                disabled={Boolean(spotifyNowPlaying?.restrictions?.skippingNext)}
                onClick={() => onSpotifyControl('next')}
                aria-label="Spotify next"
                title={
                  spotifyNowPlaying?.restrictions?.skippingNext
                    ? 'Next track is restricted on Spotify Free'
                    : 'Next'
                }
                className="p-2 rounded-sm border border-white/20 text-white hover:bg-white/10 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onSyncSpotifyVisualizer}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-sm bg-[#1ED760] hover:brightness-110 text-[#191414] cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Visualize</span>
              </button>
            </div>
          </div>
        )}

        {/* Dedicated Spotify Catalog Search Shelf (Max 20 items + End-of-Shelf OPEN SPOTIFY Link) */}
        <div className="pt-4 border-t border-white/12 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div>
              <p className="text-sm font-semibold text-white">Search Spotify</p>
              <p className="text-xs text-slate-400">
                Find tracks on Spotify to play or queue with full Spotify attribution.
              </p>
            </div>
            <form onSubmit={handleSpotifyDirectorySearch} className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-3.5 h-3.5 text-[#1ED760] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={spotifySearchQuery}
                  onChange={(e) => setSpotifySearchQuery(e.target.value)}
                  placeholder="Search song or artist on Spotify..."
                  aria-label="Search Spotify directory"
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-black/60 border border-white/20 rounded-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-[#1ED760]"
                />
              </div>
              <button
                type="submit"
                disabled={searchingSpotifyDir || !spotifySearchQuery.trim()}
                className="min-h-[32px] px-3.5 py-1.5 text-xs font-bold rounded-sm bg-[#1ED760] hover:brightness-110 text-[#191414] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {searchingSpotifyDir ? 'Searching...' : 'Search'}
              </button>
            </form>
          </div>

          {spotifyDirError && (
            <p className="text-xs text-amber-300 bg-amber-950/30 border border-amber-500/25 px-3 py-1.5 rounded-sm">
              {spotifyDirError}
            </p>
          )}

          {spotifySearchResults.length > 0 && (
            <div className="border border-white/12 rounded-sm bg-black/45 overflow-hidden">
              <div className="divide-y divide-white/8 max-h-72 overflow-y-auto retro-scroll">
                {spotifySearchResults.slice(0, 20).map((track) => (
                  <div
                    key={track.id}
                    className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-white/[0.04]"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <SpotifyArtwork
                        src={track.artworkUrl}
                        alt={track.title}
                        sizeClass="w-10 h-10"
                        href={track.externalUrl}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <p title={track.title} className="text-xs font-semibold text-white truncate">
                            {track.title}
                          </p>
                          {track.explicit && <SpotifyExplicitBadge />}
                        </div>
                        <p
                          title={`${track.artist}${track.album ? ` — ${track.album}` : ''}`}
                          className="text-[11px] text-slate-300 truncate mt-0.5"
                        >
                          {track.artist}
                          {track.album ? ` · ${track.album}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <SpotifyActionLink
                        href={track.externalUrl}
                        label="LISTEN ON SPOTIFY"
                        className="hidden md:inline-flex"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          onAddTrackToQueue(track);
                          onPlayTrack(track);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold rounded-sm bg-[#1ED760] hover:brightness-110 text-[#191414] cursor-pointer whitespace-nowrap"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>Play</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onAddTrackToQueue(track);
                          onNotify(`Added "${track.title}" to playlist.`);
                        }}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-sm border border-white/20 text-white hover:bg-white/10 cursor-pointer whitespace-nowrap"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="px-3 py-2.5 border-t border-white/10 bg-[#191414] flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">
                  Showing {Math.min(20, spotifySearchResults.length)} Spotify results
                </span>
                <SpotifyActionLink
                  href={`https://open.spotify.com/search/${encodeURIComponent(spotifySearchQuery.trim())}`}
                  label="OPEN SPOTIFY"
                />
              </div>
            </div>
          )}
        </div>

        {/* Dedicated Full-Width Spotify Playlists Shelf (Max 20 items + End-of-Shelf OPEN SPOTIFY Link) */}
        {platformStatus?.spotify.connected && (
          <div className="pt-4 border-t border-white/12 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-white">
                  Your Spotify Playlists
                  {spotifyWebPlayerReady && (
                    <span className="ml-2 text-xs font-normal text-[#1ED760]">
                      &middot; Web Playback ready
                    </span>
                  )}
                </p>
                <p className="text-xs text-slate-400">
                  Up to 20 playlists from your Spotify library.
                </p>
              </div>
              {onRefreshSpotifyPlaylists && (
                <button
                  type="button"
                  disabled={loadingSpotifyPlaylists}
                  onClick={onRefreshSpotifyPlaylists}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-sm border border-white/20 text-white hover:bg-white/10 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingSpotifyPlaylists ? 'animate-spin' : ''}`} />
                  <span>{loadingSpotifyPlaylists ? 'Loading...' : 'Refresh'}</span>
                </button>
              )}
            </div>

            {spotifyPlaylists.length > 0 ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto retro-scroll pr-1">
                  {spotifyPlaylists.slice(0, 20).map((pl) => {
                    const busy = importingPlaylistId === pl.id;
                    return (
                      <div
                        key={pl.id}
                        className="flex items-center justify-between gap-3 p-2.5 rounded-sm bg-black/45 border border-white/12"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <SpotifyArtwork
                            src={pl.artworkUrl}
                            alt={pl.name}
                            sizeClass="w-10 h-10"
                            href={pl.externalUrl}
                          />
                          <div className="min-w-0 flex-1">
                            <p title={pl.name} className="text-xs font-semibold text-white truncate">
                              {pl.name}
                            </p>
                            <p title={`${pl.trackCount} tracks · ${pl.owner}`} className="text-[11px] text-slate-400 truncate mt-0.5">
                              {pl.trackCount} tracks &middot; {pl.owner}
                            </p>
                            <div className="mt-1">
                              <SpotifyActionLink href={pl.externalUrl} label="OPEN SPOTIFY" className="text-[10px]" />
                            </div>
                          </div>
                        </div>
                        {onImportSpotifyPlaylist && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onImportSpotifyPlaylist(pl)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold rounded-sm bg-[#1ED760] hover:brightness-110 text-[#191414] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            <span>{busy ? 'Loading...' : 'Play'}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-400">
                    Showing {Math.min(20, spotifyPlaylists.length)} Spotify playlists
                  </span>
                  <SpotifyActionLink
                    href="https://open.spotify.com/collection/playlists"
                    label="OPEN SPOTIFY"
                  />
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                {loadingSpotifyPlaylists
                  ? 'Loading your Spotify playlists...'
                  : 'Click Refresh to load your Spotify playlists.'}
              </p>
            )}
          </div>
        )}

        {/* Collapsible Spotify Redirect URI Helper */}
        {platformStatus && (
          <div className="pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={() => setShowDevSetup((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              <span>Developer OAuth Redirect URI</span>
              {showDevSetup ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {showDevSetup && (
              <div className="mt-3 space-y-1.5 text-xs text-slate-400">
                <p className="text-white font-medium">Spotify Redirect URI</p>
                <p>
                  Add this exact URI in Spotify Developer Dashboard &rarr; Settings &rarr; Redirect URIs and click Save
                  {!platformStatus.spotify.configured ? ' (and set SPOTIFY_CLIENT_ID & SPOTIFY_CLIENT_SECRET)' : ''}:
                </p>
                <div className="flex items-center gap-2 bg-black/60 border border-white/15 rounded-xs px-2.5 py-1.5">
                  <code className="font-mono-tabular text-[11px] text-slate-200 truncate flex-1">
                    {platformStatus.spotify.callbackUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText('spotify-cb', platformStatus.spotify.callbackUrl)}
                    className="text-slate-300 hover:text-white cursor-pointer shrink-0"
                    aria-label="Copy Spotify callback URL"
                  >
                    {copiedKey === 'spotify-cb' ? (
                      <Check className="w-3.5 h-3.5 text-[#1ED760]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>


      {/* 2. Listen from Any Browser Tab or Line-In Audio Input */}
      <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5 sm:p-6 space-y-4`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <h2 className="font-display text-base font-bold text-white">
              Listen from Any Music App
            </h2>
            <p className="text-sm text-slate-300 max-w-xl">
              {inDiscord
                ? 'Screen/tab capture is restricted inside Discord Activities — use the Music button in the player bar to search, paste links, or open local audio files directly without affecting your Discord mic.'
                : 'Play music in another browser tab (Spotify Web, YouTube, Apple Music, SoundCloud) and capture real-time FFT audio echo-free without affecting your microphone.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {isCapturing ? (
              <button
                type="button"
                onClick={onStopCapture}
                className="min-h-[44px] px-5 py-2.5 text-sm font-semibold rounded-sm bg-red-600 hover:bg-red-500 text-white cursor-pointer whitespace-nowrap"
              >
                Stop Listening
              </button>
            ) : (
              <>
                {!inDiscord && (
                  <button
                    type="button"
                    onClick={onStartTabCapture}
                    className={`min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-sm cursor-pointer whitespace-nowrap ${skin.accentBgClass}`}
                  >
                    <MonitorSpeaker className="w-4 h-4" aria-hidden="true" />
                    <span>Listen to Browser Tab</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onStartMicCapture({
                      deviceId: selectedInputId || undefined,
                      protectVoiceMic,
                    })
                  }
                  className={`min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                >
                  <Mic className="w-4 h-4" aria-hidden="true" />
                  <span>Use Line-In / Mic</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="pt-3 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-400">
          <div className="flex items-center gap-2 min-w-0">
            <label htmlFor={inputSelectId} className="whitespace-nowrap text-slate-300">
              Input device:
            </label>
            <select
              id={inputSelectId}
              value={selectedInputId}
              onChange={(e) => setSelectedInputId(e.target.value)}
              className="max-w-xs px-2.5 py-1.5 bg-black/55 border border-white/15 rounded-sm text-slate-200 text-xs"
            >
              <option value="">Default input device</option>
              {audioInputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>

          <label htmlFor={protectCheckboxId} className="inline-flex items-center gap-2 cursor-pointer text-slate-300">
            <input
              id={protectCheckboxId}
              type="checkbox"
              checked={protectVoiceMic}
              onChange={(e) => setProtectVoiceMic(e.target.checked)}
              className="rounded-xs accent-sky-400"
            />
            <span>Preserve echo cancellation (protects Discord VC mic)</span>
          </label>
        </div>
      </section>

      {/* 3. Paste a Song/Playlist Link OR Open Local Music Files */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
        <section className={`md:col-span-7 border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5`}>
          <h2 className="font-display text-base font-bold text-white">Paste a Song or Playlist Link</h2>
          <p className="mt-1 text-xs text-slate-400">
            Paste a Spotify playlist/album, Apple Music album, YouTube playlist, or SoundCloud link to queue and play.
          </p>

          <form onSubmit={handleResolveLink} className="mt-3.5 flex gap-2">
            <div className="relative flex-1">
              <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                placeholder="Paste a song or playlist link..."
                aria-label="Song or playlist URL"
                className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm bg-black/50 border border-white/15 rounded-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-white/40"
              />
            </div>
            <button
              type="submit"
              disabled={resolvingLink}
              className={`min-h-[42px] px-4 py-2 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap shrink-0 ${skin.accentBgClass} disabled:opacity-60`}
            >
              {resolvingLink ? 'Loading...' : 'Load'}
            </button>
          </form>

          {linkError && <p className="mt-2.5 text-xs text-red-400">{linkError}</p>}

          {resolvedLink && (
            <div className="mt-4 pt-4 border-t border-white/10 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {resolvedLink.artworkUrl && (
                    <img
                      src={resolvedLink.artworkUrl}
                      alt={resolvedLink.title}
                      width={40}
                      height={40}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-xs object-cover shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white truncate">{resolvedLink.title}</p>
                    <p className="text-xs text-slate-400 truncate">{resolvedLink.artist}</p>
                  </div>
                </div>
                <a
                  href={resolvedLink.externalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white shrink-0"
                >
                  <span>Open</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              {resolvedLink.embedUrl && (
                <div className="rounded-sm overflow-hidden border border-white/10 bg-black">
                  <iframe
                    src={resolvedLink.embedUrl}
                    title={resolvedLink.title}
                    className="w-full h-[152px]"
                    allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
                    loading="lazy"
                  />
                </div>
              )}
            </div>
          )}
        </section>

        <section className={`md:col-span-5 border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5 flex flex-col justify-between`}>
          <div>
            <h2 className="font-display text-base font-bold text-white">Open Music Files</h2>
            <p className="mt-1 text-xs text-slate-400">
              Play MP3, WAV, FLAC, or M4A tracks saved on your device — works offline too.
            </p>
          </div>

          <label className="mt-4 flex items-center justify-center gap-2.5 min-h-[54px] border border-dashed border-white/20 hover:border-white/40 bg-black/30 rounded-sm px-4 py-3 text-center cursor-pointer transition-colors">
            <Upload className="w-4 h-4 text-slate-300 shrink-0" />
            <span className="text-sm font-medium text-slate-200">Choose Audio Files</span>
            <input
              type="file"
              accept="audio/*"
              multiple
              className="sr-only"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onUploadFiles(e.target.files);
                  e.target.value = '';
                }
              }}
            />
          </label>
        </section>
      </div>
    </div>
  );
}
