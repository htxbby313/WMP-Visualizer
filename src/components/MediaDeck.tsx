import { useState } from 'react';
import {
  Info,
  ListMusic,
  Music,
  Palette,
  Pause,
  Play,
  Radio,
  Repeat,
  RotateCcw,
  RotateCw,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Square,
  Terminal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatTimecode, getPlatformLabel, type PlayerSkinConfig } from '../lib/skins';
import type { AudioInputKind, SpotifyPlaybackRestrictions, Track } from '../types/player';
import { PWAInstallButton } from './PWAInstallButton';
import {
  SpotifyActionLink,
  SpotifyArtwork,
  SpotifyExplicitBadge,
  SpotifyLikeButton,
} from './SpotifyBrand';

interface MediaDeckProps {
  skin: PlayerSkinConfig;
  currentTrack: Track;
  inputKind: AudioInputKind;
  isPlaying: boolean;
  currentSec: number;
  durationSec: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: boolean;
  activeDrawer: 'none' | 'music' | 'playlist' | 'eq' | 'settings' | 'commands';
  spotifyConnected?: boolean;
  spotifyRestrictions?: SpotifyPlaybackRestrictions;
  spotifyCanSeek?: boolean;
  spotifyLiked?: boolean;
  spotifyLikeBusy?: boolean;
  onToggleSpotifyLike?: () => void;
  onSkipSeconds?: (deltaSec: number) => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (sec: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onToggleDrawer: (drawer: 'music' | 'playlist' | 'eq' | 'settings' | 'commands') => void;
  onStartTabCapture?: () => void;
  onStopCapture?: () => void;
}

export function MediaDeck({
  skin,
  currentTrack,
  inputKind,
  isPlaying,
  currentSec,
  durationSec,
  volume,
  muted,
  shuffle,
  repeat,
  activeDrawer,
  spotifyConnected = false,
  spotifyRestrictions,
  spotifyCanSeek = true,
  spotifyLiked = false,
  spotifyLikeBusy = false,
  onToggleSpotifyLike,
  onSkipSeconds,
  onTogglePlay,
  onStop,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onToggleRepeat,
  onToggleDrawer,
  onStartTabCapture,
  onStopCapture,
}: MediaDeckProps) {
  const [showRemaining, setShowRemaining] = useState(false);
  const [showFullMeta, setShowFullMeta] = useState(false);

  const isLiveCapture = inputKind === 'tab-capture';
  const isSpotifyTrack = currentTrack.platform === 'spotify';
  const isSpotifyEpisode =
    isSpotifyTrack &&
    (currentTrack.mediaType === 'episode' || Boolean(currentTrack.spotifyUri?.startsWith('spotify:episode:')));
  const hasSpotifyTiming = isSpotifyTrack && durationSec > 0;

  // Per Spotify guidelines: when seeking is restricted (Spotify Free or external info-only),
  // progress bar must be information-only with no indication that the user can seek.
  const isSeekRestricted =
    (isLiveCapture && !hasSpotifyTiming) ||
    (isSpotifyTrack && (Boolean(spotifyRestrictions?.seeking) || !spotifyCanSeek));

  const isPrevDisabled = isSpotifyTrack && Boolean(spotifyRestrictions?.skippingPrev);
  const isNextDisabled = isSpotifyTrack && Boolean(spotifyRestrictions?.skippingNext);
  const isShuffleDisabled = isSpotifyTrack && Boolean(spotifyRestrictions?.togglingShuffle);
  const isRepeatDisabled = isSpotifyTrack && Boolean(spotifyRestrictions?.togglingRepeat);

  const progressPct =
    isLiveCapture && !hasSpotifyTiming
      ? 100
      : durationSec > 0
        ? Math.min(100, Math.max(0, (currentSec / durationSec) * 100))
        : 0;

  const displayTime =
    isLiveCapture && !hasSpotifyTiming
      ? 'LIVE'
      : showRemaining && durationSec > 0
        ? `-${formatTimecode(Math.max(0, durationSec - currentSec))}`
        : formatTimecode(currentSec);

  const hasLongMetadata =
    currentTrack.title.length > 23 ||
    currentTrack.artist.length > 18 ||
    Boolean(currentTrack.album && currentTrack.album.length > 25);

  return (
    <div
      className={`${skin.chassisBg} wmp-ribbon-bar border-t ${skin.chassisBorder} select-none relative`}
      aria-label="Windows Media Player transport bar"
    >
      {/* Full-Metadata Popover (ensures truncated Spotify metadata can always be viewed in full) */}
      {showFullMeta && (
        <div
          role="dialog"
          aria-label="Full track metadata"
          style={
            isSpotifyTrack
              ? { fontFamily: "system-ui, -apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif" }
              : undefined
          }
          className={`absolute left-3.5 bottom-full mb-2 z-30 max-w-sm w-[calc(100%-1.75rem)] rounded-md border border-white/20 p-3.5 shadow-2xl ${
            isSpotifyTrack ? 'bg-[#191414]' : 'bg-zinc-950/95 backdrop-blur-md'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              {isSpotifyTrack && (
                <SpotifyArtwork
                  src={currentTrack.artworkUrl}
                  alt={currentTrack.title}
                  sizeClass="w-12 h-12"
                  href={currentTrack.externalUrl}
                />
              )}
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p className="text-sm font-semibold text-white break-words leading-snug">{currentTrack.title}</p>
                  {currentTrack.explicit && <SpotifyExplicitBadge />}
                </div>
                <p className="text-xs text-slate-300 break-words">
                  {isSpotifyEpisode ? currentTrack.showName || currentTrack.artist : currentTrack.artist}
                </p>
                {currentTrack.album && !isSpotifyEpisode && (
                  <p className="text-[11px] text-slate-400 break-words">{currentTrack.album}</p>
                )}
                {isSpotifyTrack && (
                  <div className="pt-1.5 flex items-center gap-3">
                    <SpotifyActionLink
                      href={currentTrack.externalUrl}
                      label="LISTEN ON SPOTIFY"
                      showIcon
                      iconColor="green"
                    />
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowFullMeta(false)}
              aria-label="Close full metadata"
              className="text-slate-400 hover:text-white cursor-pointer shrink-0 p-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Classic WMP Recessed Seek Scrubber Groove along top edge */}
      <div
        className={`relative h-3 bg-black/80 bevel-recessed group flex items-center px-0.5 focus-within:ring-2 focus-within:ring-sky-400 ${
          isSeekRestricted ? 'cursor-default' : ''
        }`}
        aria-readonly={isSeekRestricted ? 'true' : undefined}
        title={isSeekRestricted && isSpotifyTrack ? 'Playback progress (read-only)' : 'Seek playback position'}
      >
        <div
          className="h-1.5 rounded-r-full transition-[width] duration-150 shadow-[0_0_8px_rgba(56,189,248,0.55)]"
          style={{
            width: `${progressPct}%`,
            background: isSpotifyTrack
              ? '#1ED760'
              : `linear-gradient(90deg, ${skin.accentSecondaryHex}, ${skin.accentHex})`,
          }}
        />
        {!isSeekRestricted && (
          <input
            type="range"
            min="0"
            max={Math.max(1, durationSec)}
            step="0.5"
            value={Math.min(durationSec, currentSec)}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Track playback position"
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
        )}
      </div>

      {/* Main Sculpted 3D Beveled WMP Control Ribbon */}
      <div className="px-3.5 sm:px-5 py-2.5 grid grid-cols-1 md:grid-cols-12 items-center gap-3">
        {/* Left: Recessed Glossy WMP LCD Track Readout & Spotify Attribution */}
        <div
          style={
            isSpotifyTrack
              ? { fontFamily: "system-ui, -apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif" }
              : undefined
          }
          className={`md:col-span-5 rounded-md px-3 py-1.5 flex items-center justify-between gap-2.5 min-w-0 ${
            isSpotifyTrack ? 'bg-[#191414] border border-white/15 shadow-inner' : 'wmp-lcd-bevel'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {isSpotifyTrack && (
              <SpotifyArtwork
                src={currentTrack.artworkUrl}
                alt={currentTrack.title}
                sizeClass="w-10 h-10"
                href={currentTrack.externalUrl}
              />
            )}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <p
                  title={currentTrack.title}
                  className={`text-sm font-medium text-white leading-tight ${
                    isSpotifyEpisode ? 'line-clamp-2' : 'truncate'
                  }`}
                >
                  {currentTrack.title}
                </p>
                {currentTrack.explicit && <SpotifyExplicitBadge />}
                {hasLongMetadata && (
                  <button
                    type="button"
                    onClick={() => setShowFullMeta((prev) => !prev)}
                    aria-label="View full track metadata"
                    title="View full track metadata"
                    className="text-slate-400 hover:text-white cursor-pointer shrink-0"
                  >
                    <Info className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 mt-0.5 min-w-0">
                <p
                  title={isSpotifyEpisode ? currentTrack.showName || currentTrack.artist : currentTrack.artist}
                  className="text-[11px] text-slate-300 truncate"
                >
                  {isSpotifyEpisode
                    ? currentTrack.showName || currentTrack.artist
                    : isSpotifyTrack
                      ? currentTrack.artist
                      : `${currentTrack.artist} · ${getPlatformLabel(currentTrack.platform)}`}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isLiveCapture && (
              <span
                title="Live System / Tab Audio Active"
                className="inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-400 shrink-0"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>LIVE</span>
              </span>
            )}

            {isSpotifyTrack && spotifyConnected && currentTrack.spotifyId && onToggleSpotifyLike && (
              <SpotifyLikeButton
                liked={spotifyLiked}
                busy={spotifyLikeBusy}
                isEpisode={isSpotifyEpisode}
                onClick={onToggleSpotifyLike}
              />
            )}

            <button
              type="button"
              onClick={() => setShowRemaining((prev) => !prev)}
              title="Click to toggle elapsed or remaining time"
              className={`font-mono-tabular text-xs shrink-0 cursor-pointer hover:text-white ${
                isSpotifyTrack ? 'text-slate-200' : skin.lcdText
              }`}
            >
              {displayTime}
              {(hasSpotifyTiming || !isLiveCapture) && durationSec > 0 ? ` / ${formatTimecode(durationSec)}` : ''}
            </button>
          </div>
        </div>

        {/* Center: Tactile Beveled Hardware Transport Buttons & Recessed Glass Play Orb */}
        <div className="md:col-span-3 flex items-center justify-center gap-1.5 sm:gap-2">
          {isSpotifyEpisode && onSkipSeconds ? (
            <button
              type="button"
              onClick={() => onSkipSeconds(-15)}
              aria-label="Seek back 15 seconds"
              title="Back 15 seconds"
              className="h-9 px-2 flex items-center justify-center gap-0.5 rounded-full wmp-btn text-slate-200 hover:text-white text-[11px] font-mono cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>15</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isShuffleDisabled}
              onClick={onToggleShuffle}
              aria-label="Shuffle"
              title={isShuffleDisabled ? 'Shuffle is restricted on Spotify Free' : 'Shuffle'}
              className={`h-9 w-9 flex items-center justify-center rounded-full cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                shuffle && !isShuffleDisabled
                  ? `wmp-btn-active ${skin.accentTextClass}`
                  : 'wmp-btn text-slate-300 hover:text-white'
              }`}
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>
          )}

          {!isSpotifyEpisode && (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop"
              title="Stop"
              className="h-9 w-9 flex items-center justify-center rounded-full wmp-btn text-slate-200 hover:text-white cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </button>
          )}

          <button
            type="button"
            disabled={isPrevDisabled}
            onClick={onPrev}
            aria-label="Previous track"
            title={isPrevDisabled ? 'Previous track is restricted on Spotify Free' : 'Previous (v!prev)'}
            className="h-10 w-10 flex items-center justify-center rounded-full wmp-btn text-slate-100 hover:text-white cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <SkipBack className="w-4 h-4 fill-current" />
          </button>

          {/* Iconic Recessed Glass WMP Play / Pause Orb */}
          <div className="wmp-orb-socket shrink-0">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause (v!pause)' : 'Play (v!resume)'}
              className={`w-12 h-12 rounded-full bg-gradient-to-b ${skin.orbGradient} wmp-orb-btn flex items-center justify-center text-white cursor-pointer`}
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 fill-current relative z-10" />
              ) : (
                <Play className="w-5 h-5 fill-current ml-0.5 relative z-10" />
              )}
            </button>
          </div>

          <button
            type="button"
            disabled={isNextDisabled}
            onClick={onNext}
            aria-label="Next track"
            title={isNextDisabled ? 'Next track is restricted on Spotify Free' : 'Next (v!next)'}
            className="h-10 w-10 flex items-center justify-center rounded-full wmp-btn text-slate-100 hover:text-white cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <SkipForward className="w-4 h-4 fill-current" />
          </button>

          {isSpotifyEpisode && onSkipSeconds ? (
            <button
              type="button"
              onClick={() => onSkipSeconds(15)}
              aria-label="Seek forward 15 seconds"
              title="Forward 15 seconds"
              className="h-9 px-2 flex items-center justify-center gap-0.5 rounded-full wmp-btn text-slate-200 hover:text-white text-[11px] font-mono cursor-pointer"
            >
              <span>15</span>
              <RotateCw className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={isRepeatDisabled}
              onClick={onToggleRepeat}
              aria-label="Repeat"
              title={isRepeatDisabled ? 'Repeat is restricted on Spotify Free' : 'Repeat'}
              className={`h-9 w-9 flex items-center justify-center rounded-full cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                repeat && !isRepeatDisabled
                  ? `wmp-btn-active ${skin.accentTextClass}`
                  : 'wmp-btn text-slate-300 hover:text-white'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Right: Beveled Volume + Hardware Drawer Toggles (V! Commands, Queue, EQ, Paint Tray) */}
        <div className="md:col-span-4 flex items-center justify-between md:justify-end gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
              title={muted ? 'Unmute' : 'Mute'}
              className="h-9 w-9 flex items-center justify-center rounded-full wmp-btn text-slate-200 hover:text-white cursor-pointer"
            >
              {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={muted ? 0 : volume}
              onChange={(e) => onVolumeChange(Number(e.target.value))}
              aria-label="Volume"
              className="retro-slider w-16 sm:w-20"
            />
          </div>

          <div role="toolbar" aria-label="Player tools" className="flex items-center gap-1.5 pl-2 border-l border-white/12">
            <button
              type="button"
              onClick={() => onToggleDrawer('music')}
              title="Search songs, paste links, or play local files"
              aria-label="Play music"
              aria-pressed={activeDrawer === 'music'}
              className={`h-9 px-2.5 flex items-center justify-center gap-1 rounded-full text-[11px] font-semibold cursor-pointer ${
                activeDrawer === 'music'
                  ? `wmp-btn-active ${skin.accentTextClass}`
                  : 'wmp-btn text-slate-200 hover:text-white'
              }`}
            >
              <Music className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Music</span>
            </button>
            {onStartTabCapture && (
              <button
                type="button"
                onClick={() => {
                  if (isLiveCapture && onStopCapture) {
                    onStopCapture();
                  } else {
                    onStartTabCapture();
                  }
                }}
                title={isLiveCapture ? 'Live Audio Active — click to stop capture' : 'Capture Live System / Tab Audio'}
                aria-label={isLiveCapture ? 'Stop live audio capture' : 'Capture live audio'}
                aria-pressed={isLiveCapture}
                className={`h-9 px-2.5 flex items-center justify-center gap-1.5 rounded-full text-[11px] font-semibold cursor-pointer ${
                  isLiveCapture
                    ? 'wmp-btn-active text-emerald-400'
                    : 'wmp-btn text-slate-200 hover:text-white'
                }`}
              >
                <Radio className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{isLiveCapture ? 'Live' : 'Audio'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onToggleDrawer('commands')}
              title="Run V!P, V!Next, V!Style commands"
              aria-label="Voice commands bar"
              aria-pressed={activeDrawer === 'commands'}
              className={`h-9 px-2.5 flex items-center justify-center gap-1 rounded-full text-[11px] font-mono font-bold cursor-pointer ${
                activeDrawer === 'commands'
                  ? `wmp-btn-active ${skin.accentTextClass}`
                  : 'wmp-btn text-slate-200 hover:text-white'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>V!</span>
            </button>

            <button
              type="button"
              onClick={() => onToggleDrawer('playlist')}
              title="Toggle Queue / Playlist"
              aria-label="Toggle playlist"
              aria-pressed={activeDrawer === 'playlist'}
              className={`h-9 w-9 flex items-center justify-center rounded-full cursor-pointer ${
                activeDrawer === 'playlist'
                  ? `wmp-btn-active ${skin.accentTextClass}`
                  : 'wmp-btn text-slate-200 hover:text-white'
              }`}
            >
              <ListMusic className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onToggleDrawer('eq')}
              title="Toggle 10-Band Equalizer"
              aria-label="Toggle equalizer"
              aria-pressed={activeDrawer === 'eq'}
              className={`h-9 w-9 flex items-center justify-center rounded-full cursor-pointer ${
                activeDrawer === 'eq'
                  ? `wmp-btn-active ${skin.accentTextClass}`
                  : 'wmp-btn text-slate-200 hover:text-white'
              }`}
            >
              <Sliders className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => onToggleDrawer('settings')}
              title="Visualizations, Colors & Theme"
              aria-label="Visualizations, colors and theme"
              aria-pressed={activeDrawer === 'settings'}
              className={`h-9 w-9 flex items-center justify-center rounded-full cursor-pointer ${
                activeDrawer === 'settings'
                  ? `wmp-btn-active ${skin.accentTextClass}`
                  : 'wmp-btn text-slate-200 hover:text-white'
              }`}
            >
              <Palette className="w-4 h-4" aria-hidden="true" />
            </button>

            <div className="hidden lg:block ml-0.5">
              <PWAInstallButton skin={skin} compact />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
