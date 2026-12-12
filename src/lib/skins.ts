import type {
  EqPreset,
  PlayerSkinId,
  Track,
  VisualizerColorId,
  VisualizerColorSpec,
  VisualizerMode,
} from '../types/player';

export interface PlayerSkinConfig {
  id: PlayerSkinId;
  name: string;
  era: string;
  appBg: string;
  chassisBg: string;
  chassisBorder: string;
  panelBg: string;
  lcdBg: string;
  lcdText: string;
  lcdDim: string;
  accentHex: string;
  accentSecondaryHex: string;
  accentTextClass: string;
  accentBgClass: string;
  orbGradient: string;
  buttonBg: string;
  buttonText: string;
  textPrimary: string;
  textSecondary: string;
  visualizerPalette: [string, string, string, string];
}

export const PLAYER_SKINS: Record<PlayerSkinId, PlayerSkinConfig> = {
  'wmp-chrome': {
    id: 'wmp-chrome',
    name: 'Classic Blue',
    era: 'Classic',
    appBg: 'bg-[#070a10]',
    chassisBg: 'bg-gradient-to-b from-[#1f293b] via-[#131a27] to-[#0b1019]',
    chassisBorder: 'border-[#334666]/80',
    panelBg: 'bg-[#0d131f]',
    lcdBg: 'bg-[#040811]',
    lcdText: 'text-[#7dd3fc]',
    lcdDim: 'text-[#38bdf8]/65',
    accentHex: '#38bdf8',
    accentSecondaryHex: '#6366f1',
    accentTextClass: 'text-[#7dd3fc]',
    accentBgClass: 'bg-gradient-to-b from-[#38bdf8] to-[#2563eb] text-white',
    orbGradient: 'from-[#60a5fa] via-[#2563eb] to-[#1d4ed8]',
    buttonBg: 'bg-gradient-to-b from-[#2b3952] to-[#1a2334] hover:from-[#344666] hover:to-[#202c42]',
    buttonText: 'text-slate-100',
    textPrimary: 'text-slate-100',
    textSecondary: 'text-slate-400',
    visualizerPalette: ['#38bdf8', '#818cf8', '#22d3ee', '#c084fc'],
  },
  'itunes-brushed': {
    id: 'itunes-brushed',
    name: 'Brushed Silver',
    era: 'Metallic',
    appBg: 'bg-[#0c0e12]',
    chassisBg: 'bg-gradient-to-b from-[#343942] via-[#23272e] to-[#171a20]',
    chassisBorder: 'border-[#4f5664]/80',
    panelBg: 'bg-[#14171c]',
    lcdBg: 'bg-[#080a0e]',
    lcdText: 'text-[#93c5fd]',
    lcdDim: 'text-[#93c5fd]/60',
    accentHex: '#60a5fa',
    accentSecondaryHex: '#34d399',
    accentTextClass: 'text-[#93c5fd]',
    accentBgClass: 'bg-gradient-to-b from-[#60a5fa] to-[#3b82f6] text-white',
    orbGradient: 'from-[#93c5fd] via-[#3b82f6] to-[#1e40af]',
    buttonBg: 'bg-gradient-to-b from-[#454b56] to-[#2c3038] hover:from-[#525966] hover:to-[#353a44]',
    buttonText: 'text-zinc-100',
    textPrimary: 'text-zinc-100',
    textSecondary: 'text-zinc-400',
    visualizerPalette: ['#60a5fa', '#34d399', '#a78bfa', '#f8fafc'],
  },
  'winamp-graphite': {
    id: 'winamp-graphite',
    name: 'Dark Studio',
    era: 'Classic',
    appBg: 'bg-[#090b0d]',
    chassisBg: 'bg-gradient-to-b from-[#242930] via-[#181c22] to-[#111418]',
    chassisBorder: 'border-[#38404c]/80',
    panelBg: 'bg-[#111419]',
    lcdBg: 'bg-[#050a07]',
    lcdText: 'text-[#4ade80]',
    lcdDim: 'text-[#22c55e]/60',
    accentHex: '#34d399',
    accentSecondaryHex: '#38bdf8',
    accentTextClass: 'text-[#4ade80]',
    accentBgClass: 'bg-gradient-to-b from-[#34d399] to-[#059669] text-white',
    orbGradient: 'from-[#6ee7b7] via-[#10b981] to-[#047857]',
    buttonBg: 'bg-gradient-to-b from-[#343b46] to-[#20252d] hover:from-[#3e4754] hover:to-[#282e38]',
    buttonText: 'text-zinc-100',
    textPrimary: 'text-zinc-100',
    textSecondary: 'text-zinc-400',
    visualizerPalette: ['#34d399', '#22d3ee', '#a3e635', '#facc15'],
  },
  'crt-amber': {
    id: 'crt-amber',
    name: 'Warm Bronze',
    era: 'Warm',
    appBg: 'bg-[#0c0908]',
    chassisBg: 'bg-gradient-to-b from-[#2a211d] via-[#1c1614] to-[#120e0d]',
    chassisBorder: 'border-[#4a3b34]/80',
    panelBg: 'bg-[#130f0e]',
    lcdBg: 'bg-[#0c0806]',
    lcdText: 'text-[#fbbf24]',
    lcdDim: 'text-[#f59e0b]/60',
    accentHex: '#f59e0b',
    accentSecondaryHex: '#f472b6',
    accentTextClass: 'text-[#fbbf24]',
    accentBgClass: 'bg-gradient-to-b from-[#fbbf24] to-[#d97706] text-stone-950',
    orbGradient: 'from-[#fcd34d] via-[#f59e0b] to-[#b45309]',
    buttonBg: 'bg-gradient-to-b from-[#40332c] to-[#261e1a] hover:from-[#4d3e35] hover:to-[#302621]',
    buttonText: 'text-amber-50',
    textPrimary: 'text-amber-50',
    textSecondary: 'text-stone-400',
    visualizerPalette: ['#f59e0b', '#fb7185', '#c084fc', '#fde68a'],
  },
};

