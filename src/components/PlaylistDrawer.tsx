import { FolderOpen, Play, Search, Trash2 } from 'lucide-react';
import { formatTimecode, getPlatformLabel, type PlayerSkinConfig } from '../lib/skins';
import type { Track } from '../types/player';

interface PlaylistDrawerProps {
  skin: PlayerSkinConfig;
  tracks: Track[];
  currentTrackId: string;
  isPlaying: boolean;
  onSelectTrack: (track: Track) => void;
  onOpenSpotifySearch?: () => void;
  onRemoveTrack: (id: string) => void;
  onUploadFiles: (files: FileList) => void;
}

export function PlaylistDrawer({
  skin,
  tracks,
  currentTrackId,
  isPlaying,
  onSelectTrack,
  onOpenSpotifySearch,
  onRemoveTrack,
  onUploadFiles,
}: PlaylistDrawerProps) {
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
