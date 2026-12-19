import { useId, useState, type FormEvent } from 'react';
import { Copy, Disc3, FolderOpen, Link2, Music, Play, Plus, Radio, RefreshCw, Search, X } from 'lucide-react';
import type { PlayerSkinConfig } from '../lib/skins';
import type {
  PlatformStatusResponse,
  ResolvedLink,
  SpotifyNowPlaying,
  SpotifyPlaylistSummary,
  Track,
} from '../types/player';

interface MusicPickerDrawerProps {
  skin: PlayerSkinConfig;
  inDiscord?: boolean;
  sessionToken?: string | null;
  platformStatus?: PlatformStatusResponse | null;
  spotifyNowPlaying?: SpotifyNowPlaying | null;
  spotifyPlaylists?: SpotifyPlaylistSummary[];
  loadingSpotifyPlaylists?: boolean;
  importingPlaylistId?: string | null;
  onConnectSpotify?: () => void;
  onDisconnectSpotify?: () => void;
  onRefreshSpotify?: () => void;
  onRefreshSpotifyPlaylists?: () => void;
  onImportSpotifyPlaylist?: (playlist: SpotifyPlaylistSummary) => void;
  onSyncSpotifyVisualizer?: () => void;
  onPlayTrack: (track: Track) => void;
  onAddTrackToQueue: (track: Track) => void;
  onImportTrackList: (tracks: Track[], playlistName?: string) => void;
  onUploadFiles: (files: FileList) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

type PickerTab = 'search' | 'spotify' | 'link' | 'files';

export function MusicPickerDrawer({
  skin,
  inDiscord = false,
  sessionToken,
  platformStatus,
  spotifyNowPlaying,
  spotifyPlaylists = [],
  loadingSpotifyPlaylists = false,
  importingPlaylistId = null,
  onConnectSpotify,
  onDisconnectSpotify,
  onRefreshSpotify,
  onRefreshSpotifyPlaylists,
  onImportSpotifyPlaylist,
  onSyncSpotifyVisualizer,
  onPlayTrack,
  onAddTrackToQueue,
  onImportTrackList,
  onUploadFiles,
  onNotify,
  onClose,
}: MusicPickerDrawerProps) {
  const [tab, setTab] = useState<PickerTab>('search');
  const spotifyConfigured = Boolean(platformStatus?.spotify.configured);
  const spotifyConnected = Boolean(platformStatus?.spotify.connected);
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Track[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [linkUrl, setLinkUrl] = useState('');
  const [resolvingLink, setResolvingLink] = useState(false);

  const searchInputId = useId();
  const linkInputId = useId();
  const fileInputId = useId();

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setStatusMessage(null);

    try {
      const headers: Record<string, string> = {};
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;

      const [appleResp, spotifyResp] = await Promise.all([
        fetch(`/api/catalog/search?q=${encodeURIComponent(q)}`),
        spotifyConfigured
          ? fetch(`/api/spotify/search?q=${encodeURIComponent(q)}`, { headers }).catch(() => null)
          : Promise.resolve(null),
      ]);

      const merged: Track[] = [];
      const seen = new Set<string>();

      if (spotifyResp && spotifyResp.ok) {
        const spData = (await spotifyResp.json()) as { tracks?: Track[] };
        for (const t of spData.tracks ?? []) {
          const key = `${t.title.toLowerCase()}::${t.artist.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            merged.push(t);
          }
        }
      }

      if (appleResp.ok) {
        const apData = (await appleResp.json()) as {
          tracks?: Array<{
            id: string;
            title: string;
            artist: string;
            album?: string;
            durationSec: number;
            artworkUrl?: string;
            previewUrl: string;
            externalUrl?: string;
          }>;
        };
        for (const t of apData.tracks ?? []) {
          if (!t.previewUrl) continue;
          const key = `${t.title.toLowerCase()}::${t.artist.toLowerCase()}`;
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push({
            id: t.id,
            title: t.title,
            artist: t.artist,
            album: t.album,
            durationSec: t.durationSec || 30,
            platform: 'apple-music',
            artworkUrl: t.artworkUrl,
            audioUrl: `/api/audio-proxy?url=${encodeURIComponent(t.previewUrl)}`,
            externalUrl: t.externalUrl,
          });
        }
      }

      setResults(merged);
      setStatusMessage(
        merged.length === 0
          ? `No playable tracks found for "${q}".`
          : `Found ${merged.length} playable tracks.`,
      );
    } catch {
      setStatusMessage('Could not search music right now.');
    } finally {
      setSearching(false);
    }
  };

  const handleResolveLink = async (e: FormEvent) => {
    e.preventDefault();
    const url = linkUrl.trim();
    if (!url) return;
    setResolvingLink(true);
    setStatusMessage(null);

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      const resp = await fetch('/api/resolve-link', {
        method: 'POST',
        headers,
        body: JSON.stringify({ url }),
      });
      const data = (await resp.json()) as { resolved?: ResolvedLink; error?: string };
      const resolved = data.resolved;
      if (!resp.ok || !resolved) {
        setStatusMessage(data.error || 'Could not load that song or playlist link.');
        return;
      }

      if (resolved.playlistTracks && resolved.playlistTracks.length > 0) {
        onImportTrackList(resolved.playlistTracks, resolved.title);
        setLinkUrl('');
        setStatusMessage(`Loaded ${resolved.playlistTracks.length} tracks from "${resolved.title}".`);
        return;
      }

      onPlayTrack({
        id: `link-${Date.now().toString(36)}`,
        title: resolved.title,
        artist: resolved.artist,
        durationSec: 30,
        platform: resolved.platform,
        artworkUrl: resolved.artworkUrl,
        audioUrl: resolved.previewUrl ? `/api/audio-proxy?url=${encodeURIComponent(resolved.previewUrl)}` : undefined,
        externalUrl: resolved.externalUrl,
        embedUrl: resolved.embedUrl,
      });
      setLinkUrl('');
      setStatusMessage(`Loading "${resolved.title}"...`);
    } catch {
      setStatusMessage('Unable to resolve that link right now.');
    } finally {
      setResolvingLink(false);
    }
  };

  return (
    <section
      aria-label="Play music inside player"
      className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-md p-3.5 sm:p-4 space-y-3`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Music className={`w-4 h-4 shrink-0 ${skin.accentTextClass}`} aria-hidden="true" />
          <h2 className="font-display text-sm font-bold text-white truncate">Play Music Directly</h2>
          <span className="hidden sm:inline text-[11px] text-slate-400">
            {inDiscord ? 'Plays directly in Activity · never touches your mic' : 'Direct playback · no mic capture needed'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div role="toolbar" aria-label="Music source mode" className="flex items-center gap-1">
            <div role="group" aria-label="Music source" className="flex items-center gap-1">
              {(
                [
                  { id: 'search', label: 'Search Songs' },
                  { id: 'spotify', label: spotifyConnected ? 'Spotify ✓' : 'Spotify' },
                  { id: 'link', label: 'Paste Link' },
                  { id: 'files', label: 'Local Files' },
                ] as const
              ).map((item) => {
                const pressed = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={pressed}
                    onClick={() => setTab(item.id)}
                    className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${
                      pressed ? `${skin.accentBgClass} font-semibold` : `${skin.buttonBg} ${skin.buttonText} bevel-btn`
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close music picker"
            className="min-h-[32px] min-w-[32px] flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {tab === 'search' && (
        <div className="space-y-2.5">
          <search>
            <form onSubmit={handleSearch} className="flex items-center gap-2">
              <label htmlFor={searchInputId} className="sr-only">
                Search song or artist
              </label>
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  id={searchInputId}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search any song or artist to play in VC..."
                  className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs sm:text-sm bg-black/55 border border-white/15 rounded-sm text-white placeholder:text-slate-500"
                />
              </div>
              <button
                type="submit"
                disabled={searching || !query.trim()}
                className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${skin.accentBgClass}`}
              >
                {searching ? 'Searching...' : 'Search'}
              </button>
            </form>
          </search>

          {results.length > 0 && (
            <ul className="divide-y divide-white/8 border border-white/10 rounded-sm bg-black/45 max-h-52 overflow-y-auto retro-scroll">
              {results.map((track) => (
                <li key={track.id} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-white/[0.03]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {track.artworkUrl ? (
                      <img
                        src={track.artworkUrl}
                        alt=""
                        width={32}
                        height={32}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="w-8 h-8 rounded-xs object-cover shrink-0 bg-slate-900"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-xs bg-slate-800 flex items-center justify-center shrink-0">
                        <Music className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-white truncate">{track.title}</p>
                      <p className="text-[11px] text-slate-400 truncate">{track.artist}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPlayTrack(track)}
                      aria-label={`Play ${track.title} by ${track.artist}`}
                      className={`inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 text-xs font-semibold rounded-sm cursor-pointer ${skin.accentBgClass}`}
                    >
                      <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                      <span>Play</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onAddTrackToQueue(track);
                        onNotify(`Queued "${track.title}".`);
                      }}
                      aria-label={`Queue ${track.title} by ${track.artist}`}
                      className={`inline-flex items-center gap-1 min-h-[30px] px-2 py-1 text-xs font-medium rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                    >
                      <Plus className="w-3 h-3" aria-hidden="true" />
                      <span>Queue</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {tab === 'spotify' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border border-white/10 bg-black/40 rounded-sm p-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">
                {spotifyConnected
                  ? `Connected as ${platformStatus?.spotify.profile?.displayName ?? 'Spotify User'}`
                  : 'Connect your Spotify Account'}
              </p>
              <p className="text-[11px] text-slate-400">
                {spotifyConnected
                  ? 'Import your playlists or sync the visualizer with your live Spotify track.'
                  : inDiscord
                    ? 'Opens Spotify login in your browser and connects automatically back inside Discord.'
                    : 'Sign in with Spotify to load your personal playlists and live playback.'}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {spotifyConnected ? (
                <>
                  {onRefreshSpotify && (
                    <button
                      type="button"
                      onClick={onRefreshSpotify}
                      aria-label="Refresh Spotify status"
                      className={`min-h-[32px] px-2.5 py-1 text-xs rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                    >
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                  {onSyncSpotifyVisualizer && spotifyNowPlaying?.active && (
                    <button
                      type="button"
                      onClick={onSyncSpotifyVisualizer}
                      className={`inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-sm cursor-pointer ${skin.accentBgClass}`}
                    >
                      <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Sync Playing</span>
                    </button>
                  )}
                  {onDisconnectSpotify && (
                    <button
                      type="button"
                      onClick={onDisconnectSpotify}
                      className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                    >
                      Disconnect
                    </button>
                  )}
                </>
              ) : (
                onConnectSpotify && (
                  <button
                    type="button"
                    onClick={onConnectSpotify}
                    className={`min-h-[34px] px-3 py-1.5 text-xs font-semibold rounded-sm cursor-pointer ${skin.accentBgClass}`}
                  >
                    Connect Spotify
                  </button>
                )
              )}
            </div>
          </div>

          {platformStatus && !spotifyConfigured && (
            <div className="border border-amber-500/30 bg-amber-950/25 rounded-sm p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-amber-100">
              <span>
                Add <code>SPOTIFY_CLIENT_ID</code> &amp; <code>SPOTIFY_CLIENT_SECRET</code> to <code>.env</code> and register{' '}
                <code className="text-emerald-300">{platformStatus.spotify.callbackUrl}</code>.
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(platformStatus.spotify.callbackUrl);
                  onNotify(`Copied Redirect URI: ${platformStatus.spotify.callbackUrl}`);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-sm cursor-pointer shrink-0 ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                <Copy className="w-3 h-3" aria-hidden="true" />
                <span>Copy URI</span>
              </button>
            </div>
          )}

          {spotifyConnected && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-300">Your Spotify Playlists</p>
                {onRefreshSpotifyPlaylists && (
                  <button
                    type="button"
                    disabled={loadingSpotifyPlaylists}
                    onClick={onRefreshSpotifyPlaylists}
                    className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-sm cursor-pointer disabled:opacity-50 ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                  >
                    <RefreshCw className={`w-3 h-3 ${loadingSpotifyPlaylists ? 'animate-spin' : ''}`} aria-hidden="true" />
                    <span>{loadingSpotifyPlaylists ? 'Loading...' : 'Refresh'}</span>
                  </button>
                )}
              </div>

              {spotifyPlaylists.length > 0 ? (
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-44 overflow-y-auto retro-scroll pr-1">
                  {spotifyPlaylists.map((pl) => {
                    const busy = importingPlaylistId === pl.id;
                    return (
                      <li
                        key={pl.id}
                        className="flex items-center justify-between gap-2 p-2 rounded-sm bg-black/45 border border-white/10"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {pl.artworkUrl ? (
                            <img
                              src={pl.artworkUrl}
                              alt=""
                              width={28}
                              height={28}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              className="w-7 h-7 rounded-xs object-cover shrink-0 bg-slate-900"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded-xs bg-slate-800 flex items-center justify-center shrink-0">
                              <Disc3 className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-slate-100 truncate">{pl.name}</p>
                            <p className="text-[11px] text-slate-400 truncate">{pl.trackCount} tracks</p>
                          </div>
                        </div>
                        {onImportSpotifyPlaylist && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onImportSpotifyPlaylist(pl)}
                            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-sm cursor-pointer shrink-0 disabled:opacity-50 ${skin.accentBgClass}`}
                          >
                            <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                            <span>{busy ? '...' : 'Play'}</span>
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-xs text-slate-400">
                  {loadingSpotifyPlaylists ? 'Loading playlists...' : 'No playlists loaded yet — click Refresh.'}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'link' && (
        <form onSubmit={handleResolveLink} className="flex items-center gap-2">
          <label htmlFor={linkInputId} className="sr-only">
            Spotify, Apple Music, SoundCloud, or YouTube URL
          </label>
          <div className="relative flex-1">
            <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              id={linkInputId}
              type="url"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="Paste a Spotify, Apple Music, SoundCloud, or YouTube link..."
              className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs sm:text-sm bg-black/55 border border-white/15 rounded-sm text-white placeholder:text-slate-500"
            />
          </div>
          <button
            type="submit"
            disabled={resolvingLink || !linkUrl.trim()}
            className={`min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${skin.accentBgClass}`}
          >
            {resolvingLink ? 'Loading...' : 'Load & Play'}
          </button>
        </form>
      )}

      {tab === 'files' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-white/10 bg-black/40 rounded-sm p-3">
          <p className="text-xs text-slate-300">
            Open MP3, WAV, FLAC, OGG, or M4A audio files straight from your device. Plays cleanly inside the Activity without touching your mic.
          </p>
          <label
            htmlFor={fileInputId}
            className={`inline-flex items-center justify-center gap-2 min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap shrink-0 ${skin.accentBgClass}`}
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Choose Audio Files</span>
            <input
              id={fileInputId}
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
        </div>
      )}

      <p role="status" className={`text-xs ${statusMessage ? 'text-sky-300' : 'sr-only'}`}>
        {statusMessage || ''}
      </p>
    </section>
  );
}
