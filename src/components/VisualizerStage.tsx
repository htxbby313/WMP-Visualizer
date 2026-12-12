import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Palette, Play } from 'lucide-react';
import { audioEngine } from '../lib/audioEngine';
import {
  resolveVisualizerColorSpec,
  VISUALIZER_COLORS,
  VISUALIZER_MODES,
  type PlayerSkinConfig,
} from '../lib/skins';
import { RetroVisualizerRenderer } from '../lib/visualizers';
import type { VisualizerColorId, VisualizerMode } from '../types/player';
import { SpotifyActionLink, SpotifyFullLogo } from './SpotifyBrand';

interface VisualizerStageProps {
  mode: VisualizerMode;
  onModeChange: (mode: VisualizerMode) => void;
  colorId: VisualizerColorId;
  customColorHex: string;
  onColorChange: (id: VisualizerColorId) => void;
  onCustomColorChange: (hex: string) => void;
  skin: PlayerSkinConfig;
  trackTitle: string;
  trackArtist: string;
  platformLabel: string;
  isSpotifyTrack?: boolean;
  spotifyExternalUrl?: string;
  isPlaying: boolean;
  sensitivity: number;
  autoCycle: boolean;
  discordScreenMode?: boolean;
  isPip?: boolean;
  roomLabel?: string | null;
  participantCount?: number;
  onExitDiscordPreview?: () => void;
  onQuickStartDemo: () => void;
  children?: React.ReactNode;
}