export interface VisualizerOption {
  id: VisualizerMode;
  collection: string;
  name: string;
  description: string;
}

export const VISUALIZER_MODES: VisualizerOption[] = [
  {
    id: 'ambience',
    collection: 'Classic',
    name: 'Water',
    description: 'Glowing orb, rippled water splash ring, and misty horizon wave',
  },
  {
    id: 'wmp-starburst',
    collection: 'Classic',
    name: 'Starburst',
    description: 'Exploding radial light rays with glowing orbit loop and center wave',
  },
  {
    id: 'firestorm',
    collection: 'Classic',
    name: 'Firestorm',
    description: 'Rising molten flame waves and glowing heat trails on black',
  },
  {
    id: 'aurora',
    collection: 'Classic',
    name: 'Aurora',
    description: 'Flowing northern lights curtains drifting softly with the music',
  },
  {
    id: 'eclipse',
    collection: 'Classic',
    name: 'Solar Eclipse',
    description: 'Dark center eclipse surrounded by flaring coronal rays and arcs',
  },
  {
    id: 'kaleidoscope',
    collection: 'Classic',
    name: 'Kaleidoscope',
    description: 'Blooming symmetrical stained-glass petals radiating from center',
  },
  {
    id: 'electric-nebula',
    collection: 'Space',
    name: 'Electric Nebula',
    description: 'Swirling deep-space plasma clouds pulsing cleanly to the beat',
  },
  {
    id: 'planet-earth',
    collection: 'Space',
    name: 'Planet Earth',
    description: 'Spinning 3D Earth in space with city lights, clouds, and starfield',
  },
  {
    id: 'fractal-spiral',
    collection: 'Geometric',
    name: 'Fractal Spiral',
    description: 'Breathing spiral fractal tunnel twisting smoothly with the bass',
  },
  {
    id: 'liquid-chrome',
    collection: 'Fluid',
    name: 'Liquid Chrome',
    description: 'Flowing metallic mercury ripples warping and shimmering on black',
  },
  {
    id: 'optical-vortex',
    collection: 'Optical',
    name: 'Optical Vortex',
    description: 'Hypnotic spinning optical warp grid breathing with color rings',
  },
  {
    id: 'escher-cubes',
    collection: 'Geometric',
    name: 'Escher Cubes',
    description: 'Infinite isometric 3D cube hall zooming and shifting to the beat',
  },
  {
    id: 'optical-beans',
    collection: 'Optical',
    name: 'Optical Beans',
    description: 'Classic optical illusion bean field undulating with the bass',
  },
  {
    id: 'cafe-wall',
    collection: 'Optical',
    name: 'Cafe Wall',
    description: 'Shifting cafe-wall illusion tiles gliding across the screen',
  },
  {
    id: 'optical-chess',
    collection: 'Optical',
    name: 'Warp Chess',
    description: 'Warped optical checkerboard twisting smoothly to the rhythm',
  },
  {
    id: 'optical-curves',
    collection: 'Optical',
    name: 'Optical Curves',
    description: 'Morphing curved op-art patterns crossfading in motion',
  },
  {
    id: 'kametanjo',
    collection: 'Optical',
    name: 'Kametanjo',
    description: 'Rotating geometric kametanjo optical illusion mosaic',
  },
  {
    id: 'optical-lines',
    collection: 'Optical',
    name: 'Parallel Drift',
    description: 'Parallel and Poggendorff illusion planes sliding smoothly',
  },
  {
    id: 'escher-color',
    collection: 'Geometric',
    name: 'Color Cubes',
    description: 'Vibrant isometric color cubes and diamond tiles in motion',
  },
  {
    id: 'escher-weave',
    collection: 'Geometric',
    name: 'Woven Sticks',
    description: 'Interlocking isometric stick lattice zooming with the music',
  },
  {
    id: 'vitriol-mandala',
    collection: 'Retro Art',
    name: 'Vitriol',
    description: 'Rotating vintage alchemical emblem breathing to the bass',
  },
  {
    id: 'prayer-wheel',
    collection: 'Retro Art',
    name: 'Prayer Wheel',
    description: 'Spinning ornate mandala wheel zooming softly on the beat',
  },
  {
    id: 'all-seeing-eye',
    collection: 'Retro Art',
    name: 'Cosmic Eye',
    description: 'Centered surreal eye artwork pulsing and rotating gently',
  },
  {
    id: 'neon-heart',
    collection: 'Retro Art',
    name: 'Pulse Heart',
    description: 'Retro glowing heart artwork beating in sync with the kick',
  },
  {
    id: 'bio-cells',
    collection: 'Organic',
    name: 'Bio Cells',
    description: 'Drifting microscopic cellular textures flowing across the frame',
  },
  {
    id: 'cloud-drift',
    collection: 'Organic',
    name: 'Dream Clouds',
    description: 'Soft sky, cloud, and sunrise panoramas crossfading gently',
  },
  {
    id: 'chroma-wash',
    collection: 'Fluid',
    name: 'Chroma Wash',
    description: 'Layered color washes and smooth gradients melting together',
  },
  {
    id: 'reef-aquarium',
    collection: 'Organic',
    name: 'Deep Reef',
    description: 'Underwater fish and drifting seaweed textures in slow motion',
  },
  {
    id: 'moss-scales',
    collection: 'Organic',
    name: 'Organic Scales',
    description: 'Lichen, moss, and reptile scale textures shifting with the groove',
  },
  {
    id: 'ancient-ruins',
    collection: 'Retro Art',
    name: 'Ancient Ruins',
    description: 'Architectural stone ruins and facade textures slowly drifting',
  },
  {
    id: 'mosaic-kite',
    collection: 'Retro Art',
    name: 'Kite Mosaic',
    description: 'Textured kite artwork blended with warm handmade paper grain',
  },
  {
    id: 'iron-wrenches',
    collection: 'Retro Art',
    name: 'Gearworks',
    description: 'Industrial vintage wrench array rotating smoothly to the beat',
  },
  {
    id: 'retro-mask',
    collection: 'Retro Art',
    name: 'Pop Mask',
    description: 'Surreal retro cartoon mask and tiled pop-art collage',
  },
  {
    id: 'alchemy',
    collection: 'Fluid',
    name: 'Liquid Silk',
    description: 'Soft symmetrical light ribbons curling smoothly across black',
  },
  {
    id: 'milkdrop-vortex',
    collection: 'Fluid',
    name: 'Color Swirl',
    description: 'Swirling paint currents with floating sparks propelled by the beat',
  },
  {
    id: 'starfield-tunnel',
    collection: 'Space',
    name: 'Star Tunnel',
    description: 'Curving 3D light tunnel and streaming starlight',
  },
  {
    id: 'geiss-plasma',
    collection: 'Fluid',
    name: 'Lava Lamp',
    description: 'Shifting marbled color clouds with a glowing center wave',
  },
  {
    id: 'avs-fractal',
    collection: 'Geometric',
    name: 'Mandala',
    description: 'Glowing spinning flower patterns with fading light trails',
  },
  {
    id: 'battery',
    collection: 'Classic',
    name: 'Pulse Rings',
    description: 'Layered morphing glow rings pulsing smoothly with the bass',
  },
  {
    id: 'bars-waves',
    collection: 'Classic',
    name: 'Classic Bars',
    description: 'Glowing vertical equalizer bars with soft reflection',
  },
  {
    id: 'scope',
    collection: 'Classic',
    name: 'Sound Wave',
    description: 'Smooth multi-layered acoustic waveform lines',
  },
  {
    id: 'plenoptic',
    collection: 'Space',
    name: 'Night Sky',
    description: 'Soft drifting starlight trails flowing outward from center',
  },
];

