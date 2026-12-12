import { Check, ExternalLink, Plus } from 'lucide-react';

/**
 * Official Spotify Design & Branding Guidelines constants & components.
 * - Full logo minimum width: 70px
 * - Icon minimum size: 21px x 21px
 * - Exclusion zone: at least half the height of the icon on all sides
 * - Colorways: Spotify Green (#1ED760) strictly on black (#000000 / #191414) or white (#FFFFFF);
 *   monochrome White (#FFFFFF) on dark colored/textured backgrounds; Black (#000000) on light backgrounds.
 * - Artwork: uncropped square, 4px radius on small/medium devices, 8px on large devices, zero overlays.
 * - Links: strictly approved strings ("OPEN SPOTIFY", "PLAY ON SPOTIFY", "LISTEN ON SPOTIFY", "GET SPOTIFY FREE").
 */

export const SPOTIFY_BG_DARK = '#191414';
export const SPOTIFY_GREEN = '#1ED760';
export const SPOTIFY_HOME_URL = 'https://open.spotify.com';
export const SPOTIFY_SIGNUP_URL = 'https://www.spotify.com/signup';
export const SPOTIFY_PREMIUM_URL = 'https://www.spotify.com/premium';

export const SPOTIFY_PREMIUM_UPGRADE_MESSAGE =
  'Spotify Premium lets you play any track, podcast episode or audiobook, ad-free and with better audio quality. Go to spotify.com/premium to try it for free.';

export type SpotifyLogoColor = 'green' | 'white' | 'black';
export type SpotifyLinkLabel = 'OPEN SPOTIFY' | 'PLAY ON SPOTIFY' | 'LISTEN ON SPOTIFY' | 'GET SPOTIFY FREE';

const SPOTIFY_FONT_FAMILY = "system-ui, -apple-system, 'Helvetica Neue', Helvetica, Arial, sans-serif";

function getFillColor(color: SpotifyLogoColor): string {
  if (color === 'green') return SPOTIFY_GREEN;
  if (color === 'black') return '#000000';
  return '#FFFFFF';
}

interface SpotifyIconProps {
  /** Minimum 21px per Spotify Branding Guidelines */
  size?: number;
  /** Use 'green' ONLY on #000000/#191414 black or #FFFFFF white surfaces. Use 'white' on all other dark surfaces. */
  color?: SpotifyLogoColor;
  /** Adds clear exclusion zone equal to half the icon height */
  withExclusionZone?: boolean;
  className?: string;
}

export function SpotifyIcon({
  size = 22,
  color = 'white',
  withExclusionZone = false,
  className = '',
}: SpotifyIconProps) {
  const safeSize = Math.max(21, Math.round(size));
  const fill = getFillColor(color);
  const pad = withExclusionZone ? Math.ceil(safeSize * 0.5) : 0;

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
      style={pad > 0 ? { padding: `${pad}px` } : undefined}
      aria-hidden="true"
    >
      <svg
        width={safeSize}
        height={safeSize}
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="block shrink-0"
      >
        <path
          fill={fill}
          d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.508 17.302c-.216.354-.677.465-1.031.249-2.825-1.726-6.38-2.116-10.568-1.159-.404.092-.806-.161-.898-.565-.092-.404.16-.806.565-.898 4.583-1.048 8.514-.597 11.683 1.341.354.216.465.677.249 1.032zm1.47-3.271c-.272.442-.848.581-1.29.309-3.234-1.988-8.165-2.564-11.99-1.403-.497.151-1.022-.13-1.173-.627-.151-.497.13-1.021.627-1.173 4.37-1.326 9.8-.684 13.517 1.603.442.272.581.848.309 1.291zm.126-3.406C15.226 8.32 8.831 8.108 5.13 9.232c-.595.181-1.224-.155-1.405-.75-.181-.595.155-1.224.75-1.405 4.248-1.29 11.312-1.04 15.778 1.611.535.317.71 1.008.393 1.543-.317.535-1.009.71-1.542.394z"
        />
      </svg>
    </span>
  );
}

interface SpotifyFullLogoProps {
  /** Icon height in px (minimum 21px; guarantees full lockup >= 70px wide) */
  iconHeight?: number;
  /** Use 'green' ONLY on #000000/#191414 black or #FFFFFF white surfaces. Use 'white' on all other dark surfaces. */
  color?: SpotifyLogoColor;
  /** Applies exclusion zone equal to half the icon height on all sides */
  withExclusionZone?: boolean;
  className?: string;
}

export function SpotifyFullLogo({
  iconHeight = 24,
  color = 'white',
  withExclusionZone = true,
  className = '',
}: SpotifyFullLogoProps) {
  const safeHeight = Math.max(21, Math.round(iconHeight));
  const fill = getFillColor(color);
  const pad = withExclusionZone ? Math.ceil(safeHeight * 0.5) : 0;
  const fontSize = Math.round(safeHeight * 0.78);

  return (
    <span
      className={`inline-flex items-center shrink-0 select-none min-w-[70px] ${className}`}
      style={{
        gap: `${Math.round(safeHeight * 0.28)}px`,
        padding: pad > 0 ? `${pad}px` : undefined,
        fontFamily: SPOTIFY_FONT_FAMILY,
      }}
      aria-label="Spotify"
    >
      <SpotifyIcon size={safeHeight} color={color} />
      <span
        className="font-bold leading-none tracking-[-0.03em] whitespace-nowrap"
        style={{
          color: fill,
          fontSize: `${fontSize}px`,
        }}
      >
        Spotify
      </span>
    </span>
  );
}

