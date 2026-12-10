import { useState, type FormEvent } from 'react';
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
import type { PlayerSkinConfig } from '../lib/skins';
import type {
  AudioInputKind,
  PlatformStatusResponse,
  ResolvedLink,
  SpotifyNowPlaying,
  SpotifyPlaylistSummary,
  Track,
} from '../types/player';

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
  inputKind: AudioInputKind;
  onStartTabCapture: () => void;
  onStartMicCapture: () => void;
  onStopCapture: () => void;
  onConnectOAuth: (provider: 'spotify' | 'soundcloud') => void;
  onDisconnectOAuth: (provider: 'spotify' | 'soundcloud') => void;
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
  inputKind,
  onStartTabCapture,
  onStartMicCapture,
  onStopCapture,
  onConnectOAuth,
  onDisconnectOAuth,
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

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      onNotify('Could not copy automatically. Please select and copy the link manually.');
    }
  };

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
        setLinkError(data.error || 'Could not load that link. Try a song or playlist link from Spotify, Apple Music, SoundCloud, or YouTube.');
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

  // Apple Music Live Search Tab
  if (activeTab === 'catalog') {
    const quickQueries = ['Daft Punk', 'The Chemical Brothers', 'Massive Attack', 'Aphex Twin', 'Air', 'Portishead'];

    return (
      <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5 sm:p-6`}>
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-white/10">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Apple Music Search</h2>
            <p className="mt-1 text-sm text-slate-400">
              Search any song or artist and play it straight into the visualizer.
            </p>
          </div>
          <form onSubmit={handleCatalogSearch} className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
                placeholder="Search artist or song..."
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
            No songs found for "{catalogQuery}". Try another artist or title.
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

  // Simplified, Everyday-User Platforms View
  const needsOAuthSetup =
    platformStatus && (!platformStatus.spotify.configured || !platformStatus.soundcloud.configured);

  return (
    <div className="max-w-4xl mx-auto w-full space-y-5">
      {/* 1. Primary Simple Action: Listen from Any Music App */}
      <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-6`}>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <h2 className="font-display text-xl font-bold text-white">
              Listen from Any Music App
            </h2>
            <p className="text-sm text-slate-300 max-w-xl">
              Play your music in another tab and connect it in one click. Works with Spotify, Apple Music, SoundCloud, YouTube Music, Tidal, Amazon Music, and Bandcamp.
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
                <button
                  type="button"
                  onClick={onStartTabCapture}
                  className={`min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-sm cursor-pointer whitespace-nowrap ${skin.accentBgClass}`}
                >
                  <MonitorSpeaker className="w-4 h-4" />
                  <span>Listen to Browser Tab</span>
                </button>
                <button
                  type="button"
                  onClick={onStartMicCapture}
                  className={`min-h-[44px] inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                >
                  <Mic className="w-4 h-4" />
                  <span>Use Microphone</span>
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* 2. Two Everyday Options: Paste a Song Link OR Open Local Music Files */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
        <section className={`md:col-span-7 border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5`}>
          <h3 className="font-display text-base font-bold text-white">Paste a Song or Playlist Link</h3>
          <p className="mt-1 text-xs text-slate-400">
            Paste a Spotify playlist/album, Apple Music album, YouTube playlist, or any song link to queue and play automatically.
          </p>

          <form onSubmit={handleResolveLink} className="mt-3.5 flex gap-2">
            <div className="relative flex-1">
              <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="url"
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                placeholder="Paste a song or playlist link..."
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
            <h3 className="font-display text-base font-bold text-white">Open Music Files</h3>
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

      {/* 3. Optional Account Sign-In (Quiet & Uncluttered) */}
      <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5 space-y-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-white">Connect Accounts</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Optionally link Spotify or SoundCloud to sync your currently playing track.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {platformStatus?.spotify.connected ? (
              <button
                type="button"
                onClick={() => onDisconnectOAuth('spotify')}
                className={`min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                Disconnect Spotify
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onConnectOAuth('spotify')}
                className={`min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                Connect Spotify
              </button>
            )}

            {platformStatus?.soundcloud.connected ? (
              <button
                type="button"
                onClick={() => onDisconnectOAuth('soundcloud')}
                className={`min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                Disconnect SoundCloud
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onConnectOAuth('soundcloud')}
                className={`min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                Connect SoundCloud
              </button>
            )}
          </div>
        </div>

        {/* Connected Spotify Live Now Playing Strip */}
        {platformStatus?.spotify.connected && (
          <div className="pt-4 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              {spotifyNowPlaying?.track?.artworkUrl && (
                <img
                  src={spotifyNowPlaying.track.artworkUrl}
                  alt={spotifyNowPlaying.track.title}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-xs object-cover shrink-0"
                />
              )}
              <div className="min-w-0">
                <p className="text-sm font-medium text-white truncate">
                  {spotifyNowPlaying?.active && spotifyNowPlaying.track
                    ? spotifyNowPlaying.track.title
                    : `Connected as ${platformStatus.spotify.profile?.displayName ?? 'Spotify User'}`}
                </p>
                <p className="text-xs text-slate-400 truncate">
                  {spotifyNowPlaying?.active && spotifyNowPlaying.track
                    ? `${spotifyNowPlaying.track.artist} · Auto-synced${spotifyNowPlaying.deviceName ? ` (${spotifyNowPlaying.deviceName})` : ''}`
                    : 'Auto-sync active — start playing on Spotify (PC, phone, or web) and it follows automatically'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onRefreshSpotify}
                aria-label="Refresh Spotify"
                className={`p-2 rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onSpotifyControl('previous')}
                aria-label="Spotify previous"
                className={`p-2 rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onSpotifyControl(spotifyNowPlaying?.isPlaying ? 'pause' : 'play')}
                aria-label="Spotify play or pause"
                className={`p-2 rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                {spotifyNowPlaying?.isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => onSpotifyControl('next')}
                aria-label="Spotify next"
                className={`p-2 rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onSyncSpotifyVisualizer}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-sm cursor-pointer ${skin.accentBgClass}`}
              >
                <Radio className="w-3.5 h-3.5" />
                <span>Visualize</span>
              </button>
            </div>
          </div>
        )}

        {/* Direct Spotify Directory Search */}
        <div className="pt-4 border-t border-white/10 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold text-white">Search Spotify Directory</p>
              <p className="text-[11px] text-slate-400">
                Find any song on Spotify and add or play it straight in the visualizer — no files needed.
              </p>
            </div>
            <form onSubmit={handleSpotifyDirectorySearch} className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={spotifySearchQuery}
                  onChange={(e) => setSpotifySearchQuery(e.target.value)}
                  placeholder="Search song or artist on Spotify..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-black/50 border border-white/15 rounded-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400/60"
                />
              </div>
              <button
                type="submit"
                disabled={searchingSpotifyDir || !spotifySearchQuery.trim()}
                className={`min-h-[32px] px-3 py-1.5 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${skin.accentBgClass}`}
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
            <div className="divide-y divide-white/8 border border-white/10 rounded-sm bg-black/40 max-h-64 overflow-y-auto retro-scroll">
              {spotifySearchResults.map((track) => (
                <div
                  key={track.id}
                  className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-white/[0.03]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {track.artworkUrl ? (
                      <img
                        src={track.artworkUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="w-9 h-9 rounded-xs object-cover shrink-0 bg-slate-900"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-xs bg-slate-800 flex items-center justify-center shrink-0">
                        <Disc3 className="w-4 h-4 text-slate-500" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-100 truncate">{track.title}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {track.artist}
                        {track.album ? ` · ${track.album}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onAddTrackToQueue(track);
                        onPlayTrack(track);
                      }}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap ${skin.accentBgClass}`}
                    >
                      <Play className="w-3 h-3" />
                      <span>Play</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onAddTrackToQueue(track);
                        onNotify(`Added "${track.title}" from Spotify to playlist.`);
                      }}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                    >
                      Add
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Connected Spotify User Playlists Importer */}
        {platformStatus?.spotify.connected && (
          <div className="pt-4 border-t border-white/10 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-white">
                  Your Spotify Playlists
                  {spotifyWebPlayerReady && (
                    <span className="ml-2 text-[11px] font-normal text-emerald-400">
                      · Full-track Spotify Web Player ready
                    </span>
                  )}
                </p>
                <p className="text-[11px] text-slate-400">
                  Import any playlist straight into the queue and start playing.
                </p>
              </div>
              {onRefreshSpotifyPlaylists && (
                <button
                  type="button"
                  disabled={loadingSpotifyPlaylists}
                  onClick={onRefreshSpotifyPlaylists}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer disabled:opacity-50 ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingSpotifyPlaylists ? 'animate-spin' : ''}`} />
                  <span>{loadingSpotifyPlaylists ? 'Loading...' : 'Refresh'}</span>
                </button>
              )}
            </div>

            {spotifyPlaylists.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto retro-scroll pr-1">
                {spotifyPlaylists.map((pl) => {
                  const busy = importingPlaylistId === pl.id;
                  return (
                    <div
                      key={pl.id}
                      className="flex items-center justify-between gap-2.5 p-2 rounded-sm bg-black/40 border border-white/10"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {pl.artworkUrl ? (
                          <img
                            src={pl.artworkUrl}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="w-9 h-9 rounded-xs object-cover shrink-0 bg-slate-900"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-xs bg-slate-800 flex items-center justify-center shrink-0">
                            <Disc3 className="w-4 h-4 text-slate-500" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-slate-100 truncate">{pl.name}</p>
                          <p className="text-[11px] text-slate-400 truncate">
                            {pl.trackCount} tracks · {pl.owner}
                          </p>
                        </div>
                      </div>
                      {onImportSpotifyPlaylist && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onImportSpotifyPlaylist(pl)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${skin.accentBgClass}`}
                        >
                          <Play className="w-3 h-3" />
                          <span>{busy ? 'Loading...' : 'Play'}</span>
                        </button>
                      )}
                    </div>
                  );
                })}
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

        {/* Collapsible Redirect URI helper (hidden by default so average users stay uncluttered) */}
        {platformStatus && (
          <div className="pt-2 border-t border-white/8">
            <button
              type="button"
              onClick={() => setShowDevSetup((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <span>OAuth Redirect URIs &amp; Setup</span>
              {showDevSetup ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {showDevSetup && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-slate-400">
                <div className="space-y-1.5">
                  <p className="text-slate-200 font-medium">Spotify Redirect URI</p>
                  <p>
                    Add this exact URI in Spotify Developer Dashboard &rarr; Settings &rarr; Redirect URIs and click Save
                    {!platformStatus.spotify.configured ? ' (and set SPOTIFY_CLIENT_ID & SPOTIFY_CLIENT_SECRET)' : ''}:
                  </p>
                  <div className="flex items-center gap-2 bg-black/45 border border-white/10 rounded-xs px-2.5 py-1.5">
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
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <p className="text-slate-200 font-medium">SoundCloud Redirect URI</p>
                  <p>
                    Add this exact URI in SoundCloud App Settings
                    {!platformStatus.soundcloud.configured ? ' (and set SOUNDCLOUD_CLIENT_ID & SOUNDCLOUD_CLIENT_SECRET)' : ''}:
                  </p>
                  <div className="flex items-center gap-2 bg-black/45 border border-white/10 rounded-xs px-2.5 py-1.5">
                    <code className="font-mono-tabular text-[11px] text-slate-200 truncate flex-1">
                      {platformStatus.soundcloud.callbackUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyText('sc-cb', platformStatus.soundcloud.callbackUrl)}
                      className="text-slate-300 hover:text-white cursor-pointer shrink-0"
                      aria-label="Copy SoundCloud callback URL"
                    >
                      {copiedKey === 'sc-cb' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