export const EQ_FREQUENCIES = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000] as const;
export const EQ_LABELS = ['60', '170', '310', '600', '1K', '3K', '6K', '12K', '14K', '16K'] as const;

export const EQ_PRESETS: EqPreset[] = [
  { id: 'flat', name: 'Flat', preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: 'club', name: 'Club', preamp: 0, bands: [0, 0, 3, 4.5, 4.5, 4.5, 3, 0, 0, 0] },
  { id: 'techno', name: 'Techno', preamp: 1, bands: [5.5, 4, 0, -3.5, -3, 0, 4.5, 6, 6, 5] },
  { id: 'rock', name: 'Rock', preamp: 0, bands: [5, 3.5, -3, -5, -2, 2.5, 5.5, 7, 7, 7] },
  { id: 'bass', name: 'Full Bass', preamp: 0, bands: [6.5, 6.5, 6.5, 3.5, 1, -2.5, -4.5, -5.5, -6, -6] },
  { id: 'vocal', name: 'Vocal', preamp: 0, bands: [-2, -3, -2, 2, 5, 5.5, 4, 2, 0, -1] },
  { id: 'soft', name: 'Soft', preamp: -1, bands: [2.5, 1, -1, -1.5, 0, 2, 4, 5, 5.5, 6] },
];

