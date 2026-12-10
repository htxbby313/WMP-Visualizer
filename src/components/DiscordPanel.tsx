import { useState } from 'react';
import { Check, Copy, ExternalLink, Maximize2, Radio, Sparkles, Terminal, Users } from 'lucide-react';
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
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);

  const copyValue = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      onNotify(`Copied ${label}.`);
      window.setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      onNotify('Could not copy to clipboard.');
    }
  };

  const handleCreateRoom = () => {
    const code = `room-${Math.random().toString(36).slice(2, 8)}`;
    onStartRoom(code);
  };

  const handleJoinRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim().replace(/[^A-Za-z0-9_-]/g, '');
    if (cleaned.length < 2) {
      onNotify('Enter a room code (at least 2 letters or numbers).');
      return;
    }
    onStartRoom(cleaned);
    setJoinCode('');
  };

  const handleRegisterSlashCommand = async () => {
    setRegistering(true);
    try {
      const resp = await fetch('/api/discord/register-commands', { method: 'POST' });
      const data = (await resp.json()) as { ok?: boolean; commandName?: string; commands?: string[]; error?: string };
      if (!resp.ok || !data.ok) {
        onNotify(data.error || 'Could not register Discord commands.');
      } else {
        const list =
          data.commands && data.commands.length > 0
            ? data.commands.map((c) => `/${c}`).join(', ')
            : `/${data.commandName || 'visualizer'}`;
        onNotify(`Registered Discord commands: ${list}`);
      }
    } catch {
      onNotify('Could not reach the server to register Discord commands.');
    } finally {
      setRegistering(false);
    }
  };

  const shareRoomUrl =
    roomId && typeof window !== 'undefined'
      ? `${window.location.origin}/?room=${encodeURIComponent(roomId)}`
      : '';

  return (
    <div className="space-y-6">
      {/* 1. Live Synced Visualizer Room */}
      <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5 sm:p-6 space-y-5`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <Radio className="w-5 h-5 text-indigo-400" />
              <span>Discord VC Visualizer &amp; Queue</span>
            </h2>
            <p className="text-sm text-slate-400 max-w-2xl">
              Call <span className="font-mono text-slate-200">/visualizer</span> in any Voice Channel so everyone sees
              the full-screen visualizer with the beveled ribbon, and queue tracks together using{' '}
              <span className="font-mono text-slate-200">V!P</span>,{' '}
              <span className="font-mono text-slate-200">V!Next</span>, or{' '}
              <span className="font-mono text-slate-200">/vp</span> &amp;{' '}
              <span className="font-mono text-slate-200">/vnext</span>.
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

        {/* Active Room / Watch Party Sync */}
        <div className="border-t border-white/10 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7 space-y-3">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-sky-400" />
              <span>Live Shared Room Sync</span>
            </h3>

            {roomId ? (
              <div className="border border-white/10 bg-black/35 rounded-md p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-white">
                      {inDiscord ? `Discord Channel: ${channelName || 'Voice Channel'}` : `Room: ${roomId}`}
                    </p>
                    <p className="text-xs text-slate-400">
                      {roomConnected
                        ? `${Math.max(1, participants.length)} ${participants.length === 1 ? 'person' : 'people'} synced in real time — changing style or color updates everyone's screen.`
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
                      className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-black/60 border border-white/15 rounded-sm text-slate-300"
                    />
                    <button
                      type="button"
                      onClick={() => void copyValue('shareRoom', shareRoomUrl, 'shared room link')}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-sm cursor-pointer shrink-0 ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
                    >
                      {copiedField === 'shareRoom' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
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
                          <img src={p.avatarUrl} alt="" className="w-4 h-4 rounded-full object-cover" />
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
            <p className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-sky-400" />
              <span>How calling it in VC works</span>
            </p>
            <ol className="text-xs text-slate-400 space-y-1.5 list-decimal list-inside leading-relaxed">
              <li>
                Run <span className="font-mono text-slate-200">/visualizer</span> in a Discord Voice Channel to open
                the live visualizer + beveled transport ribbon for everyone in the VC.
              </li>
              <li>
                Queue and skip songs like Jockie Bot with the ribbon&apos;s{' '}
                <span className="font-mono text-slate-200">V!</span> bar (<span className="font-mono text-slate-200">V!P &lt;song&gt;</span>,{' '}
                <span className="font-mono text-slate-200">V!Next</span>,{' '}
                <span className="font-mono text-slate-200">V!Pause</span>,{' '}
                <span className="font-mono text-slate-200">V!Style</span>) or slash commands{' '}
                <span className="font-mono text-slate-200">/vp</span>,{' '}
                <span className="font-mono text-slate-200">/vnext</span>,{' '}
                <span className="font-mono text-slate-200">/vpause</span>,{' '}
                <span className="font-mono text-slate-200">/vqueue</span>.
              </li>
              <li>
                Minimize Discord&apos;s Activity tile to Picture-in-Picture and the ribbon auto-hides so only the pure
                visualizer plays.
              </li>
            </ol>
          </div>
        </div>
      </section>

      {/* 2. Discord Developer Portal Setup Guide */}
      <section className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-5 sm:p-6 space-y-5`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-white">Connect Your Discord App</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Paste these exact URLs into the Discord Developer Portal, then add your app keys in Settings &rarr; Secrets.
            </p>
          </div>
          <a
            href="https://discord.com/developers/applications"
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-sm ${skin.buttonBg} ${skin.buttonText} bevel-btn shrink-0 self-start`}
          >
            <span>Discord Developer Portal</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {/* Copyable Portal URLs */}
        <div className="grid grid-cols-1 gap-3">
          {[
            {
              key: 'mapping',
              label: '1. Activities -> URL Mappings -> Root (/) Target',
              value: discordConfig?.urlMappingTarget || (typeof window !== 'undefined' ? window.location.host : ''),
              hint: 'Enable Activities in the Discord Developer Portal and map "/" to this host.',
            },
            {
              key: 'interactions',
              label: '2. General Information -> Interactions Endpoint URL (for /visualizer)',
              value:
                discordConfig?.interactionsUrl ||
                (typeof window !== 'undefined' ? `${window.location.origin}/api/discord/interactions` : ''),
              hint: 'Requires DISCORD_PUBLIC_KEY in Secrets so Discord can verify signed requests.',
            },
            {
              key: 'oauth',
              label: '3. OAuth2 -> Redirects',
              value:
                discordConfig?.oauthCallbackUrl ||
                (typeof window !== 'undefined' ? `${window.location.origin}/auth/discord/callback` : ''),
              hint: 'Used for Discord Activity sign-in.',
            },
            {
              key: 'terms',
              label: '4. General Information -> Terms of Service URL',
              value:
                (discordConfig?.appUrl
                  ? `${discordConfig.appUrl}/terms`
                  : typeof window !== 'undefined'
                    ? `${window.location.origin}/terms`
                    : ''),
              hint: 'Direct public Terms of Service page for Discord & Spotify app review.',
            },
            {
              key: 'privacy',
              label: '5. General Information -> Privacy Policy URL',
              value:
                (discordConfig?.appUrl
                  ? `${discordConfig.appUrl}/privacy`
                  : typeof window !== 'undefined'
                    ? `${window.location.origin}/privacy`
                    : ''),
              hint: 'Direct public Privacy Policy page for Discord & Spotify app review.',
            },
          ].map((item) => (
            <div key={item.key} className="border border-white/10 bg-black/30 rounded-md p-3.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-200">{item.label}</span>
                <button
                  type="button"
                  onClick={() => void copyValue(item.key, item.value, item.label)}
                  className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300 cursor-pointer shrink-0"
                >
                  {copiedField === item.key ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedField === item.key ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <p className="text-xs font-mono text-slate-300 break-all bg-black/50 px-2.5 py-1.5 rounded-sm border border-white/10">
                {item.value}
              </p>
              <p className="text-[11px] text-slate-400">{item.hint}</p>
            </div>
          ))}
        </div>

        {/* Secrets Checklist & Slash Command Registration */}
        <div className="border-t border-white/10 pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-300">Required Secrets (Settings &rarr; Secrets)</p>
            <div className="flex flex-wrap gap-2 text-[11px] font-mono">
              <span
                className={`px-2 py-1 rounded-sm border ${
                  discordConfig?.configured
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-white/15 bg-black/40 text-slate-400'
                }`}
              >
                DISCORD_CLIENT_ID &amp; DISCORD_CLIENT_SECRET {discordConfig?.configured ? 'Ready' : 'Not set'}
              </span>
              <span
                className={`px-2 py-1 rounded-sm border ${
                  discordConfig?.interactionsConfigured
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-white/15 bg-black/40 text-slate-400'
                }`}
              >
                DISCORD_PUBLIC_KEY {discordConfig?.interactionsConfigured ? 'Ready' : 'Not set'}
              </span>
              <span
                className={`px-2 py-1 rounded-sm border ${
                  discordConfig?.botConfigured
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-white/15 bg-black/40 text-slate-400'
                }`}
              >
                DISCORD_BOT_TOKEN {discordConfig?.botConfigured ? 'Ready' : 'Optional'}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={registering}
            onClick={() => void handleRegisterSlashCommand()}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-sm cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${skin.accentBgClass}`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span>{registering ? 'Registering...' : 'Register Discord Commands'}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
