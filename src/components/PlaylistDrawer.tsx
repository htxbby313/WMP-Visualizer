import { useState, type FormEvent } from 'react';
import { Disc3, FolderOpen, Play, Plus, Search, Trash2, X } from 'lucide-react';
import { formatTimecode, getPlatformLabel, type PlayerSkinConfig } from '../lib/skins';
import type { Track } from '../types/player';

interface PlaylistDrawerProps {
  skin: PlayerSkinConfig;
  tracks: Track[];
  currentTrackId: string;
  isPlaying: boolean;
  sessionToken?: string | null;
  spotifyConnected?: boolean;
  onSelectTrack: (track: Track) => void;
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
        const found = data.tracks ?? [];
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
            Playlist Editor
          </h2>
          <p className="text-[11px] font-mono-tabular text-zinc-400">
            {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'} queued
          </p>
        </div>

        <label
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap shrink-0 ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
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

      {/* Direct Spotify Directory Search (add/play songs without uploading files) */}
      <div className="px-3 py-2.5 border-b border-white/10 bg-black/35 space-y-2">
        <form onSubmit={handleSpotifySearch} className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-emerald-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={spotifyQuery}
              onChange={(e) => setSpotifyQuery(e.target.value)}
              placeholder="Search Spotify directory to add songs..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-black/60 border border-white/15 rounded-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-400/60"
            />
          </div>
          <button
            type="submit"
            disabled={searchingSpotify || !spotifyQuery.trim()}
            className={`px-2.5 py-1.5 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${skin.accentBgClass}`}
          >
            {searchingSpotify ? '...' : 'Spotify'}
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
                className="px-2 py-0.5 text-[11px] font-semibold rounded-xs bg-emerald-500 text-slate-950 hover:bg-emerald-400 cursor-pointer shrink-0"
              >
                Connect
              </button>
            )}
          </div>
        )}

        {spotifyResults.length > 0 && (
          <div className="max-h-52 overflow-y-auto retro-scroll divide-y divide-white/8 border border-white/10 rounded-sm bg-black/60">
            {spotifyResults.map((track) => (
              <div
                key={track.id}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 hover:bg-white/[0.04]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  {track.artworkUrl ? (
                    <img
                      src={track.artworkUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-xs object-cover shrink-0 bg-slate-900"
                    />
                  ) : (
                    <div className="w-8 h-8 rounded-xs bg-slate-800 flex items-center justify-center shrink-0">
                      <Disc3 className="w-4 h-4 text-slate-500" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-zinc-100 truncate">{track.title}</p>
                    <p className="text-[11px] text-zinc-400 truncate">{track.artist}</p>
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
                    className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-xs cursor-pointer ${skin.accentBgClass}`}
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Play</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onAddTrackToQueue?.(track);
                      onNotify?.(`Added "${track.title}" from Spotify.`);
                    }}
                    title="Add to playlist"
                    aria-label={`Add ${track.title} to playlist`}
                    className={`p-1.5 rounded-xs cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={`${skin.lcdBg} bevel-recessed flex-1 max-h-[420px] overflow-y-auto retro-scroll divide-y divide-white/5`}>
        {tracks.map((track, index) => {
          const active = track.id === currentTrackId;
          return (
            <div
              key={track.id}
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
                  <p className={`truncate font-medium ${active ? skin.lcdText : 'text-zinc-200'}`}>
                    {track.title}
                  </p>
                  <p className="truncate text-[11px] text-zinc-400">
                    {track.artist} · {getPlatformLabel(track.platform)}
                  </p>
                </div>
              </button>

              <div className="flex items-center gap-2 shrink-0">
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