export const BUILTIN_SYNTH_TRACKS: Track[] = [
  {
    id: 'synth-y2k-trance',
    title: 'Late Night Drive',
    artist: 'Built-in Demo',
    album: 'Demo Tracks',
    durationSec: 240,
    platform: 'synth',
    synthPresetId: 'y2k-trance',
    bpm: 136,
  },
  {
    id: 'synth-triphop-01',
    title: 'Midnight Rain',
    artist: 'Built-in Demo',
    album: 'Demo Tracks',
    durationSec: 256,
    platform: 'synth',
    synthPresetId: 'triphop-01',
    bpm: 92,
  },
  {
    id: 'synth-jungle-97',
    title: 'City Lights',
    artist: 'Built-in Demo',
    album: 'Demo Tracks',
    durationSec: 215,
    platform: 'synth',
    synthPresetId: 'jungle-97',
    bpm: 162,
  },
  {
    id: 'synth-acid-303',
    title: 'After Hours',
    artist: 'Built-in Demo',
    album: 'Demo Tracks',
    durationSec: 228,
    platform: 'synth',
    synthPresetId: 'acid-303',
    bpm: 128,
  },
];

export function getPlatformLabel(platform: Track['platform']): string {
  switch (platform) {
    case 'spotify':
      return 'Spotify';
    case 'apple-music':
      return 'Apple Music';
    case 'soundcloud':
      return 'SoundCloud';
    case 'youtube':
      return 'YouTube Music';
    case 'tidal':
      return 'Tidal';
    case 'bandcamp':
      return 'Bandcamp';
    case 'amazon-music':
      return 'Amazon Music';
    case 'deezer':
      return 'Deezer';
    case 'live-capture':
      return 'Live Audio';
    case 'local':
      return 'Local Music';
    case 'synth':
      return 'Built-in Demo';
  }
}

