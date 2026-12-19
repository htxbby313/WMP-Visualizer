import { useState } from 'react';
import {
  ListMusic,
  Music,
  Palette,
  Pause,
  Play,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Square,
  Terminal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatTimecode, getPlatformLabel, type PlayerSkinConfig } from '../lib/skins';
import type { AudioInputKind, Track } from '../types/player';
import { PWAInstallButton } from './PWAInstallButton';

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
}: MediaDeckProps) {
  const [showRemaining, setShowRemaining] = useState(false);

  const isLiveCapture = inputKind === 'tab-capture' || inputKind === 'mic-capture';
  const progressPct = isLiveCapture
    ? 100
    : durationSec > 0
      ? Math.min(100, Math.max(0, (currentSec / durationSec) * 100))
      : 0;

  const displayTime = isLiveCapture
    ? 'LIVE'
    : showRemaining && durationSec > 0
      ? `-${formatTimecode(Math.max(0, durationSec - currentSec))}`
      : formatTimecode(currentSec);

  return (
    <div
      className={`${skin.chassisBg} wmp-ribbon-bar border-t ${skin.chassisBorder} select-none`}
      aria-label="Windows Media Player transport bar"
    >
      {/* Classic WMP Recessed Seek Scrubber Groove along top edge */}
      <div className="relative h-3 bg-black/80 bevel-recessed group flex items-center px-0.5 focus-within:ring-2 focus-within:ring-sky-400">
        <div
          className="h-1.5 rounded-r-full transition-[width] duration-150 shadow-[0_0_8px_rgba(56,189,248,0.55)]"
          style={{
            width: `${progressPct}%`,
            background: `linear-gradient(90deg, ${skin.accentSecondaryHex}, ${skin.accentHex})`,
          }}
        />
        <input
          type="range"
          min="0"
          max={Math.max(1, durationSec)}
          step="0.5"
          disabled={isLiveCapture}
          value={isLiveCapture ? 1 : Math.min(durationSec, currentSec)}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="Track playback position"
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-default"
        />
      </div>

      {/* Main Sculpted 3D Beveled WMP Control Ribbon */}
      <div className="px-3.5 sm:px-5 py-2.5 grid grid-cols-1 md:grid-cols-12 items-center gap-3">
        {/* Left: Recessed Glossy WMP LCD Track Readout & Timecode */}
        <div className="md:col-span-4 wmp-lcd-bevel rounded-md px-3 py-1.5 flex items-center justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <p className="text-sm font-medium text-white truncate leading-tight">{currentTrack.title}</p>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {currentTrack.artist} · {getPlatformLabel(currentTrack.platform)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowRemaining((prev) => !prev)}
            title="Click to toggle elapsed or remaining time"
            className={`font-mono-tabular text-xs shrink-0 cursor-pointer hover:text-white ${skin.lcdText}`}
          >
            {displayTime}
            {!isLiveCapture && durationSec > 0 ? ` / ${formatTimecode(durationSec)}` : ''}
          </button>
        </div>

        {/* Center: Tactile Beveled Hardware Transport Buttons & Recessed Glass Play Orb */}
        <div className="md:col-span-4 flex items-center justify-center gap-2 sm:gap-2.5">
          <button
            type="button"
            onClick={onToggleShuffle}
            aria-label="Shuffle"
            title="Shuffle"
            className={`h-9 w-9 flex items-center justify-center rounded-full cursor-pointer ${
              shuffle ? `wmp-btn-active ${skin.accentTextClass}` : 'wmp-btn text-slate-300 hover:text-white'
            }`}
          >
            <Shuffle className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onStop}
            aria-label="Stop"
            title="Stop"
            className="h-9 w-9 flex items-center justify-center rounded-full wmp-btn text-slate-200 hover:text-white cursor-pointer"
          >
            <Square className="w-3.5 h-3.5 fill-current" />
          </button>

          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous track"
            title="Previous (v!prev)"
            className="h-10 w-10 flex items-center justify-center rounded-full wmp-btn text-slate-100 hover:text-white cursor-pointer"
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
            onClick={onNext}
            aria-label="Next track"
            title="Next (v!next)"
            className="h-10 w-10 flex items-center justify-center rounded-full wmp-btn text-slate-100 hover:text-white cursor-pointer"
          >
            <SkipForward className="w-4 h-4 fill-current" />
          </button>

          <button
            type="button"
            onClick={onToggleRepeat}
            aria-label="Repeat"
            title="Repeat"
            className={`h-9 w-9 flex items-center justify-center rounded-full cursor-pointer ${
              repeat ? `wmp-btn-active ${skin.accentTextClass}` : 'wmp-btn text-slate-300 hover:text-white'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>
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
              className="retro-slider w-18 sm:w-22"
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
