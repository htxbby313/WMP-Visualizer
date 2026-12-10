import { useState } from 'react';
import { Check, Copy, Download, Laptop, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { PlayerSkinConfig } from '../lib/skins';

interface PWAInstallButtonProps {
  skin: PlayerSkinConfig;
  compact?: boolean;
  onInstalled?: () => void;
}

export function PWAInstallButton({ skin, compact = false, onInstalled }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Suppress install prompt when already running as an installed desktop/mobile app
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        onInstalled?.();
      }
      return;
    }
    setShowGuide(true);
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className={`inline-flex items-center justify-center gap-1.5 rounded-sm font-medium cursor-pointer whitespace-nowrap shrink-0 min-h-[40px] sm:min-h-[34px] ${
          compact ? 'px-3 py-1.5 text-xs' : 'px-3.5 py-2 text-xs'
        } ${
          isInstallable
            ? `${skin.accentBgClass} font-semibold`
            : `${skin.buttonBg} ${skin.buttonText} bevel-btn`
        }`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{isIOS ? 'Install on iOS' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className={`w-full sm:max-w-md border ${skin.chassisBorder} ${skin.panelBg} rounded-t-2xl sm:rounded-md p-5 sm:p-6 shadow-2xl space-y-4`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="pwa-install-title" className="font-display text-lg font-bold text-white">
                  Install WMP Visualizer
                </h3>
                <p className="mt-1 text-xs text-zinc-400">
                  Run WMP Visualizer as a standalone desktop window or mobile home-screen app with offline visualizer and local file playback.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs text-zinc-300 border-t border-white/10 pt-4">
              {/* iOS Safari */}
              <div className={isIOS ? 'p-3 rounded-sm bg-white/[0.05] border border-white/15' : ''}>
                <p className="font-semibold text-white flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-zinc-300 shrink-0" />
                  <span>iPhone &amp; iPad (Safari)</span>
                </p>
                <ol className="mt-1.5 space-y-1 text-zinc-400 list-decimal list-inside leading-relaxed">
                  <li>
                    Open this app URL in Safari and tap <strong className="text-zinc-200 inline-flex items-center gap-0.5"><Share className="w-3 h-3 inline" /> Share</strong>.
                  </li>
                  <li>
                    Scroll down and tap <strong className="text-zinc-200">Add to Home Screen</strong>, then tap <strong className="text-zinc-200">Add</strong>.
                  </li>
                </ol>
              </div>

              {/* Android */}
              <div className={isAndroid ? 'p-3 rounded-sm bg-white/[0.05] border border-white/15' : ''}>
                <p className="font-semibold text-white flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-zinc-300 shrink-0" />
                  <span>Android (Chrome / Edge)</span>
                </p>
                <p className="mt-1 text-zinc-400 leading-relaxed">
                  Open the browser menu (<strong className="text-zinc-200">⋮</strong>) and tap <strong className="text-zinc-200">Install app</strong> or <strong className="text-zinc-200">Add to Home screen</strong>.
                </p>
              </div>

              {/* Desktop */}
              <div className={!isIOS && !isAndroid ? 'p-3 rounded-sm bg-white/[0.05] border border-white/15' : ''}>
                <p className="font-semibold text-white flex items-center gap-2">
                  <Laptop className="w-4 h-4 text-zinc-300 shrink-0" />
                  <span>macOS, Windows &amp; Linux Desktop</span>
                </p>
                <p className="mt-1 text-zinc-400 leading-relaxed">
                  Open WMP Visualizer in its own browser tab: in Chrome or Edge click the <strong className="text-zinc-200">Install</strong> icon in the address bar; in macOS Safari choose <strong className="text-zinc-200">File &gt; Add to Dock</strong>.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className={`flex-1 inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 text-xs font-medium rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUrl ? 'App Link Copied' : 'Copy App Link for Phone'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className={`min-h-[44px] px-4 py-2 text-xs font-semibold rounded-sm cursor-pointer ${skin.accentBgClass}`}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