export function formatTimecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface VisualizerColorOption {
  id: Exclude<VisualizerColorId, 'custom'>;
  name: string;
  swatch: string;
  spec: VisualizerColorSpec;
}

export const VISUALIZER_COLORS: VisualizerColorOption[] = [
  {
    id: 'cycle',
    name: 'Auto',
    swatch: 'conic-gradient(#38bdf8, #a855f7, #f472b6, #f59e0b, #34d399, #38bdf8)',
    spec: {
      mode: 'cycle',
      baseHue: 198,
      spread: 60,
      palette: ['#38bdf8', '#818cf8', '#22d3ee', '#c084fc'],
    },
  },
  {
    id: 'cobalt',
    name: 'Blue',
    swatch: '#38bdf8',
    spec: {
      mode: 'fixed',
      baseHue: 204,
      spread: 24,
      palette: ['#0284c7', '#38bdf8', '#60a5fa', '#bae6fd'],
    },
  },
  {
    id: 'emerald',
    name: 'Green',
    swatch: '#34d399',
    spec: {
      mode: 'fixed',
      baseHue: 152,
      spread: 24,
      palette: ['#059669', '#34d399', '#2dd4bf', '#a7f3d0'],
    },
  },
  {
    id: 'violet',
    name: 'Purple',
    swatch: '#a855f7',
    spec: {
      mode: 'fixed',
      baseHue: 272,
      spread: 26,
      palette: ['#7c3aed', '#a855f7', '#c084fc', '#e9d5ff'],
    },
  },
  {
    id: 'amber',
    name: 'Gold',
    swatch: '#f59e0b',
    spec: {
      mode: 'fixed',
      baseHue: 36,
      spread: 20,
      palette: ['#d97706', '#f59e0b', '#fbbf24', '#fef08a'],
    },
  },
  {
    id: 'crimson',
    name: 'Red',
    swatch: '#ef4444',
    spec: {
      mode: 'fixed',
      baseHue: 10,
      spread: 24,
      palette: ['#dc2626', '#f97316', '#fb923c', '#fde047'],
    },
  },
  {
    id: 'rose',
    name: 'Pink',
    swatch: '#f472b6',
    spec: {
      mode: 'fixed',
      baseHue: 332,
      spread: 24,
      palette: ['#db2777', '#f472b6', '#f9a8d4', '#fbcfe8'],
    },
  },
];

function hexToHue(hex: string): number {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return 200;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return 200;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return 200;
  let h = 0;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return Math.round((h * 60 + 360) % 360);
}

export function resolveVisualizerColorSpec(
  colorId: VisualizerColorId,
  customHex: string,
  skinFallbackPalette: [string, string, string, string],
): VisualizerColorSpec {
  if (colorId === 'custom') {
    const hue = hexToHue(customHex);
    return {
      mode: 'fixed',
      baseHue: hue,
      spread: 22,
      palette: [
        `hsl(${(hue + 350) % 360}, 88%, 52%)`,
        customHex,
        `hsl(${(hue + 14) % 360}, 92%, 68%)`,
        `hsl(${(hue + 24) % 360}, 95%, 82%)`,
      ],
    };
  }
  const found = VISUALIZER_COLORS.find((c) => c.id === colorId);
  if (!found) {
    return { mode: 'cycle', baseHue: 198, spread: 60, palette: skinFallbackPalette };
  }
  return found.id === 'cycle' ? { ...found.spec, palette: skinFallbackPalette } : found.spec;
}
