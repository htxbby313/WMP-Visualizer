import { useState, type FormEvent } from 'react';
import { FolderOpen, Play, Plus, Search, Trash2, X } from 'lucide-react';
import { formatTimecode, getPlatformLabel, type PlayerSkinConfig } from '../lib/skins';
import type { Track } from '../types/player';
import {
  SPOTIFY_HOME_URL,
  SpotifyActionLink,
  SpotifyArtwork,
  SpotifyExplicitBadge,
  SpotifyFullLogo,
  SpotifyIcon,
} from './SpotifyBrand';

interface PlaylistDrawerProps {
  skin: PlayerSkinConfig;
  tracks: Track[];
  currentTrackId: string;
  isPlaying: boolean;
  sessionToken?: string | null;
  spotifyConnected?: boolean;
  onSelectTrack: (track: Track) => void;
  onOpenSpotifySearch?: () => void;
  onAddTrackToQueue?: (track: Track) => void;
  onConnectSpotify?: () => void;
  onNotify?: (msg: string) => void;
  onRemoveTrack: (id: string) => void;
  onUploadFiles: (files: FileList) => void;
}

export function PlaylistDrawer({
  skin,
  tracks,
  currentTrackId,
  isPlaying,
  sessionToken,
  spotifyConnected = false,
  onSelectTrack,
  onOpenSpotifySearch,
  onAddTrackToQueue,
  onConnectSpotify,
  onNotify,
  onRemoveTrack,
  onUploadFiles,
}: PlaylistDrawerProps) {
  const [spotifyQuery, setSpotifyQuery] = useState('');
  const [spotifyResults, setSpotifyResults] = useState<Track[]>([]);
  const [searchingSpotify, setSearchingSpotify] = useState(false);
  const [spotifySearchError, setSpotifySearchError] = useState<string | null>(null);
  const [needsSpotifyAuth, setNeedsSpotifyAuth] = useState(false);

  const handleSpotifySearch = async (e: FormEvent) => {
    e.preventDefault();
    const q = spotifyQuery.trim();
    if (!q) return;

    setSearchingSpotify(true);
    setSpotifySearchError(null);
    setNeedsSpotifyAuth(false);

    try {
      const headers: Record<string, string> = {};
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      const resp = await fetch(`/api/spotify/search?q=${encodeURIComponent(q)}`, {
        credentials: 'include',
        headers,
      });
      const data = (await resp.json()) as { tracks?: Track[]; error?: string };
      if (!resp.ok) {
        if (resp.status === 401) {
          setNeedsSpotifyAuth(true);
        }
        setSpotifySearchError(data.error || 'Could not search Spotify right now.');
        setSpotifyResults([]);
      } else {
        const found = (data.tracks ?? []).slice(0, 20);
        setSpotifyResults(found);
        if (found.length === 0) {
          setSpotifySearchError(`No Spotify songs found for "${q}".`);
        }
      }
    } catch {
      setSpotifySearchError('Unable to reach Spotify search right now.');
    } finally {
      setSearchingSpotify(false);
    }
  };
  return (
    <aside
      className={`border ${skin.chassisBorder} ${skin.chassisBg} bevel-raised rounded-md flex flex-col overflow-hidden`}
      aria-label="Playlist queue"
    >
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-black/45 brushed-metal">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-bold tracking-wide text-zinc-100 truncate">
            Playlist Queue
          </h2>
          <p className="text-[11px] font-mono-tabular text-zinc-400">
            {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'} queued
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenSpotifySearch && (
            <button
              type="button"
              onClick={onOpenSpotifySearch}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
            >
              <Search className="w-3.5 h-3.5 text-emerald-400" />
              <span>Spotify</span>
            </button>
          )}
          <label
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Add Files</span>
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
        </div>
      </div>

      {/* Dedicated Spotify Search Shelf (Official #191414 Surface & Full Logo Attribution) */}
      <div
        style={{ fontFamily: "system-ui, -apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif" }}
        className="px-3 py-2.5 border-b border-white/12 bg-[#191414] space-y-2"
      >
        <div className="flex items-center justify-between gap-2 -mx-2">
          <a
            href={SPOTIFY_HOME_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Spotify"
          >
            <SpotifyFullLogo iconHeight={21} color="green" withExclusionZone />
          </a>
          <div className="pr-2">
            <SpotifyActionLink
              href={SPOTIFY_HOME_URL}
              label={spotifyConnected ? 'OPEN SPOTIFY' : 'GET SPOTIFY FREE'}
            />
          </div>
        </div>

        <form onSubmit={handleSpotifySearch} className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#1ED760] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={spotifyQuery}
              onChange={(e) => setSpotifyQuery(e.target.value)}
              placeholder="Search Spotify catalog..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-black/70 border border-white/20 rounded-sm text-white placeholder:text-zinc-400 focus:outline-none focus:border-[#1ED760]"
            />
          </div>
          <button
            type="submit"
            disabled={searchingSpotify || !spotifyQuery.trim()}
            className="px-3 py-1.5 text-xs font-bold rounded-sm bg-[#1ED760] hover:brightness-110 text-[#191414] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {searchingSpotify ? '...' : 'Search'}
          </button>
          {spotifyResults.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSpotifyResults([]);
                setSpotifySearchError(null);
              }}
              aria-label="Close Spotify search results"
              className="p-1.5 text-zinc-400 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>

        {spotifySearchError && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-amber-300 bg-amber-950/30 border border-amber-500/25 rounded-sm px-2.5 py-1.5">
            <span className="truncate">{spotifySearchError}</span>
            {needsSpotifyAuth && !spotifyConnected && onConnectSpotify && (
              <button
                type="button"
                onClick={onConnectSpotify}
                className="px-2 py-0.5 text-[11px] font-bold rounded-xs bg-[#1ED760] text-[#191414] hover:brightness-110 cursor-pointer shrink-0"
              >
                Connect
              </button>
            )}
          </div>
        )}

        {spotifyResults.length > 0 && (
          <div className="border border-white/12 rounded-sm bg-black/60 overflow-hidden">
            <div className="max-h-52 overflow-y-auto retro-scroll divide-y divide-white/8">
              {spotifyResults.slice(0, 20).map((track) => (
                <div
                  key={track.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 hover:bg-white/[0.04]"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <SpotifyArtwork
                      src={track.artworkUrl}
                      alt={track.title}
                      sizeClass="w-9 h-9"
                      href={track.externalUrl}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 min-w-0">
                        <p title={track.title} className="text-xs font-medium text-white truncate">
                          {track.title}
                        </p>
                        {track.explicit && <SpotifyExplicitBadge />}
                      </div>
                      <p title={track.artist} className="text-[11px] text-zinc-400 truncate">
                        {track.artist}
                      </p>
                      <SpotifyActionLink href={track.externalUrl} label="OPEN SPOTIFY" className="text-[10px]" />
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        onAddTrackToQueue?.(track);
                        onSelectTrack(track);
                      }}
                      title="Play now"
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-bold rounded-xs bg-[#1ED760] hover:brightness-110 text-[#191414] cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>Play</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onAddTrackToQueue?.(track);
                        onNotify?.(`Added "${track.title}" to playlist.`);
                      }}
                      title="Add to playlist"
                      aria-label={`Add ${track.title} to playlist`}
                      className="p-1.5 rounded-xs border border-white/20 text-white hover:bg-white/10 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="px-2.5 py-2 border-t border-white/10 bg-[#191414] flex items-center justify-between gap-2">
              <span className="text-[10px] text-zinc-400">{Math.min(20, spotifyResults.length)} Spotify results</span>
              <SpotifyActionLink
                href={`https://open.spotify.com/search/${encodeURIComponent(spotifyQuery.trim())}`}
                label="OPEN SPOTIFY"
              />
            </div>
          </div>
        )}
      </div>

      <div className={`${skin.lcdBg} bevel-recessed flex-1 max-h-[420px] overflow-y-auto retro-scroll divide-y divide-white/5`}>
        {tracks.map((track, index) => {
          const active = track.id === currentTrackId;
          const isSpotify = track.platform === 'spotify';
          return (
            <div
              key={track.id}
              style={
                isSpotify
                  ? { fontFamily: "system-ui, -apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif" }
                  : undefined
              }
              className={`group flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                active ? 'bg-white/10' : 'hover:bg-white/[0.04]'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectTrack(track)}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
              >
                <span className={`font-mono-tabular w-5 shrink-0 ${active ? skin.lcdText : 'text-zinc-500'}`}>
                  {active && isPlaying ? (
                    <Play className="w-3 h-3 inline fill-current" />
                  ) : (
                    `${String(index + 1).padStart(2, '0')}.`
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <p
                      title={track.title}
                      className={`truncate font-medium ${active ? (isSpotify ? 'text-white' : skin.lcdText) : 'text-zinc-200'}`}
                    >
                      {track.title}
                    </p>
                    {track.explicit && <SpotifyExplicitBadge />}
                  </div>
                  <p title={track.artist} className="truncate text-[11px] text-zinc-400">
                    {track.artist}
                    {!isSpotify ? ` · ${getPlatformLabel(track.platform)}` : ''}
                    {track.requestedBy ? ` · req. ${track.requestedBy}` : ''}
                  </p>
                </div>
              </button>

              <div className="flex items-center gap-2 shrink-0">
                {isSpotify && (
                  <a
                    href={track.externalUrl || SPOTIFY_HOME_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="OPEN SPOTIFY"
                    aria-label={`Open ${track.title} on Spotify`}
                    className="p-0.5 rounded-sm hover:bg-white/10 transition-colors shrink-0"
                  >
                    <SpotifyIcon size={21} color="white" />
                  </a>
                )}
                <span className="font-mono-tabular text-[11px] text-zinc-400">
                  {formatTimecode(track.durationSec)}
                </span>
                {tracks.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onRemoveTrack(track.id)}
                    aria-label={`Remove ${track.title}`}
                    className="p-1 text-zinc-500 hover:text-red-400 opacity-70 group-hover:opacity-100 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
