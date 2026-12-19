import { useState, type FormEvent } from 'react';
import { Check, Copy, ExternalLink, Maximize2, Radio, Sparkles, Users } from 'lucide-react';
import type { PlayerSkinConfig } from '../lib/skins';
import type { DiscordConfigInfo, RoomParticipant } from '../types/player';

interface DiscordPanelProps {
  skin: PlayerSkinConfig;
  discordConfig: DiscordConfigInfo | null;
  inDiscord: boolean;
  channelName: string | null;
  roomId: string | null;
  roomConnected: boolean;
  participants: RoomParticipant[];
  discordPreviewMode: boolean;
  onStartRoom: (roomId: string) => void;
  onLeaveRoom: () => void;
  onToggleDiscordPreview: () => void;
  onNotify: (msg: string) => void;
}

export function DiscordPanel({
  skin,
  discordConfig,
  inDiscord,
  channelName,
  roomId,
  roomConnected,
  participants,
  discordPreviewMode,
  onStartRoom,
  onLeaveRoom,
  onToggleDiscordPreview,
  onNotify,
}: DiscordPanelProps) {
  const [joinCode, setJoinCode] = useState('');
  const [copiedInvite, setCopiedInvite] = useState(false);

  const copyShareUrl = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedInvite(true);
      onNotify('Copied shared room link.');
      window.setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      onNotify('Could not copy automatically. Please select and copy the link.');
    }
  };

  const handleCreateRoom = () => {
    const code = `room-${Math.random().toString(36).slice(2, 8)}`;
    onStartRoom(code);
  };

  const handleJoinRoom = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim().replace(/[^A-Za-z0-9_-]/g, '');
    if (cleaned.length < 2) {
      onNotify('Enter a room code (at least 2 letters or numbers).');
      return;
    }
    onStartRoom(cleaned);
    setJoinCode('');
  };

  const shareRoomUrl =
    roomId && typeof window !== 'undefined'
      ? `${window.location.origin}/?room=${encodeURIComponent(roomId)}`
      : '';

  return (
    <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5 sm:p-6 space-y-5`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-lg font-bold text-white flex items-center gap-2">
            <Radio className="w-5 h-5 text-indigo-400" />
            <span>Discord VC Visualizer &amp; Shared Rooms</span>
          </h1>
          <p className="text-sm text-slate-400 max-w-2xl">
            Call <span className="font-mono text-slate-200">/visualizer</span> in any Voice Channel so everyone sees
            the full-screen visualizer, or start a live shared room in your browser.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {discordConfig?.installUrl && (
            <a
              href={discordConfig.installUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-sm whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
            >
              <span>Add to Discord</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
          <button
            type="button"
            onClick={onToggleDiscordPreview}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-sm cursor-pointer whitespace-nowrap ${skin.accentBgClass}`}
          >
            <Maximize2 className="w-4 h-4" />
            <span>{discordPreviewMode ? 'Exit Discord Screen View' : 'Preview Discord Screen'}</span>
          </button>
        </div>
      </div>

      {discordConfig && (!discordConfig.configured || !discordConfig.interactionsConfigured) && (
        <div className="border border-amber-500/30 bg-amber-950/25 rounded-md p-4 space-y-2.5 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="font-semibold text-amber-200">
              Discord Activity setup incomplete in <code className="text-amber-100">.env</code>
            </p>
            <button
              type="button"
              onClick={() => void copyShareUrl(discordConfig.urlMappingTarget)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-sm cursor-pointer shrink-0 ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
            >
              <Copy className="w-3 h-3" aria-hidden="true" />
              <span>Copy URL Mapping Target</span>
            </button>
          </div>
          <p className="text-slate-300 leading-relaxed">
            Set <code className="text-amber-100">APP_URL</code> to a public HTTPS URL (tunnel or deployed host), add{' '}
            <code className="text-amber-100">DISCORD_CLIENT_ID</code>,{' '}
            <code className="text-amber-100">DISCORD_CLIENT_SECRET</code>,{' '}
            <code className="text-amber-100">DISCORD_PUBLIC_KEY</code>, and{' '}
            <code className="text-amber-100">DISCORD_BOT_TOKEN</code> to <code>.env</code>, then map{' '}
            <code className="text-emerald-300">/ -&gt; {discordConfig.urlMappingTarget}</code> in the Discord Developer Portal.
          </p>
          <details className="text-[11px] text-slate-400">
            <summary className="cursor-pointer text-slate-300 hover:text-white select-none">
              Discord Developer Portal Endpoints
            </summary>
            <ul className="mt-2 space-y-1 pl-3 border-l border-white/15 font-mono text-slate-300">
              <li>Interactions Endpoint: {discordConfig.interactionsUrl}</li>
              <li>OAuth2 Redirect URI: {discordConfig.oauthCallbackUrl}</li>
            </ul>
          </details>
        </div>
      )}

      <div className="border-t border-white/10 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-3">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-sky-400" />
            <span>Live Shared Room Sync</span>
          </h2>

          {roomId ? (
            <div className="border border-white/10 bg-black/35 rounded-md p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-medium text-white">
                    {inDiscord ? `Discord Channel: ${channelName || 'Voice Channel'}` : `Room: ${roomId}`}
                  </p>
                  <p className="text-xs text-slate-400">
                    {roomConnected
                      ? `${Math.max(1, participants.length)} ${participants.length === 1 ? 'person' : 'people'} synced in real time.`
                      : 'Connecting to live room...'}
                  </p>
                </div>
                {!inDiscord && (
                  <button
                    type="button"
                    onClick={onLeaveRoom}
                    className="px-3 py-1.5 text-xs font-medium rounded-sm bg-white/10 hover:bg-white/15 text-slate-200 cursor-pointer"
                  >
                    Leave Room
                  </button>
                )}
              </div>

              {!inDiscord && shareRoomUrl && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareRoomUrl}
                    aria-label="Shared room invite link"
                    className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-black/60 border border-white/15 rounded-sm text-slate-300"
                  />
                  <button
                    type="button"
                    onClick={() => void copyShareUrl(shareRoomUrl)}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-sm cursor-pointer shrink-0 ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                  >
                    {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>Copy Invite</span>
                  </button>
                </div>
              )}

              {participants.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {participants.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-sm bg-white/8 text-slate-200 border border-white/10"
                    >
                      {p.avatarUrl && (
                        <img src={p.avatarUrl} alt="" width={16} height={16} className="w-4 h-4 rounded-full object-cover" />
                      )}
                      <span>{p.name}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={handleCreateRoom}
                className={`px-4 py-2.5 text-sm font-semibold rounded-sm cursor-pointer whitespace-nowrap ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
              >
                Start a Shared Room
              </button>
              <form onSubmit={handleJoinRoom} className="flex-1 flex gap-2">
                <input
                  type="text"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  placeholder="Or enter a room code..."
                  aria-label="Room code"
                  className="flex-1 min-w-0 px-3 py-2 text-sm bg-black/50 border border-white/15 rounded-sm text-white placeholder:text-slate-500"
                />
                <button
                  type="submit"
                  className={`px-4 py-2 text-sm font-medium rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                >
                  Join
                </button>
              </form>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 border border-white/10 bg-black/30 rounded-md p-4 space-y-2.5">
          <h2 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-sky-400" />
            <span>VC Commands</span>
          </h2>
          <ol className="text-xs text-slate-400 space-y-1.5 list-decimal list-inside leading-relaxed">
            <li>
              Run <span className="font-mono text-slate-200">/visualizer</span> in a Voice Channel to launch the
              synced stage.
            </li>
            <li>
              Use the <span className="font-mono text-slate-200">V!</span> bar (<span className="font-mono text-slate-200">V!P &lt;song&gt;</span>,{' '}
              <span className="font-mono text-slate-200">V!Next</span>,{' '}
              <span className="font-mono text-slate-200">V!Pause</span>,{' '}
              <span className="font-mono text-slate-200">V!Style</span>) or slash commands{' '}
              <span className="font-mono text-slate-200">/vp</span>, <span className="font-mono text-slate-200">/vnext</span>,{' '}
              <span className="font-mono text-slate-200">/vpause</span>, <span className="font-mono text-slate-200">/vqueue</span>.
            </li>
            <li>
              In Discord Picture-in-Picture mode, controls auto-hide so only the visualizer plays.
            </li>
          </ol>
        </div>
      </div>
    </section>
  );
}
