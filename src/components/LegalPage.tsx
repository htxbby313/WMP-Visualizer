import { ArrowLeft, FileText, ShieldCheck } from 'lucide-react';
import type { PlayerSkinConfig } from '../lib/skins';

export type LegalDocKind = 'terms' | 'privacy';

interface LegalPageProps {
  doc: LegalDocKind;
  skin: PlayerSkinConfig;
  onSwitchDoc: (doc: LegalDocKind) => void;
  onBack: () => void;
}

const EFFECTIVE_DATE = 'December 9, 2026';

export function LegalPage({ doc, skin, onSwitchDoc, onBack }: LegalPageProps) {
  return (
    <article className={`border ${skin.chassisBorder} ${skin.panelBg} rounded-lg p-6 sm:p-8 max-w-4xl mx-auto space-y-6`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-5">
        <button
          type="button"
          onClick={onBack}
          className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-sm cursor-pointer ${skin.buttonBg} ${skin.buttonText} bevel-btn`}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Visualizer</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onSwitchDoc('terms')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-sm cursor-pointer ${
              doc === 'terms' ? skin.accentBgClass : `${skin.buttonBg} ${skin.buttonText} bevel-btn`
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Terms of Service</span>
          </button>
          <button
            type="button"
            onClick={() => onSwitchDoc('privacy')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-sm cursor-pointer ${
              doc === 'privacy' ? skin.accentBgClass : `${skin.buttonBg} ${skin.buttonText} bevel-btn`
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Privacy Policy</span>
          </button>
        </div>
      </div>

      {doc === 'terms' ? (
        <div className="space-y-6 text-sm text-slate-300 leading-relaxed">
          <header className="space-y-1">
            <h1 className="font-display text-2xl font-bold text-white">Terms of Service</h1>
            <p className="text-xs text-slate-400">WMP Visualizer &middot; Effective {EFFECTIVE_DATE}</p>
          </header>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">1. Acceptance of Terms</h2>
            <p>
              By accessing or using WMP Visualizer on the web, as an installed app, or inside Discord via the{' '}
              <span className="font-mono text-slate-200">/visualizer</span> command and Discord Activities, you agree to
              these Terms of Service. If you do not agree, do not use the service.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">2. Description of the Service</h2>
            <p>
              WMP Visualizer is a real-time browser audio visualizer and media player interface. It supports built-in
              audio tracks, local audio files loaded on your device, live browser tab or system audio analysis,
              automatic playback sync and metadata display for connected music services, and real-time shared
              visualizer rooms in Discord or on the web.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">3. Live Audio Capture &amp; Streaming Notice</h2>
            <p>
              Visualizers react automatically whenever you play a song—using direct real-time frequency analysis for
              local files, previews, built-in tracks, and live captured audio, and tempo/energy sync for connected
              remote streaming players.
            </p>
            <p>
              Because third-party streaming services such as Spotify do not expose raw PCM audio streams to web
              visualizers for DRM and licensing reasons, you can optionally click{' '}
              <strong className="text-slate-200">Capture Live Audio</strong> to share your music browser tab or system
              audio for direct beat-by-beat, vocal, and instrument frequency reactivity. WMP Visualizer never accesses
              or listens to your microphone, and captured audio is analyzed strictly inside your browser without being
              recorded, uploaded, or stored.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">4. Third-Party Platforms &amp; Content</h2>
            <p>
              WMP Visualizer integrates with third-party platforms including Discord, Spotify, Apple Music, SoundCloud,
              and other music links you paste. WMP Visualizer is an independent application and is not affiliated with,
              endorsed by, or sponsored by Microsoft, Discord, Spotify, Apple, or SoundCloud.
            </p>
            <p>
              WMP Visualizer does not host, copy, download, or redistribute copyrighted music files. Any audio you play
              from local files or third-party streaming services remains subject to the terms and licensing rules of
              those respective platforms.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">5. Acceptable Use</h2>
            <p>You agree not to:</p>
            <ul className="list-disc list-inside space-y-1 text-slate-400">
              <li>Abuse, flood, disrupt, or attempt to gain unauthorized access to our servers or live sync rooms.</li>
              <li>Use automated scrapers, bots, or excessive requests that degrade availability for other users.</li>
              <li>Violate Discord&apos;s Community Guidelines, Spotify&apos;s Terms of Use, or applicable law while using the app.</li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">6. Photosensitivity Notice</h2>
            <p>
              WMP Visualizer renders dynamic, audio-reactive light patterns and motion. If you are sensitive to flashing
              lights or rapid motion, enable your operating system&apos;s &ldquo;Reduce Motion&rdquo; accessibility
              setting (which WMP Visualizer respects automatically) or discontinue use immediately if you feel discomfort.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">7. Disclaimer &amp; Limitation of Liability</h2>
            <p>
              WMP Visualizer is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo; without warranties of any
              kind, express or implied. To the fullest extent permitted by law, the operators of WMP Visualizer are not
              liable for any indirect, incidental, or consequential damages, service interruptions, or third-party API
              changes affecting connected accounts.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">8. Changes to These Terms</h2>
            <p>
              We may update these Terms of Service as features evolve. Continued use of WMP Visualizer after updates are
              posted constitutes acceptance of the revised terms.
            </p>
          </section>
        </div>
      ) : (
        <div className="space-y-6 text-sm text-slate-300 leading-relaxed">
          <header className="space-y-1">
            <h1 className="font-display text-2xl font-bold text-white">Privacy Policy</h1>
            <p className="text-xs text-slate-400">WMP Visualizer &middot; Effective {EFFECTIVE_DATE}</p>
          </header>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">1. Privacy-First Summary</h2>
            <p>
              WMP Visualizer is designed to work with minimal data. You do not need to create an account to use the
              visualizer, we do not run third-party advertising trackers, and we never sell or rent user information.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">2. Local Audio Processing</h2>
            <p>
              All audio visualization for local music files and live browser tab or system audio happens entirely inside
              your browser using the Web Audio API. WMP Visualizer never accesses your microphone, and your audio files
              or captured playback audio are never recorded, transmitted to, or stored on our servers.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">3. Information Processed by Optional Integrations</h2>
            <ul className="list-disc list-inside space-y-2 text-slate-400">
              <li>
                <strong className="text-slate-200">Discord Activity &amp; /visualizer Command:</strong> When launched in
                Discord, WMP Visualizer receives your Discord display name, avatar URL (if permitted), and the voice or
                text channel identifier strictly to synchronize visualizer style, color, and active participant presence
                with others in the same channel. Room state is stored temporarily in server memory and automatically
                discarded after everyone leaves.
              </li>
              <li>
                <strong className="text-slate-200">Spotify &amp; SoundCloud (Optional OAuth):</strong> If you choose to
                connect your Spotify or SoundCloud account, our server exchanges your OAuth authorization code for
                temporary access tokens held in server memory to display your currently playing track metadata and send
                playback commands you click. Tokens are never written to a permanent database or shared with third
                parties.
              </li>
              <li>
                <strong className="text-slate-200">Music Links &amp; Search:</strong> When you paste a music URL or
                search Apple Music previews, the query is forwarded to the respective platform&apos;s public metadata
                endpoint solely to fetch track title, artist, artwork, or preview links.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">4. Local Device Storage</h2>
            <p>
              WMP Visualizer uses your browser&apos;s local storage (<span className="font-mono text-slate-200">localStorage</span>)
              to remember your selected visualizer mode, color theme, window skin, and equalizer preset on your device.
              This preference data never leaves your browser unless you join a live shared room.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">5. Data Retention &amp; Deletion</h2>
            <p>
              Because OAuth sessions and Discord shared room state live only in temporary server memory, they expire and
              are deleted automatically when you disconnect, leave a room, or the server restarts. You can also:
            </p>
            <ul className="list-disc list-inside space-y-1 text-slate-400">
              <li>Disconnect Spotify or SoundCloud anytime from the Platforms tab.</li>
              <li>Revoke WMP Visualizer&apos;s access anytime in your Discord or Spotify account settings.</li>
              <li>Clear your browser&apos;s site storage to remove locally saved preferences.</li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">6. Children&apos;s Privacy</h2>
            <p>
              WMP Visualizer is not directed to children under the age of 13 (or the minimum age required to use Discord
              or connected music services in your jurisdiction), and we do not knowingly collect personal information
              from children.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-semibold text-white">7. Policy Updates</h2>
            <p>
              If our data practices change, we will update this Privacy Policy and its effective date at the top of this
              page.
            </p>
          </section>
        </div>
      )}
    </article>
  );
}