interface SpotifyActionLinkProps {
  href?: string;
  label: SpotifyLinkLabel;
  showIcon?: boolean;
  iconColor?: SpotifyLogoColor;
  variant?: 'inline' | 'button';
  className?: string;
}

export function SpotifyActionLink({
  href,
  label,
  showIcon = false,
  iconColor = 'white',
  variant = 'inline',
  className = '',
}: SpotifyActionLinkProps) {
  const safeHref =
    href && /^https?:\/\/([a-z0-9-]+\.)?spotify\.com(\/|$)/i.test(href)
      ? href
      : label === 'GET SPOTIFY FREE'
        ? SPOTIFY_SIGNUP_URL
        : SPOTIFY_HOME_URL;

  if (variant === 'button') {
    return (
      <a
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        style={{ fontFamily: SPOTIFY_FONT_FAMILY }}
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-sm bg-[#191414] border border-white/20 hover:border-white/50 text-white text-[11px] font-semibold tracking-wide whitespace-nowrap shrink-0 transition-colors ${className}`}
      >
        {showIcon && <SpotifyIcon size={21} color={iconColor} />}
        <span>{label}</span>
        <ExternalLink className="w-3 h-3 opacity-80 shrink-0" />
      </a>
    );
  }

  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      style={{ fontFamily: SPOTIFY_FONT_FAMILY }}
      className={`inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-white/90 hover:text-white underline underline-offset-4 decoration-white/30 hover:decoration-white whitespace-nowrap shrink-0 transition-colors ${className}`}
    >
      {showIcon && <SpotifyIcon size={21} color={iconColor} />}
      <span>{label}</span>
      <ExternalLink className="w-3 h-3 opacity-80 shrink-0" />
    </a>
  );
}

interface SpotifyArtworkProps {
  src?: string;
  alt: string;
  sizeClass?: string;
  href?: string;
}

/**
 * Uncropped, unblurred, non-animated square Spotify artwork with
 * 4px radius on small/medium devices and 8px radius on large devices.
 * Never renders overlays, badges, or icons on top of artwork.
 */
export function SpotifyArtwork({ src, alt, sizeClass = 'w-10 h-10', href }: SpotifyArtworkProps) {
  const content = src ? (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      className={`${sizeClass} aspect-square rounded-[4px] lg:rounded-[8px] object-contain bg-[#191414] shrink-0 block`}
    />
  ) : (
    <div
      className={`${sizeClass} aspect-square rounded-[4px] lg:rounded-[8px] bg-[#191414] border border-white/15 flex items-center justify-center shrink-0`}
      aria-hidden="true"
    >
      <SpotifyIcon size={21} color="white" />
    </div>
  );

  if (href && /^https?:\/\/([a-z0-9-]+\.)?spotify\.com(\/|$)/i.test(href)) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={`Open ${alt} on Spotify`}
        className="shrink-0 block focus-visible:outline-2 focus-visible:outline-white rounded-[4px] lg:rounded-[8px]"
      >
        {content}
      </a>
    );
  }

  return content;
}

export function SpotifyExplicitBadge() {
  return (
    <span
      title="Explicit content"
      aria-label="Explicit"
      style={{ fontFamily: SPOTIFY_FONT_FAMILY }}
      className="inline-flex items-center justify-center px-1 min-w-[16px] h-[16px] rounded-[2px] bg-white/85 text-[#191414] text-[10px] font-bold leading-none shrink-0 select-none"
    >
      E
    </span>
  );
}

interface SpotifyLikeButtonProps {
  liked: boolean;
  busy?: boolean;
  isEpisode?: boolean;
  onClick: () => void;
}

/**
 * Official Spotify Like button using the '+' circle icon (unliked)
 * transitioning to active checkmark state (liked). Signals directly to Spotify.
 */
export function SpotifyLikeButton({ liked, busy = false, isEpisode = false, onClick }: SpotifyLikeButtonProps) {
  const label = liked
    ? isEpisode
      ? 'Remove from New Episodes on Spotify'
      : 'Remove from Liked Songs on Spotify'
    : isEpisode
      ? 'Add to New Episodes on Spotify'
      : 'Add to Liked Songs on Spotify';

  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      aria-label={label}
      aria-pressed={liked}
      title={label}
      className={`h-7 w-7 rounded-full flex items-center justify-center border transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
        liked
          ? 'bg-[#1ED760] border-[#1ED760] text-[#191414] hover:brightness-110'
          : 'bg-transparent border-white/60 text-white hover:border-white hover:bg-white/10'
      }`}
    >
      {liked ? <Check className="w-3.5 h-3.5 stroke-[2.75]" /> : <Plus className="w-3.5 h-3.5 stroke-[2.5]" />}
    </button>
  );
}