export function VisualizerStage({
  mode,
  onModeChange,
  colorId,
  customColorHex,
  onColorChange,
  onCustomColorChange,
  skin,
  trackTitle,
  trackArtist,
  platformLabel,
  isSpotifyTrack = false,
  spotifyExternalUrl,
  isPlaying,
  sensitivity,
  autoCycle,
  discordScreenMode = false,
  isPip = false,
  roomLabel,
  participantCount = 0,
  onExitDiscordPreview,
  onQuickStartDemo,
  children,
}: VisualizerStageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<RetroVisualizerRenderer | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [liveSignal, setLiveSignal] = useState(false);
  const [showColorTray, setShowColorTray] = useState(false);

  const colorSpec = resolveVisualizerColorSpec(colorId, customColorHex, skin.visualizerPalette);

  const modeRef = useRef(mode);
  const colorSpecRef = useRef(colorSpec);
  const sensRef = useRef(sensitivity);

  modeRef.current = mode;
  colorSpecRef.current = colorSpec;
  sensRef.current = sensitivity;

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!autoCycle) return;
    const timer = window.setInterval(() => {
      const idx = VISUALIZER_MODES.findIndex((m) => m.id === modeRef.current);
      const next = VISUALIZER_MODES[(idx + 1) % VISUALIZER_MODES.length];
      onModeChange(next.id);
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [autoCycle, onModeChange]);

  useEffect(() => {
    rendererRef.current?.reset();
  }, [mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!rendererRef.current) {
      rendererRef.current = new RetroVisualizerRenderer();
    }

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let resizeRafId = 0;
    let frameCount = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(320, Math.floor(parent.clientWidth));
      const h = Math.max(260, Math.floor(parent.clientHeight));
      const targetW = Math.floor(w * dpr);
      const targetH = Math.floor(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };

    const scheduleResize = () => {
      if (resizeRafId) window.cancelAnimationFrame(resizeRafId);
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = 0;
        resize();
      });
    };

    const ro = new ResizeObserver(scheduleResize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    resize();

    const loop = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const frame = audioEngine.readFrame();

      rendererRef.current?.render(
        ctx,
        w,
        h,
        modeRef.current,
        frame,
        colorSpecRef.current,
        sensRef.current,
        reducedMotion,
      );

      frameCount += 1;
      if (frameCount % 15 === 0) {
        setLiveSignal(frame.isSignalActive);
      }

      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (resizeRafId) window.cancelAnimationFrame(resizeRafId);
      ro.disconnect();
    };
  }, []);

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be restricted in sandboxed preview iframes
    }
  };

  const currentIdx = VISUALIZER_MODES.findIndex((v) => v.id === mode);

  const stepPreset = (dir: -1 | 1) => {
    const nextIdx = (currentIdx + dir + VISUALIZER_MODES.length) % VISUALIZER_MODES.length;
    onModeChange(VISUALIZER_MODES[nextIdx].id);
  };

  return (
    <section
      ref={containerRef}
      className={`relative flex flex-col bg-black overflow-hidden ${
        isFullscreen || discordScreenMode
          ? 'h-screen w-screen rounded-none border-0'
          : `border ${skin.chassisBorder} rounded-lg shadow-2xl flex-1 min-h-[420px] sm:min-h-[540px]`
      }`}
    >
      {/* Pure Black Immersive Visualizer Canvas */}
      <div className="relative flex-1 min-h-[260px] w-full bg-black overflow-hidden">
        <canvas ref={canvasRef} className="absolute inset-0 block w-full h-full" />

        {/* Quiet Top-Left Live Room / Discord Channel Indicator (hidden in PiP) */}
        {!isPip && (roomLabel || onExitDiscordPreview) && (
          <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-3 pointer-events-none">
            {roomLabel ? (
              <div className="pointer-events-auto inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-xs text-slate-200">
                <span className="font-medium truncate max-w-[180px]">{roomLabel}</span>
                {participantCount > 0 && (
                  <span className="text-slate-400">
                    &middot; {participantCount} {participantCount === 1 ? 'watching' : 'watching'}
                  </span>
                )}
              </div>
            ) : (
              <span />
            )}

            {onExitDiscordPreview && (
              <button
                type="button"
                onClick={onExitDiscordPreview}
                className="pointer-events-auto px-3 py-1.5 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur-md border border-white/15 text-xs font-medium text-slate-200 cursor-pointer"
              >
                Exit Discord View
              </button>
            )}
          </div>
        )}

        {/* Quiet Floating Preset Switcher & Fullscreen Toggle (auto-hidden in Discord PiP) */}
        {!isPip && (
        <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-gradient-to-t from-black/80 via-black/30 to-transparent">
          <div className="flex items-center gap-1 text-xs text-slate-300">
            <button
              type="button"
              onClick={() => stepPreset(-1)}
              aria-label="Previous visualization"
              title="Previous visualization"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => stepPreset(1)}
              aria-label="Next visualization"
              title="Next visualization"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="relative flex items-center gap-2 min-w-0">
            {isSpotifyTrack ? (
              <div className="hidden md:flex items-center gap-2 mr-1 bg-black/80 border border-white/15 rounded-sm pr-3">
                <a
                  href={spotifyExternalUrl || 'https://open.spotify.com'}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open on Spotify"
                  className="shrink-0"
                >
                  <SpotifyFullLogo iconHeight={21} color="green" withExclusionZone />
                </a>
                <span className="hidden xl:inline text-xs text-slate-200 truncate max-w-[220px]" title={`${trackTitle} — ${trackArtist}`}>
                  {trackTitle} &middot; {trackArtist}
                </span>
                <SpotifyActionLink href={spotifyExternalUrl} label="LISTEN ON SPOTIFY" />
              </div>
            ) : (
              <span className="hidden xl:inline text-xs text-slate-400 truncate max-w-[260px] mr-1">
                {trackTitle} &middot; {trackArtist} &middot; {platformLabel}
              </span>
            )}

            {/* In Fullscreen outside Discord mode (where the docked paint-tray drawer sits below), keep colors tucked behind a compact paint-tray button */}
            {isFullscreen && !discordScreenMode && (
              <div className="relative">
                {showColorTray && (
                  <div
                    role="group"
                    aria-label="Visualizer color"
                    className="absolute right-0 bottom-11 flex items-center gap-2 px-3 py-2 rounded-full bg-black/85 backdrop-blur-md border border-white/15 shadow-2xl"
                  >
                    {VISUALIZER_COLORS.map((c) => {
                      const active = colorId === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          title={c.name}
                          aria-label={`Set visualizer color to ${c.name}`}
                          onClick={() => {
                            onColorChange(c.id);
                            setShowColorTray(false);
                          }}
                          className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                            active
                              ? 'ring-2 ring-white ring-offset-2 ring-offset-black scale-110'
                              : 'opacity-75 hover:opacity-100 hover:scale-110'
                          }`}
                          style={{ background: c.swatch }}
                        />
                      );
                    })}

                    <label
                      title="Pick custom visualizer color"
                      className={`relative w-4 h-4 rounded-full cursor-pointer transition-transform overflow-hidden border border-white/40 ${
                        colorId === 'custom'
                          ? 'ring-2 ring-white ring-offset-2 ring-offset-black scale-110'
                          : 'opacity-80 hover:opacity-100 hover:scale-110'
                      }`}
                      style={{ backgroundColor: customColorHex }}
                    >
                      <input
                        type="color"
                        value={customColorHex}
                        onChange={(e) => {
                          onCustomColorChange(e.target.value);
                          onColorChange('custom');
                        }}
                        aria-label="Custom visualizer color"
                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      />
                    </label>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setShowColorTray((prev) => !prev)}
                  aria-label="Visualizer color"
                  title="Visualizer color"
                  className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full transition-colors cursor-pointer shrink-0 ${
                    showColorTray
                      ? `${skin.accentTextClass} bg-white/15`
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Palette className="w-4 h-4" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen visualization'}
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen visualization'}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-full text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
        )}

        {/* Calm minimal play invite only when idle and not in PiP */}
        {!isPip && !isPlaying && !liveSignal && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 pointer-events-none">
            <button
              type="button"
              onClick={onQuickStartDemo}
              aria-label="Start playing visualization"
              className={`pointer-events-auto w-18 h-18 rounded-full bg-gradient-to-b ${skin.orbGradient} flex items-center justify-center text-white shadow-[0_0_40px_rgba(56,189,248,0.45)] ring-1 ring-white/30 hover:scale-105 active:scale-95 transition-transform cursor-pointer`}
            >
              <Play className="w-7 h-7 fill-current ml-1" />
            </button>
            <p className="mt-4 text-sm font-medium text-slate-200 tracking-wide">
              Press Play or Capture Live Audio
            </p>
          </div>
        )}
      </div>

      {/* Docked Bottom Transport Bar slot (hidden in Discord PiP) */}
      {!isPip && children}
    </section>
  );
}
