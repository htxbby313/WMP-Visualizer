import { RotateCcw } from 'lucide-react';
import { EQ_LABELS, EQ_PRESETS, type PlayerSkinConfig } from '../lib/skins';

interface EqualizerRackProps {
  skin: PlayerSkinConfig;
  enabled: boolean;
  onToggleEnabled: () => void;
  preamp: number;
  bands: number[];
  activePresetId: string;
  onPreampChange: (db: number) => void;
  onBandChange: (index: number, db: number) => void;
  onSelectPreset: (presetId: string) => void;
}

export function EqualizerRack({
  skin,
  enabled,
  onToggleEnabled,
  preamp,
  bands,
  activePresetId,
  onPreampChange,
  onBandChange,
  onSelectPreset,
}: EqualizerRackProps) {
  return (
    <section className={`border ${skin.chassisBorder} ${skin.chassisBg} bevel-raised rounded-md p-4 brushed-metal`}>
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-black/40">
        <div className="flex items-center gap-3">
          <h2 className="font-display text-sm font-bold tracking-wide text-zinc-100">
            10-Band Graphic Equalizer
          </h2>
          <button
            type="button"
            onClick={onToggleEnabled}
            className={`px-2.5 py-1 text-xs font-mono-tabular font-semibold rounded-sm cursor-pointer whitespace-nowrap ${
              enabled ? skin.accentBgClass : `${skin.buttonBg} text-zinc-300 bevel-btn`
            }`}
          >
            {enabled ? 'EQ On' : 'Bypass'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {EQ_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onSelectPreset(preset.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? `${skin.accentBgClass} font-semibold`
                    : `${skin.buttonBg} ${skin.buttonText} bevel-btn opacity-85 hover:opacity-100`
                }`}
              >
                {preset.name}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onSelectPreset('flat')}
            title="Reset EQ to Flat"
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        </div>
      </div>

      {/* Real-time 10-band curve + vertical faders (horizontally scrollable on narrow mobile screens) */}
      <div className="overflow-x-auto retro-scroll pb-2 -mx-1 px-1">
        <div className={`grid grid-cols-11 gap-2 sm:gap-3 pt-1 min-w-[540px] ${enabled ? 'opacity-100' : 'opacity-45'}`}>
          {/* Preamp Slider */}
          <div className="flex flex-col items-center border-r border-white/10 pr-2">
            <span className="text-[11px] font-mono-tabular text-zinc-300 mb-2">
              {preamp > 0 ? `+${preamp.toFixed(0)}` : preamp.toFixed(0)}dB
            </span>
            <div className="relative h-28 flex items-center justify-center">
              <input
                type="range"
                min="-12"
                max="12"
                step="0.5"
                value={preamp}
                onChange={(e) => onPreampChange(Number(e.target.value))}
                aria-label="Preamp gain"
                className="retro-slider w-28 -rotate-90"
              />
            </div>
            <span className="mt-2 text-[11px] font-mono-tabular font-semibold text-zinc-200">PRE</span>
          </div>

          {/* 10 Frequency Band Faders */}
          {EQ_LABELS.map((label, idx) => {
            const val = bands[idx] ?? 0;
            return (
              <div key={label} className="flex flex-col items-center">
                <span className="text-[11px] font-mono-tabular text-zinc-400 mb-2">
                  {val > 0 ? `+${val.toFixed(0)}` : val.toFixed(0)}
                </span>
                <div className="relative h-28 flex items-center justify-center">
                  <input
                    type="range"
                    min="-12"
                    max="12"
                    step="0.5"
                    value={val}
                    onChange={(e) => onBandChange(idx, Number(e.target.value))}
                    aria-label={`${label} Hz equalizer band`}
                    className="retro-slider w-28 -rotate-90"
                  />
                </div>
                <span className="mt-2 text-[11px] font-mono-tabular text-zinc-300">{label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
