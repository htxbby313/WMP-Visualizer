import type { AudioFrame, VisualizerColorSpec, VisualizerMode } from '../types/player';
import { textureBank } from './visualizerTextures';

function hslToRgb(hDeg: number, s: number, l: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ];
}

interface Point2D {
  x: number;
  y: number;
}

interface AmbienceOrb {
  phaseX: number;
  phaseY: number;
  freqX: number;
  freqY: number;
  radius: number;
  hueOffset: number;
}

interface Ripple {
  r: number;
  alpha: number;
  hue: number;
  cxOff: number;
  cyOff: number;
  wobbleSeed: number;
}

interface FluidStar {
  x: number; // normalized sky coordinate (-1..1)
  y: number;
  z: number; // magnitude/depth tier (0 = faint background, 1 = bright hero star)
  curve: number; // twinkle phase
  hueOffset: number; // star color temperature & hue offset
  size: number;
  twinkleSpeed: number;
  bandPos: number; // audio frequency band (0..1) this star responds to
  tier: 0 | 1 | 2; // 0 = pinpoint dust, 1 = bright star, 2 = hero diamond-flare star
}

interface GalaxyTunnelStar {
  x: number;
  y: number;
  z: number;
  size: number;
  twinklePhase: number;
  twinkleSpeed: number;
  hueOffset: number;
  starTemp: number; // 0 = blue-white, 0.5 = crisp white, 1 = warm gold-white
  isSparkle: boolean;
}

interface TunnelBeatWave {
  z: number;
  strength: number;
  hue: number;
  band: 'bass' | 'mid' | 'treble';
}

interface VortexParticle {
  x: number;
  y: number;
  px: number;
  py: number;
  ppx: number;
  ppy: number;
  speed: number;
  size: number;
  hueOffset: number;
  life: number;
  maxLife: number;
}

interface SparkParticle {
  x: number;
  y: number;
  px: number;
  py: number;
  vx: number;
  vy: number;
  hue: number;
  size: number;
  life: number;
  maxLife: number;
  drag: number;
  buoyancy: number;
  curl: number;
}

interface LavaBlob {
  x: number; // normalized -1..1 inside lamp column
  y: number; // normalized -1 (top) .. +1 (bottom)
  vx: number;
  vy: number;
  r: number; // normalized radius
  temp: number; // 0 (cool/sinking) .. 1 (hot/rising)
  phase: number;
  wobbleSpeed: number;
  hueShift: number;
}

interface LavaBubble {
  x: number; // normalized -1..1
  y: number; // normalized -1..1
  r: number; // pixel scale factor
  vy: number;
  swayPhase: number;
  swayAmp: number;
  swayFreq: number;
  alpha: number;
  hueShift: number;
}

/**
 * Draws a silky-smooth C1-continuous quadratic Bezier curve through a point sequence
 * so no straight linear polygon edges appear anywhere in the visualizers.
 */
function traceSmoothSpline(ctx: CanvasRenderingContext2D, pts: Point2D[], closed: boolean): void {
  const n = pts.length;
  if (n < 2) return;

  if (closed) {
    const startMidX = (pts[n - 1].x + pts[0].x) * 0.5;
    const startMidY = (pts[n - 1].y + pts[0].y) * 0.5;
    ctx.beginPath();
    ctx.moveTo(startMidX, startMidY);
    for (let i = 0; i < n; i++) {
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const midX = (curr.x + next.x) * 0.5;
      const midY = (curr.y + next.y) * 0.5;
      ctx.quadraticCurveTo(curr.x, curr.y, midX, midY);
    }
    ctx.closePath();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < n - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) * 0.5;
    const midY = (pts[i].y + pts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[n - 1];
  ctx.lineTo(last.x, last.y);
}

/**
 * Smooth low-pass weighted waveform sampling so ribbons look stretched-out, fluid, and
 * predictable rather than jagged raw PCM noise.
 */
function sampleSmoothWave(timeData: Uint8Array, normPos: number): number {
  const len = timeData.length;
  const clamped = ((normPos % 1) + 1) % 1;
  const center = Math.floor(clamped * (len - 1));
  let acc = 0;
  let weightSum = 0;
  for (let k = -6; k <= 6; k++) {
    const idx = Math.max(0, Math.min(len - 1, center + k));
    const w = 7 - Math.abs(k);
    acc += ((timeData[idx] - 128) / 128) * w;
    weightSum += w;
  }
  return acc / weightSum;
}

/**
 * Neighborhood-averaged spectral band sampling so rings, rays, and waves respond
 * smoothly to musical energy without spiky single-bin jitter.
 */
function sampleSmoothBand(freqData: Uint8Array, normPos: number, sens: number, maxBin = 140): number {
  const limit = Math.min(freqData.length - 1, maxBin);
  const clamped = Math.max(0, Math.min(1, normPos));
  const center = Math.floor(clamped * limit);
  const radius = 5;
  let acc = 0;
  let weightSum = 0;
  for (let k = -radius; k <= radius; k++) {
    const idx = Math.max(0, Math.min(limit, center + k));
    const w = radius + 1 - Math.abs(k);
    acc += (freqData[idx] / 255) * w;
    weightSum += w;
  }
  return Math.min(1.5, (acc / weightSum) * sens);
}

/**
 * Periodic neighborhood-averaged spectral sampling for closed rings and 360-degree bursts.
 * Mirrors seamlessly across 0..1 with zero discontinuity or kink at angle 0 / 2*PI.
 */
function samplePeriodicBand(
  freqData: Uint8Array,
  normFrac: number,
  sens: number,
  maxBin = 130,
  phaseOffset = 0,
): number {
  const wrapped = (((normFrac + phaseOffset) % 1) + 1) % 1;
  const smoothPos = 0.5 - 0.5 * Math.cos(wrapped * Math.PI * 2);
  return sampleSmoothBand(freqData, smoothPos * 0.82, sens, maxBin);
}

export class RetroVisualizerRenderer {
  private feedbackCanvas: HTMLCanvasElement;
  private feedbackCtx: CanvasRenderingContext2D | null;
  private plasmaCanvas: HTMLCanvasElement;
  private plasmaCtx: CanvasRenderingContext2D | null;
  private plasmaImageData: ImageData | null = null;
  private fireBands = new Float32Array(44);
  private firePeaks = new Float32Array(44);
  private fireWave = new Float32Array(96);
  private fireEmbers: Array<{
    x: number;
    y: number;
    vx: number;
    vy: number;
    life: number;
    maxLife: number;
    size: number;
    seed: number;
    heat: number;
  }> = [];
  private earthCanvas: HTMLCanvasElement;
  private earthCtx: CanvasRenderingContext2D | null;
  private earthImageData: ImageData | null = null;
  private readonly earthSize = 180;
  private earthU: Float32Array;
  private earthV: Float32Array;
  private earthShade: Float32Array;
  private earthRim: Float32Array;
  private earthAlpha: Uint8Array;
  private patternCache = new WeakMap<HTMLImageElement, CanvasPattern | null>();

  private peaks: number[] = new Array(48).fill(0);
  private peakVel: number[] = new Array(48).fill(0);
  private peakHold: number[] = new Array(48).fill(0);
  private smoothBars: number[] = new Array(48).fill(0);
  private orbs: AmbienceOrb[] = [];
  private ripples: Ripple[] = [];
  private stars: FluidStar[] = [];
  private tunnelStars: GalaxyTunnelStar[] = [];
  private tunnelBeatWaves: TunnelBeatWave[] = [];
  private vortexParticles: VortexParticle[] = [];
  private sparks: SparkParticle[] = [];
  private lavaBlobs: LavaBlob[] = [];
  private lavaBubbles: LavaBubble[] = [];

  // Organic damped momentum & dynamic choreography state (classic WMP Alchemy / MilkDrop evolution)
  private flowTime = 0;
  private swirlAngle = 0;
  private swirlVelocity = 0.012;
  private spinDirTarget = 1;
  private spinDir = 1;
  private spinFlipCooldown = 0;
  private hueClock = 198;
  private colorSpec: VisualizerColorSpec = {
    mode: 'cycle',
    baseHue: 198,
    spread: 60,
    palette: ['#38bdf8', '#818cf8', '#22d3ee', '#c084fc'],
  };

  // Dual-speed audio envelopes + independent per-band transient detectors (Bass / Mids / Treble separated!)
  private smoothBass = 0;
  private smoothMid = 0;
  private smoothTreble = 0;
  private smoothBeat = 0;
  private beatPunch = 0;
  private snarePunch = 0;
  private treblePunch = 0;
  private prevRawBass = 0;
  private prevRawMid = 0;
  private prevRawTreble = 0;
  private prevRawBeat = 0;

  // Butterchurn / MilkDrop FPS-compensated relative audio attenuation (imm / longAvg & avg / longAvg)
  private bcAvg = new Float32Array([0.2, 0.2, 0.2]);
  private bcLongAvg = new Float32Array([0.2, 0.2, 0.2]);
  private bcRel = new Float32Array([1, 1, 1]); // immediate / longAvg
  private bcAtt = new Float32Array([1, 1, 1]); // avg / longAvg
  private bcFrameCount = 0;
  private lastFrameMs = 0;
  private effectiveFPS = 60;
  private beatCooldown = 0;
  private snareCooldown = 0;
  private trebleCooldown = 0;
  private beatFlash = 0; // crisp per-beat visual transient (1 -> 0 rapidly so every beat is distinct)
  private beatTriggeredThisFrame = false;
  private snareTriggeredThisFrame = false;
  private trebleTriggeredThisFrame = false;
  private zoomKick = 0;

  // Evolving Choreography Engine: morphs movement style, symmetry, and 3D tilt smoothly over time & drops
  private scenePhase = 0; // continuous morph clock
  private sceneStage = 0; // discrete 0..3 choreography pattern (Bloom / 3D Tilt / Magnetic Pull / Cascade)
  private sceneAge = 0; // frames in current stage
  private morphWeights: [number, number, number, number] = [1, 0, 0, 0];
  private focalX = 0; // centered focal anchor
  private focalY = 0;
  private symmetrySmooth = 4;
  private symmetryTarget = 4;
  private smoothFrameRatio = 1;
  private stepScale = 1;
  private frameScale = 0.45;
  private rippleCooldown = 0;
  private smoothFreq = new Float32Array(256);
  private smoothTime = new Float32Array(256);
  private vignetteCache: { key: string; grad: CanvasGradient } | null = null;

  private sampleSmoothedWave(normPos: number): number {
    const clamped = ((normPos % 1) + 1) % 1;
    const fIdx = clamped * 255;
    const i0 = Math.floor(fIdx);
    const i1 = i0 < 255 ? i0 + 1 : 255;
    const frac = fIdx - i0;
    return this.smoothTime[i0] + (this.smoothTime[i1] - this.smoothTime[i0]) * frac;
  }

  private sampleSmoothedFreq(normPos: number): number {
    const clamped = Math.max(0, Math.min(1, normPos));
    const fIdx = clamped * 255;
    const i0 = Math.floor(fIdx);
    const i1 = i0 < 255 ? i0 + 1 : 255;
    const frac = fIdx - i0;
    return this.smoothFreq[i0] + (this.smoothFreq[i1] - this.smoothFreq[i0]) * frac;
  }

  private sampleSmoothedFreqBin(bin: number): number {
    return this.smoothFreq[Math.max(0, Math.min(255, bin))];
  }

  // Elastic spring beat physics & 3-band temporal FIFO delay lines (Bass -> Mids -> Echo -> Treble consecutively!)
  private breathPulse = 0;
  private breathVel = 0;
  private bassHistory = new Float32Array(32);
  private midHistory = new Float32Array(32);
  private trebleHistory = new Float32Array(32);
  private cascadeHead = 0;
  private ringCascade: [number, number, number, number] = [0, 0, 0, 0];
  private wavePhase = 0; // monotonically integrated wave travel phase (accelerates smoothly on beats)
  private orbitAngleA = 0; // bass/kick-driven smooth orbital accumulator
  private orbitAngleB = 0; // mid/snare-driven counter-orbital accumulator
  private earthSpin = 0; // smooth integrated Earth longitude spin

  // Cosmic Eye animation state (smooth 3D gaze saccades + realistic blinking eyelids)
  private cosmicPupilStars: Array<{
    ang: number;
    dist: number;
    size: number;
    twinkle: number;
    temp: number;
  }> = [];
  private cosmicRingDust: Array<{
    ang: number;
    dist: number;
    size: number;
    twinkle: number;
  }> = [];
  private cosmicTendrils: Array<{
    baseAng: number;
    layer: 0 | 1; // 0 = deep secondary hue, 1 = bright primary electric filament
    curlAmp: number;
    curlFreq: number;
    phase: number;
    forkOffset: number;
    weight: number;
  }> = [];

  // Volumetric Firestorm advection state
  private fireRise = 0;
  private fireDraft = 0;

  // Star Tunnel curving 3D flight path state & consecutive 3-band wave launcher queue
  private tunnelTravel = 0;
  private tunnelCurveX = 0.08;
  private tunnelCurveY = -0.05;
  private tunnelTargetX = 0.24;
  private tunnelTargetY = -0.16;
  private tunnelCurveVelX = 0;
  private tunnelCurveVelY = 0;
  private tunnelCurveTimer = 110;
  private tunnelRoll = 0;
  private tunnelSwayClock = 0;
  private tunnelWaveImpact = 0;
  private tunnelWaveQueue: Array<{ band: 'bass' | 'mid' | 'treble'; strength: number; hue: number }> = [];
  private tunnelImpactHue = 200;

  private getHue(offset = 0): number {
    if (this.colorSpec.mode === 'cycle') {
      return (((this.hueClock + offset) % 360) + 360) % 360;
    }
    const wave = Math.sin(this.flowTime * 0.52 + offset * 0.035);
    const shifted = this.colorSpec.baseHue + wave * this.colorSpec.spread + (offset % 45) * 0.28;
    return ((shifted % 360) + 360) % 360;
  }

  constructor() {
    this.feedbackCanvas = document.createElement('canvas');
    this.feedbackCtx = this.feedbackCanvas.getContext('2d', { alpha: false });

    this.plasmaCanvas = document.createElement('canvas');
    this.plasmaCanvas.width = 256;
    this.plasmaCanvas.height = 160;
    this.plasmaCtx = this.plasmaCanvas.getContext('2d');
    if (this.plasmaCtx) {
      this.plasmaImageData = this.plasmaCtx.createImageData(256, 160);
    }


    // Precompute 3D sphere projection LUT for Planet Earth (zero trig per pixel per frame)
    const es = this.earthSize;
    this.earthCanvas = document.createElement('canvas');
    this.earthCanvas.width = es;
    this.earthCanvas.height = es;
    this.earthCtx = this.earthCanvas.getContext('2d');
    if (this.earthCtx) {
      this.earthImageData = this.earthCtx.createImageData(es, es);
    }
    const totalPixels = es * es;
    this.earthU = new Float32Array(totalPixels);
    this.earthV = new Float32Array(totalPixels);
    this.earthShade = new Float32Array(totalPixels);
    this.earthRim = new Float32Array(totalPixels);
    this.earthAlpha = new Uint8Array(totalPixels);

    const half = (es - 1) * 0.5;
    const invR = 1 / (es * 0.48);
    const tiltCos = Math.cos(0.32);
    const tiltSin = Math.sin(0.32);
    const lx = 0.66;
    const ly = -0.24;
    const lz = 0.71;

    for (let py = 0; py < es; py++) {
      const ny = (py - half) * invR;
      for (let px = 0; px < es; px++) {
        const idx = py * es + px;
        const nx = (px - half) * invR;
        const r2 = nx * nx + ny * ny;
        if (r2 > 1.0) {
          this.earthAlpha[idx] = 0;
          continue;
        }
        const r = Math.sqrt(r2);
        const edgeAlpha = r > 0.965 ? Math.max(0, Math.min(255, Math.round(((1.0 - r) / 0.035) * 255))) : 255;
        this.earthAlpha[idx] = edgeAlpha;

        const nz = Math.sqrt(Math.max(0, 1.0 - r2));
        const ry = ny * tiltCos - nz * tiltSin;
        const rz = ny * tiltSin + nz * tiltCos;

        this.earthV[idx] = Math.acos(Math.max(-1, Math.min(1, ry))) / Math.PI;
        this.earthU[idx] = (Math.atan2(nx, rz) / (Math.PI * 2) + 1) % 1;
        this.earthShade[idx] = nx * lx + ny * ly + nz * lz;
        this.earthRim[idx] = Math.pow(1 - nz, 2.75);
      }
    }

    for (let i = 0; i < 20; i++) {
      this.orbs.push({
        phaseX: Math.random() * Math.PI * 2,
        phaseY: Math.random() * Math.PI * 2,
        freqX: 0.25 + Math.random() * 0.42,
        freqY: 0.22 + Math.random() * 0.38,
        radius: 44 + Math.random() * 82,
        hueOffset: Math.random() * 110 - 55,
      });
    }

    // 520 astronomical Night Sky stars across 3 magnitude tiers (Milky Way band + full celestial dome)
    for (let i = 0; i < 520; i++) {
      // Place ~42% of stars softly concentrated along a diagonal Milky Way band; rest across full sky
      const inMilkyWay = i < 220;
      let sx: number;
      let sy: number;
      if (inMilkyWay) {
        const along = (Math.random() - 0.5) * 2.5;
        // Gaussian-like spread across the diagonal band
        const across = ((Math.random() + Math.random() + Math.random()) / 3 - 0.5) * 0.68;
        const cosA = 0.866; // ~30 deg diagonal sky arc
        const sinA = -0.5;
        sx = along * cosA - across * sinA;
        sy = along * sinA + across * cosA;
      } else {
        sx = (Math.random() - 0.5) * 2.4;
        sy = (Math.random() - 0.5) * 2.4;
      }

      const tier: 0 | 1 | 2 = i >= 478 ? 2 : i >= 338 ? 1 : 0;
      const size =
        tier === 2
          ? 2.1 + Math.random() * 1.6
          : tier === 1
            ? 1.15 + Math.random() * 1.1
            : 0.45 + Math.random() * 0.85;

      this.stars.push({
        x: sx,
        y: sy,
        z: tier === 2 ? 0.85 + Math.random() * 0.15 : tier === 1 ? 0.48 + Math.random() * 0.35 : 0.14 + Math.random() * 0.32,
        curve: Math.random() * Math.PI * 2,
        hueOffset: Math.random(), // 0..1 star temperature (blue-white -> pure white -> warm gold)
        size,
        twinkleSpeed: 0.7 + Math.random() * 2.6,
        bandPos: tier === 2 ? Math.random() * 0.35 : tier === 1 ? 0.18 + Math.random() * 0.55 : 0.45 + Math.random() * 0.5,
        tier,
      });
    }

    for (let i = 0; i < 520; i++) {
      const ang = Math.random() * Math.PI * 2;
      // 65% densely line the curving tunnel walls like glittering stardust; 35% sparkle in deep space around the tunnel
      const onWall = i < 340;
      const rad = onWall
        ? 0.21 + (Math.random() - 0.5) * 0.13 + Math.random() * 0.15
        : 0.34 + Math.pow(Math.random(), 0.7) * 1.44;
      this.tunnelStars.push({
        x: Math.cos(ang) * rad,
        y: Math.sin(ang) * rad,
        z: Math.random() * 0.96 + 0.04,
        size: onWall ? 0.6 + Math.pow(Math.random(), 2.2) * 2.2 : 0.8 + Math.pow(Math.random(), 1.9) * 3.0,
        twinklePhase: Math.random() * Math.PI * 2,
        twinkleSpeed: 1.4 + Math.random() * 3.4,
        hueOffset: Math.random() * 110 - 55,
        starTemp: Math.random(),
        isSparkle: onWall ? Math.random() < 0.32 : Math.random() < 0.54,
      });
    }

    for (let i = 0; i < 260; i++) {
      this.vortexParticles.push(this.spawnFlowParticle(true));
    }

    this.initLavaLamp();
    this.initCosmicEye();
  }

  private initCosmicEye(): void {
    this.cosmicPupilStars = [];
    for (let i = 0; i < 64; i++) {
      this.cosmicPupilStars.push({
        ang: Math.random() * Math.PI * 2,
        dist: Math.sqrt(Math.random()) * 0.92,
        size: 0.45 + Math.pow(Math.random(), 2.1) * 1.65,
        twinkle: Math.random() * Math.PI * 2,
        temp: Math.random(),
      });
    }

    this.cosmicRingDust = [];
    for (let i = 0; i < 90; i++) {
      this.cosmicRingDust.push({
        ang: Math.random() * Math.PI * 2,
        dist: 1.08 + Math.random() * 1.48,
        size: 0.45 + Math.random() * 1.15,
        twinkle: Math.random() * Math.PI * 2,
      });
    }

    // 108 organic swirling electric iris plasma tendrils (48 deep secondary + 60 bright primary)
    this.cosmicTendrils = [];
    const totalTendrils = 108;
    for (let i = 0; i < totalTendrils; i++) {
      const layer: 0 | 1 = i < 48 ? 0 : 1;
      const countInLayer = layer === 0 ? 48 : 60;
      const idxInLayer = layer === 0 ? i : i - 48;
      const baseAng = (idxInLayer / countInLayer) * Math.PI * 2 + (Math.random() - 0.5) * 0.06;
      this.cosmicTendrils.push({
        baseAng,
        layer,
        curlAmp: (layer === 0 ? 0.16 : 0.2) * (0.65 + Math.random() * 0.7) * (i % 2 === 0 ? 1 : -1),
        curlFreq: 1.45 + Math.random() * 1.25,
        phase: Math.random() * Math.PI * 2,
        forkOffset: (Math.random() - 0.5) * 0.14,
        weight: 0.65 + Math.random() * 0.75,
      });
    }
  }


  private initLavaLamp(): void {
    this.lavaBlobs = [];
    const blobCount = 13;
    for (let i = 0; i < blobCount; i++) {
      const frac = i / (blobCount - 1);
      // Evenly spread across the entire viewing window width & height
      const x = -0.82 + frac * 1.64 + (Math.random() - 0.5) * 0.16;
      const y = -0.68 + Math.random() * 1.42;
      this.lavaBlobs.push({
        x: Math.max(-0.88, Math.min(0.88, x)),
        y,
        vx: (Math.random() - 0.5) * 0.0008,
        vy: (Math.random() - 0.5) * 0.001,
        r:
          i % 3 === 0
            ? 0.21 + Math.random() * 0.055
            : i % 3 === 1
              ? 0.155 + Math.random() * 0.045
              : 0.105 + Math.random() * 0.038,
        temp: y > 0.05 ? 0.56 + Math.random() * 0.36 : 0.12 + Math.random() * 0.38,
        phase: Math.random() * Math.PI * 2,
        wobbleSpeed: 0.22 + Math.random() * 0.28,
        hueShift: (Math.random() - 0.5) * 24,
      });
    }

    this.lavaBubbles = [];
    for (let i = 0; i < 28; i++) {
      this.lavaBubbles.push({
        x: (Math.random() - 0.5) * 1.9,
        y: -0.96 + Math.random() * 1.92,
        r: 2.2 + Math.random() * 7.2,
        vy: 0.0008 + Math.random() * 0.0019,
        swayPhase: Math.random() * Math.PI * 2,
        swayAmp: 0.015 + Math.random() * 0.036,
        swayFreq: 0.32 + Math.random() * 0.55,
        alpha: 0.22 + Math.random() * 0.38,
        hueShift: (Math.random() - 0.5) * 28,
      });
    }
  }

  private spawnFlowParticle(spread: boolean): VortexParticle {
    const ang = Math.random() * Math.PI * 2;
    const rad = spread ? 0.04 + Math.random() * 0.58 : 0.02 + Math.random() * 0.16;
    const x = Math.cos(ang) * rad;
    const y = Math.sin(ang) * rad;
    return {
      x,
      y,
      px: x,
      py: y,
      ppx: x,
      ppy: y,
      speed: 0.005 + Math.random() * 0.0075,
      size: 1.8 + Math.random() * 3.2,
      hueOffset: Math.random() * 140 - 70,
      life: spread ? Math.random() * 100 : 0,
      maxLife: 100 + Math.random() * 130,
    };
  }

  private spawnSparkBurst(
    ox: number,
    oy: number,
    count: number,
    baseHue: number,
    speed: number,
    style: 'radial' | 'rising' | 'fountain' | 'orbital' = 'radial',
  ): void {
    const maxSparks = 140;
    for (let i = 0; i < count; i++) {
      if (this.sparks.length >= maxSparks) {
        this.sparks.shift();
      }
      let vx = 0;
      let vy = 0;
      let buoyancy = 0;
      let drag = 0.965;
      let curl = (Math.random() - 0.5) * 0.06;

      if (style === 'rising') {
        const spreadX = (Math.random() - 0.5) * speed * 1.1;
        vx = spreadX;
        vy = -(speed * (0.65 + Math.random() * 1.15));
        buoyancy = -0.075 - Math.random() * 0.06;
        drag = 0.982;
        curl = (Math.random() - 0.5) * 0.12;
      } else if (style === 'fountain') {
        const ang = -Math.PI * 0.5 + (Math.random() - 0.5) * 1.1;
        const mag = speed * (0.55 + Math.random() * 0.9);
        vx = Math.cos(ang) * mag;
        vy = Math.sin(ang) * mag;
        buoyancy = 0.16;
        drag = 0.985;
      } else if (style === 'orbital') {
        const ang = Math.random() * Math.PI * 2;
        const mag = speed * (0.45 + Math.random() * 0.95);
        vx = Math.cos(ang) * mag;
        vy = Math.sin(ang) * mag;
        drag = 0.974;
        curl = this.spinDir * (0.045 + Math.random() * 0.05);
      } else {
        const ang = Math.random() * Math.PI * 2;
        const mag = speed * (0.4 + Math.random() * 1.15);
        vx = Math.cos(ang) * mag;
        vy = Math.sin(ang) * mag;
        drag = 0.962;
      }

      this.sparks.push({
        x: ox,
        y: oy,
        px: ox,
        py: oy,
        vx,
        vy,
        hue: (baseHue + (Math.random() - 0.5) * 48 + 360) % 360,
        size: 1.4 + Math.random() * 2.6,
        life: 0,
        maxLife: 28 + Math.random() * 44,
        drag,
        buoyancy,
        curl,
      });
    }
  }

  private updateAndDrawSparks(ctx: CanvasRenderingContext2D, w: number, h: number, reducedMotion: boolean): void {
    if (this.sparks.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const dt = (reducedMotion ? 0.35 : 1) * this.frameScale;

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.px = sp.x;
      sp.py = sp.y;

      if (sp.curl !== 0) {
        const cosC = Math.cos(sp.curl * dt);
        const sinC = Math.sin(sp.curl * dt);
        const nvx = sp.vx * cosC - sp.vy * sinC;
        const nvy = sp.vx * sinC + sp.vy * cosC;
        sp.vx = nvx;
        sp.vy = nvy;
      }

      sp.vy += sp.buoyancy * dt;
      const drag = Math.pow(sp.drag, dt);
      sp.vx *= drag;
      sp.vy *= drag;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.life += dt;

      if (sp.life >= sp.maxLife || sp.x < -60 || sp.x > w + 60 || sp.y < -60 || sp.y > h + 60) {
        this.sparks.splice(i, 1);
        continue;
      }

      const t = sp.life / sp.maxLife;
      const alpha = Math.pow(1 - t, 1.45);
      ctx.strokeStyle = `hsla(${sp.hue}, 100%, 76%, ${(alpha * 0.92).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, sp.size * (1 - t * 0.55));
      ctx.beginPath();
      ctx.moveTo(sp.px, sp.py);
      ctx.lineTo(sp.x, sp.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  public reset(): void {
    if (this.feedbackCtx) {
      this.feedbackCtx.clearRect(0, 0, this.feedbackCanvas.width, this.feedbackCanvas.height);
    }
    this.peaks.fill(0);
    this.peakVel.fill(0);
    this.peakHold.fill(0);
    this.smoothBars.fill(0);
    this.ripples = [];
    this.sparks = [];
    this.fireBands.fill(0);
    this.firePeaks.fill(0);
    this.fireWave.fill(0);
    this.fireEmbers = [];
    this.sceneAge = 0;
    this.lastFrameMs = 0;
    this.smoothFrameRatio = 1;
    this.stepScale = 1;
    this.frameScale = 0.45;
    this.rippleCooldown = 0;
    this.smoothFreq.fill(0);
    this.smoothTime.fill(0);
    this.vignetteCache = null;
    this.breathPulse = 0;
    this.breathVel = 0;
    this.bassHistory.fill(0);
    this.midHistory.fill(0);
    this.trebleHistory.fill(0);
    this.cascadeHead = 0;
    this.ringCascade = [0, 0, 0, 0];
    this.tunnelBeatWaves = [];
    this.tunnelWaveQueue = [];
    this.tunnelCurveX = 0.08;
    this.tunnelCurveY = -0.05;
    this.tunnelTargetX = 0.24;
    this.tunnelTargetY = -0.16;
    this.tunnelCurveVelX = 0;
    this.tunnelCurveVelY = 0;
    this.tunnelCurveTimer = 110;
    this.tunnelRoll = 0;
    this.tunnelWaveImpact = 0;
    this.beatFlash = 0;
    this.beatCooldown = 0;
    this.snareCooldown = 0;
    this.trebleCooldown = 0;
    this.treblePunch = 0;
    this.initLavaLamp();
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    mode: VisualizerMode,
    frame: AudioFrame,
    colorSpec: VisualizerColorSpec,
    sensitivity: number,
    reducedMotion: boolean,
    starTunnelSpeed = 0.55,
    rafTimeMs?: number,
  ): void {
    const nowMs = rafTimeMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const rawDtMs = this.lastFrameMs > 0 ? nowMs - this.lastFrameMs : 16.667;
    this.lastFrameMs = nowMs;
    // Reset jitter spike after tab background pauses (>120ms), then low-pass filter frame deltas
    const safeDtMs = rawDtMs > 120 ? 16.667 : rawDtMs;
    const rawFrameRatio = Math.min(1.6, Math.max(0.2, safeDtMs / 16.667));
    this.smoothFrameRatio += (rawFrameRatio - this.smoothFrameRatio) * 0.18;
    // Normalize to 60fps and keep a serene 0.45x pacing multiplier for classic WMP fluid motion
    const stepScale = this.smoothFrameRatio;
    const frameScale = stepScale * 0.45;
    this.stepScale = stepScale;
    this.frameScale = frameScale;
    this.rippleCooldown = Math.max(0, this.rippleCooldown - frameScale);

    // Asymmetric fast-attack / silky-decay smoothing mapped logarithmically across 30Hz..11kHz
    // so drum transients & vocals react accurately without high-frequency bin starvation
    const freqLen = frame.freqData.length;
    const hzPerBin = (frame.sampleRate || 44100) / (freqLen * 2);
    const minBin = Math.max(1, Math.round(30 / hzPerBin));
    const maxBin = Math.min(freqLen - 1, Math.round(11000 / hzPerBin));
    const binSpan = Math.max(16, maxBin - minBin);
    const freqAttack = 1 - Math.pow(1 - 0.62, stepScale);
    const freqDecay = 1 - Math.pow(1 - 0.22, stepScale);
    const timeAlpha = 1 - Math.pow(1 - 0.45, stepScale);

    for (let i = 0; i < 256; i++) {
      const fIdx = Math.min(freqLen - 1, minBin + Math.floor(Math.pow(i / 255, 1.75) * binSpan));
      const rawF = frame.freqData[fIdx] / 255;
      const fRate = rawF > this.smoothFreq[i] ? freqAttack : freqDecay;
      this.smoothFreq[i] += (rawF - this.smoothFreq[i]) * fRate;

      const tVal = sampleSmoothWave(frame.timeData, i / 255);
      this.smoothTime[i] += (tVal - this.smoothTime[i]) * timeAlpha;
    }

    const sens = Math.max(0.4, Math.min(2.2, sensitivity));
    this.colorSpec = colorSpec;
    const palette = colorSpec.palette;

    // Keep effectiveFPS & Butterchurn relative surge engine synced cleanly to smoothed delta
    this.effectiveFPS = Math.max(20, Math.min(144, 60 / this.smoothFrameRatio));
    this.bcFrameCount += 1;

    const adjustRate = (rate: number, baseFps: number): number => Math.pow(rate, baseFps / this.effectiveFPS);

    // Butterchurn AudioLevels relative surge engine (bass_att / mid_att / treb_att):
    // Keeps quiet tracks punchy and prevents loud tracks from flattening into a static ceiling.
    const immBands = [frame.bass, frame.mid, frame.treble];
    for (let i = 0; i < 3; i++) {
      const imm = immBands[i];
      const fastRate = adjustRate(imm > this.bcAvg[i] ? 0.2 : 0.5, 30.0);
      this.bcAvg[i] = this.bcAvg[i] * fastRate + imm * (1 - fastRate);

      const longRate = adjustRate(this.bcFrameCount < 50 ? 0.9 : 0.992, 30.0);
      this.bcLongAvg[i] = this.bcLongAvg[i] * longRate + imm * (1 - longRate);

      if (this.bcLongAvg[i] < 0.008) {
        this.bcRel[i] = 1.0;
        this.bcAtt[i] = 1.0;
      } else {
        this.bcRel[i] = Math.max(0.25, Math.min(2.6, imm / this.bcLongAvg[i]));
        this.bcAtt[i] = Math.max(0.35, Math.min(2.2, this.bcAvg[i] / this.bcLongAvg[i]));
      }
    }

    const bassRel = this.bcRel[0];
    const midRel = this.bcRel[1];
    const trebRel = this.bcRel[2];

    // Modulate raw levels gently by Butterchurn's relative ratio when audio is present (silence stays truly still)
    const relLift = (raw: number, rel: number): number =>
      raw <= 0.015 ? raw : Math.min(1.55, raw * (0.68 + 0.34 * Math.max(0.45, Math.min(2.1, rel))));

    const rawBass = relLift(Math.min(1.5, frame.bass * sens), bassRel);
    const rawMid = relLift(Math.min(1.5, frame.mid * sens), midRel);
    const rawTreble = relLift(Math.min(1.5, frame.treble * sens), trebRel);
    const rawBeat = Math.min(1.5, frame.beat * sens);

    // FPS-compensated fast-attack / smooth-release envelopes so drums PUNCH cleanly at any refresh rate
    const bassAtk = adjustRate(0.45, 60);
    const bassRelRate = adjustRate(0.87, 60);
    this.smoothBass =
      rawBass > this.smoothBass
        ? this.smoothBass * bassAtk + rawBass * (1 - bassAtk)
        : this.smoothBass * bassRelRate + rawBass * (1 - bassRelRate);

    const midAtk = adjustRate(0.52, 60);
    const midRelRate = adjustRate(0.88, 60);
    this.smoothMid =
      rawMid > this.smoothMid
        ? this.smoothMid * midAtk + rawMid * (1 - midAtk)
        : this.smoothMid * midRelRate + rawMid * (1 - midRelRate);

    const trebAtk = adjustRate(0.48, 60);
    const trebRelRate = adjustRate(0.86, 60);
    this.smoothTreble =
      rawTreble > this.smoothTreble
        ? this.smoothTreble * trebAtk + rawTreble * (1 - trebAtk)
        : this.smoothTreble * trebRelRate + rawTreble * (1 - trebRelRate);

    const beatAtk = adjustRate(0.35, 60);
    const beatRelRate = adjustRate(0.84, 60);
    this.smoothBeat =
      rawBeat > this.smoothBeat
        ? this.smoothBeat * beatAtk + rawBeat * (1 - beatAtk)
        : this.smoothBeat * beatRelRate + rawBeat * (1 - beatRelRate);

    // Crisp independent 3-band onset detectors fortified with Butterchurn relative surge ratios
    const beatJump = rawBeat - this.prevRawBeat;
    const bassJump = rawBass - this.prevRawBass;
    const midJump = rawMid - this.prevRawMid;
    const trebleJump = rawTreble - this.prevRawTreble;
    this.prevRawBeat = rawBeat;
    this.prevRawBass = rawBass;
    this.prevRawMid = rawMid;
    this.prevRawTreble = rawTreble;

    const cooldownStep = Math.max(0.45, stepScale);
    this.beatCooldown = Math.max(0, this.beatCooldown - cooldownStep);
    this.snareCooldown = Math.max(0, this.snareCooldown - cooldownStep);
    this.trebleCooldown = Math.max(0, this.trebleCooldown - cooldownStep);
    this.beatTriggeredThisFrame = false;
    this.snareTriggeredThisFrame = false;
    this.trebleTriggeredThisFrame = false;

    // 1. BASS / KICK onset (absolute punch OR Butterchurn relative low-end surge)
    const bassOnset =
      this.beatCooldown <= 0 &&
      ((bassJump > 0.068 && rawBass > 0.22) ||
        (beatJump > 0.068 && rawBass > 0.26) ||
        (bassRel > 1.32 && bassJump > 0.032 && rawBass > 0.16));

    if (bassOnset) {
      this.beatTriggeredThisFrame = true;
      this.beatCooldown = 14;
      this.beatFlash = 1.0;
      this.beatPunch = Math.min(
        1.35,
        Math.max(this.beatPunch, rawBass * 1.05 + Math.max(beatJump, bassJump) * 1.05 + Math.max(0, bassRel - 1) * 0.2),
      );
      this.zoomKick = Math.min(0.85, this.zoomKick + 0.38);
    } else {
      const decay84 = adjustRate(0.85, 60);
      this.beatFlash *= decay84;
      this.beatPunch *= adjustRate(0.86, 60);
      this.zoomKick *= adjustRate(0.84, 60);
    }

    // 2. MIDS / VOCALS / SNARE onset (independent mid-range transient + relative surge)
    if (
      this.snareCooldown <= 0 &&
      ((midJump > 0.064 && rawMid > 0.18) || (midRel > 1.28 && midJump > 0.028 && rawMid > 0.14))
    ) {
      this.snareTriggeredThisFrame = true;
      this.snareCooldown = 12;
      this.snarePunch = Math.min(
        1.2,
        Math.max(this.snarePunch, rawMid * 0.96 + midJump * 1.45 + Math.max(0, midRel - 1) * 0.18),
      );
    } else {
      this.snarePunch *= adjustRate(0.85, 60);
    }

    // 3. TREBLE / HI-HATS / AIRY SPARKLE onset (independent high-frequency transient + relative surge)
    if (
      this.trebleCooldown <= 0 &&
      ((trebleJump > 0.052 && rawTreble > 0.13) || (trebRel > 1.26 && trebleJump > 0.024 && rawTreble > 0.1))
    ) {
      this.trebleTriggeredThisFrame = true;
      this.trebleCooldown = 11;
      this.treblePunch = Math.min(
        1.2,
        Math.max(this.treblePunch, rawTreble * 1.02 + trebleJump * 1.55 + Math.max(0, trebRel - 1) * 0.2),
      );
    } else {
      this.treblePunch *= adjustRate(0.83, 60);
    }

    // Elastic spring bass oscillator: crisp expand -> gentle overshoot -> smooth settle
    const springTarget = reducedMotion ? this.smoothBass * 0.25 : this.smoothBass * 0.62 + this.beatPunch * 0.78;
    const springForce = (springTarget - this.breathPulse) * 0.22 * stepScale;
    this.breathVel = (this.breathVel + springForce) * Math.pow(0.78, stepScale);
    this.breathPulse = Math.max(-0.2, Math.min(1.45, this.breathPulse + this.breathVel * stepScale));

    // Separated 3-Band Consecutive FIFO Delay Lines:
    const histLen = this.bassHistory.length;
    this.cascadeHead = (this.cascadeHead + 1) % histLen;
    this.bassHistory[this.cascadeHead] = this.breathPulse;
    this.midHistory[this.cascadeHead] = this.smoothMid * 0.65 + this.snarePunch * 0.95;
    this.trebleHistory[this.cascadeHead] = this.smoothTreble * 0.6 + this.treblePunch * 1.05;

    const tap0Bass = this.bassHistory[this.cascadeHead];
    const tap1Mid = this.midHistory[(this.cascadeHead - 7 + histLen) % histLen];
    const tap2BassEcho = this.bassHistory[(this.cascadeHead - 15 + histLen) % histLen];
    const tap3Treble = this.trebleHistory[(this.cascadeHead - 23 + histLen) % histLen];

    this.ringCascade[0] += (tap0Bass - this.ringCascade[0]) * adjustRate(0.5, 60);
    this.ringCascade[1] += (tap1Mid - this.ringCascade[1]) * adjustRate(0.44, 60);
    this.ringCascade[2] += (tap2BassEcho - this.ringCascade[2]) * adjustRate(0.4, 60);
    this.ringCascade[3] += (tap3Treble - this.ringCascade[3]) * adjustRate(0.42, 60);

    // Gradual continuous evolution (calm classic WMP choreography without abrupt spin flips)
    this.sceneAge += frameScale;
    this.spinFlipCooldown = Math.max(0, this.spinFlipCooldown - frameScale);
    if (!reducedMotion && this.sceneAge > 480) {
      this.sceneStage = (this.sceneStage + 1) % 4;
      this.sceneAge = 0;
      const foldsChoices = [3, 5, 4, 6, 5];
      this.symmetryTarget = foldsChoices[(this.sceneStage + Math.floor(this.flowTime)) % foldsChoices.length];
    }

    for (let s = 0; s < 4; s++) {
      const target = s === this.sceneStage ? 1 : 0;
      this.morphWeights[s] += (target - this.morphWeights[s]) * 0.02 * stepScale;
    }
    this.symmetrySmooth += (this.symmetryTarget - this.symmetrySmooth) * 0.022 * stepScale;
    this.spinDir += (this.spinDirTarget - this.spinDir) * 0.03 * stepScale;

    // Keep focal point anchored cleanly at screen center (no sweeping/wandering)
    this.focalX = 0;
    this.focalY = 0;

    // Calm, steady classic WMP swirl momentum & continuous wave/orbit clocks (zero phase jumps)
    const targetSwirl = reducedMotion
      ? 0.0015
      : this.spinDir *
        (0.008 +
          Math.sin(this.flowTime * 0.5) * 0.008 +
          this.smoothBass * 0.018 +
          this.beatPunch * 0.015);
    const swirlAlpha = 1 - Math.pow(0.9, stepScale);
    this.swirlVelocity += (targetSwirl - this.swirlVelocity) * swirlAlpha;
    const pace = frameScale * 1.2;
    this.swirlAngle += this.swirlVelocity * pace;
    this.flowTime += (reducedMotion
      ? 0.003
      : 0.012 + this.smoothBass * 0.02 + this.smoothMid * 0.01 + this.beatPunch * 0.012) * pace;
    this.wavePhase += (reducedMotion
      ? 0.005
      : 0.015 + this.smoothBass * 0.026 + this.smoothMid * 0.018 + this.beatPunch * 0.026) * pace;
    this.orbitAngleA += (reducedMotion
      ? 0.0025
      : this.spinDir * (0.008 + this.smoothBass * 0.018 + this.beatPunch * 0.018)) * pace;
    this.orbitAngleB += (reducedMotion
      ? -0.0018
      : -this.spinDir * (0.006 + this.smoothMid * 0.016 + this.snarePunch * 0.016)) * pace;
    this.earthSpin = (this.earthSpin + (reducedMotion ? 0.00022 : 0.0007 + this.smoothBass * 0.001 + this.beatPunch * 0.0009) * pace) % 1;
    this.scenePhase += (reducedMotion ? 0.0025 : 0.01 + this.smoothMid * 0.012) * pace;
    this.hueClock =
      (this.hueClock + (reducedMotion ? 0.03 : 0.16 + this.smoothMid * 0.42 + this.beatPunch * 0.45) * pace) % 360;

    switch (mode) {
      case 'alchemy':
        this.renderAlchemy(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'milkdrop-vortex':
        this.renderMilkdropVortex(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'starfield-tunnel':
        this.renderStarfieldTunnel(ctx, width, height, frame, sens, reducedMotion, starTunnelSpeed);
        break;
      case 'geiss-plasma':
        this.renderGeissPlasma(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'avs-fractal':
        this.renderAvsFractal(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'battery':
        this.renderBattery(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'bars-waves':
        this.renderBarsAndWaves(ctx, width, height, frame, palette, sens);
        break;
      case 'scope':
        this.renderScope(ctx, width, height, frame, palette, sens);
        break;
      case 'ambience':
        this.renderAmbience(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'wmp-starburst':
        this.renderStarburst(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'firestorm':
        this.renderFirestorm(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'aurora':
        this.renderAurora(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'eclipse':
        this.renderEclipse(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'kaleidoscope':
        this.renderKaleidoscope(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'planet-earth':
        this.renderPlanetEarth(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'fractal-spiral':
        this.renderFractalSpiral(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'escher-cubes':
        this.renderEscherCubes(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'all-seeing-eye':
        this.renderCosmicEye(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'plenoptic':
        this.renderPlenoptic(ctx, width, height, frame, sens, reducedMotion);
        break;
      default:
        this.renderAmbience(ctx, width, height, frame, sens, reducedMotion);
        break;
    }
  }

  private applyLiquidFeedback(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    zoom: number,
    rot: number,
    driftX: number,
    driftY: number,
    alpha: number,
    reducedMotion: boolean,
    originX = w * 0.5,
    originY = h * 0.5,
    edgeFade = 0.34,
    opticalBloom = false,
  ): void {
    const srcW = ctx.canvas.width;
    const srcH = ctx.canvas.height;
    if (this.feedbackCanvas.width !== srcW || this.feedbackCanvas.height !== srcH) {
      this.feedbackCanvas.width = srcW;
      this.feedbackCanvas.height = srcH;
    }
    const fb = this.feedbackCtx;
    if (fb && !reducedMotion) {
      // Exact 1:1 pixel copy at backing resolution (avoids resampling blur)
      fb.drawImage(ctx.canvas, 0, 0);
    }

    // FPS-compensated MilkDrop exponential decay so trails behave identically across 60Hz/120Hz/144Hz monitors
    const fpsAdjustedAlpha = Math.pow(Math.max(0.05, Math.min(0.97, alpha)), 60 / this.effectiveFPS);

    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    if (fb && !reducedMotion) {
      const step = this.stepScale;
      const effZoom = Math.pow(Math.max(0.9, zoom), step);
      const effAlpha = Math.pow(Math.max(0.05, Math.min(0.97, alpha)), step);
      ctx.globalAlpha = effAlpha;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(originX + driftX * step, originY + driftY * step);
      ctx.rotate(rot * step);
      ctx.scale(effZoom, effZoom);
      ctx.drawImage(this.feedbackCanvas, -originX, -originY, w, h);

      // Butterchurn-inspired secondary additive optical bloom pass (ONLY for expressive non-classic modes!)
      if (opticalBloom) {
        const bloomAlpha = Math.min(0.24, 0.09 + Math.max(0, this.bcAtt[2] - 0.85) * 0.09 + this.beatPunch * 0.06);
        const microZoom = 1.007 + this.zoomKick * 0.006;
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = bloomAlpha;
        ctx.scale(microZoom, microZoom);
        ctx.drawImage(this.feedbackCanvas, -originX, -originY, w, h);
      }
    }
    ctx.restore();

    // Gently dissolve outer feedback trails beyond the focal so the canvas stays deep velvety black
    if (edgeFade > 0) {
      const minDim = Math.min(w, h);
      const maxDim = Math.max(w, h);
      const fadeGrad = ctx.createRadialGradient(
        originX,
        originY,
        minDim * 0.16,
        originX,
        originY,
        maxDim * 0.62,
      );
      fadeGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      fadeGrad.addColorStop(0.55, `rgba(0, 0, 0, ${(edgeFade * 0.45).toFixed(3)})`);
      fadeGrad.addColorStop(1, `rgba(0, 0, 0, ${edgeFade.toFixed(3)})`);
      ctx.fillStyle = fadeGrad;
      ctx.fillRect(0, 0, w, h);
    }
  }

  /**
   * Alchemy: Random (Clean Classic WMP Alchemy — Smooth Centered Morphing Silk & Luminous Core)
   * Pure centered luminous core with smooth, broad symmetrical silk tendrils evolving organically —
   * no flying orbs, no stray spark dots, and no jagged spikes.
   */
  private renderAlchemy(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);

    // Dynamic 4-stage silk morph: Radiant Bloom -> Spiral Turbine -> Magnetic Pull -> Harmonic Ribbon Cascade
    const wTilt = this.morphWeights[1];
    const wPull = this.morphWeights[2];
    const wCascade = this.morphWeights[3];
    const baseZoom =
      wPull > 0.45
        ? 0.984 - this.smoothBass * 0.018 - this.zoomKick * 0.014
        : 1.018 + this.smoothBass * 0.032 + this.zoomKick * 0.024;
    const rot =
      this.spinDir *
      (0.012 + this.smoothMid * 0.018 + this.beatPunch * 0.018) *
      (0.35 + 0.65 * Math.sin(this.flowTime * 0.45));

    this.applyLiquidFeedback(ctx, w, h, baseZoom, rot, 0, 0, 0.78, reducedMotion, cx, cy, 0.46, true);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const baseHue = this.getHue(0);
    const secHue = this.getHue(58);
    const tertHue = this.getHue(124);

    const petals = Math.max(3, Math.min(6, Math.round(this.symmetrySmooth)));
    const burstPower = Math.min(1.75, this.smoothBass * 0.8 + this.breathPulse * 0.85);
    const curlFactor = 1.2 + wTilt * 1.35 - wPull * 0.45 + wCascade * 0.75;
    const reachScale = 0.34 + burstPower * 0.17 - wPull * 0.07;

    ctx.save();
    ctx.translate(cx, cy);

    for (let p = 0; p < petals; p++) {
      const cascadeLift = this.ringCascade[p % 4];
      const baseRot = (p / petals) * Math.PI * 2 + this.orbitAngleA * 0.72 + Math.sin(this.scenePhase * 0.6 + p) * wTilt * 0.22;
      for (const mirror of [-1, 1]) {
        const pts: Point2D[] = [];
        const samples = 28;
        for (let i = 0; i <= samples; i++) {
          const t = i / samples;
          const band = sampleSmoothBand(frame.freqData, t * 0.65, sens, 110);
          const wave = sampleSmoothWave(frame.timeData, (t * 0.45 + p * 0.08) % 0.95) * sens;

          // Dynamic silk unfurl & turbine twist smoothly morphing across stages
          const curl =
            Math.sin(t * (2.2 + wCascade * 1.0) - this.wavePhase * 0.95 + p * 0.5) *
              (0.44 + this.smoothMid * 0.42 + this.snarePunch * 0.22) +
            Math.cos(t * 1.5 + this.orbitAngleB * 0.5) * (0.24 + wTilt * 0.28);
          const angle = baseRot + mirror * (t * curlFactor + curl);

          const radius =
            minDim * (0.04 + Math.pow(t, 0.88) * (reachScale + cascadeLift * 0.085)) +
            band * minDim * 0.072 * Math.sin(t * Math.PI) +
            wave * minDim * 0.06 * Math.sin(t * Math.PI);

          pts.push({
            x: Math.cos(angle) * radius,
            y: Math.sin(angle) * radius,
          });
        }

        const end = pts[pts.length - 1];
        const washGrad = ctx.createLinearGradient(0, 0, end.x, end.y);
        washGrad.addColorStop(0, `hsla(${baseHue}, 98%, 64%, ${0.16 + this.smoothBass * 0.1})`);
        washGrad.addColorStop(0.55, `hsla(${secHue}, 94%, 56%, ${0.1 + this.smoothMid * 0.08})`);
        washGrad.addColorStop(1, `hsla(${tertHue}, 92%, 52%, 0.0)`);

        traceSmoothSpline(ctx, pts, false);
        ctx.strokeStyle = washGrad;
        ctx.lineWidth = 10 + this.smoothBass * 18 + Math.max(0, this.breathPulse) * 8;
        ctx.stroke();

        const coreGrad = ctx.createLinearGradient(0, 0, end.x, end.y);
        coreGrad.addColorStop(0, `hsla(${(baseHue + 20) % 360}, 100%, 84%, 0.72)`);
        coreGrad.addColorStop(0.55, `hsla(${secHue}, 98%, 70%, 0.46)`);
        coreGrad.addColorStop(1, `hsla(${tertHue}, 96%, 62%, 0.05)`);

        traceSmoothSpline(ctx, pts, false);
        ctx.strokeStyle = coreGrad;
        ctx.lineWidth = 1.6 + this.smoothBass * 2.1;
        ctx.stroke();
      }
    }

    // Elastic spring-breathing luminous alchemy core
    const coreR = minDim * (0.075 + Math.max(0, this.breathPulse) * 0.095 + this.smoothBass * 0.04);
    const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 2.1);
    coreGrad.addColorStop(0, `hsla(${(baseHue + 24) % 360}, 100%, 88%, ${0.34 + this.smoothBass * 0.3})`);
    coreGrad.addColorStop(0.45, `hsla(${secHue}, 95%, 56%, ${0.16 + this.smoothMid * 0.16})`);
    coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 2.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    ctx.restore();
  }

  /**
   * MilkDrop: Particle Vortex (Smooth Centered Fluid Spiral & Shallow-Wave Core Ring)
   * Clean orbital flow currents sweeping around a centered focal ring with shallow rounded waves —
   * no erratic spark bursts or jittery turbulence.
   */
  private renderMilkdropVortex(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);

    const pullIn = this.morphWeights[2] > 0.5;
    const wTilt = this.morphWeights[1] + this.morphWeights[3] * 0.5;
    const zoom = pullIn
      ? 0.984 - this.smoothBass * 0.018
      : 1.02 + this.smoothBass * 0.034 + this.zoomKick * 0.024;
    const swirl =
      this.spinDir *
      (0.016 + this.smoothMid * 0.02 + this.beatPunch * 0.018) *
      (0.5 + 0.5 * Math.cos(this.flowTime * 0.45));
    this.applyLiquidFeedback(ctx, w, h, zoom, swirl, 0, 0, 0.77, reducedMotion, cx, cy, 0.46, true);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const step = this.stepScale;
    const speedMult = (reducedMotion ? 0.25 : 1.05 + this.smoothBass * 2.3 + Math.max(0, this.breathPulse) * 1.45) * step;

    for (let i = 0; i < this.vortexParticles.length; i++) {
      const p = this.vortexParticles[i];
      p.ppx = p.px;
      p.ppy = p.py;
      p.px = p.x;
      p.py = p.y;

      const r = Math.sqrt(p.x * p.x + p.y * p.y) + 0.002;
      const theta = Math.atan2(p.y, p.x);

      const gentleDrift = Math.sin(r * 3.6 - this.wavePhase * 0.9) * (0.28 + wTilt * 0.22);
      const tangentX = -Math.sin(theta + gentleDrift) * this.spinDir;
      const tangentY = Math.cos(theta + gentleDrift) * this.spinDir;
      const radialSign = pullIn ? -0.44 : 0.36;
      const radialPull = radialSign + Math.sin(r * 4.2 - this.wavePhase * 1.1) * 0.14 + this.smoothBass * 0.34;

      const vx = (tangentX * 0.95 + (p.x / r) * radialPull) * p.speed * speedMult;
      const vy = (tangentY * 0.95 + (p.y / r) * radialPull) * p.speed * speedMult;

      p.x += vx;
      p.y += vy;
      p.life += step;

      if (Math.hypot(p.x, p.y) > 0.88 || (pullIn && r < 0.03) || p.life > p.maxLife) {
        this.vortexParticles[i] = this.spawnFlowParticle(pullIn);
        continue;
      }

      const energy = sampleSmoothBand(frame.freqData, (i % 64) / 64, sens, 120);
      const lifeEnv = Math.sin((p.life / p.maxLife) * Math.PI);
      const outerFade = Math.max(0.08, 1 - Math.max(0, r - 0.18) * 1.45);
      const hue = this.getHue(p.hueOffset + r * 145);

      const x0 = cx + p.ppx * minDim;
      const y0 = cy + p.ppy * minDim;
      const x1 = cx + p.px * minDim;
      const y1 = cy + p.py * minDim;
      const x2 = cx + p.x * minDim;
      const y2 = cy + p.y * minDim;

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(x1, y1, x2, y2);
      ctx.strokeStyle = `hsla(${hue}, 96%, 68%, ${Math.min(0.75, lifeEnv * outerFade * (0.28 + energy * 0.44))})`;
      ctx.lineWidth = p.size * (0.68 + energy * 0.7 + this.beatPunch * 0.25);
      ctx.stroke();
    }

    // Elastic spring-pulsing circular focal core + dynamic 3D-tilting shallow-wave audio ring
    const coreR = minDim * (0.09 + Math.max(0, this.breathPulse) * 0.085 + this.smoothBass * 0.035);
    const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 1.85);
    coreGrad.addColorStop(0, `hsla(${this.getHue(35)}, 100%, 86%, ${0.4 + this.smoothBass * 0.3})`);
    coreGrad.addColorStop(0.5, `hsla(${this.getHue(12)}, 96%, 56%, ${0.16 + this.smoothMid * 0.14})`);
    coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 1.85, 0, Math.PI * 2);
    ctx.fill();

    const ringPts: Point2D[] = [];
    const ringR = minDim * (0.145 + this.ringCascade[0] * 0.092 + this.smoothBass * 0.03);
    const lobes = Math.max(3, Math.min(5, Math.round(this.symmetrySmooth)));
    const tiltAspect = 1 - wTilt * 0.26 * (0.5 + 0.5 * Math.sin(this.scenePhase * 0.9));
    const ringRoll = this.orbitAngleB * 0.55;
    const cosR = Math.cos(ringRoll);
    const sinR = Math.sin(ringRoll);
    const steps = 64;
    for (let i = 0; i < steps; i++) {
      const frac = i / steps;
      const ang = frac * Math.PI * 2 + this.orbitAngleA * 0.65;
      const band = samplePeriodicBand(frame.freqData, frac, sens, 110);
      const shallowWave =
        Math.sin(frac * Math.PI * 2 * lobes + this.wavePhase * 1.2) * minDim * (0.014 + this.smoothMid * 0.022) +
        band * minDim * 0.026;
      const rad = ringR + shallowWave;
      const lx = Math.cos(ang) * rad;
      const ly = Math.sin(ang) * rad * tiltAspect;
      ringPts.push({ x: cx + lx * cosR - ly * sinR, y: cy + lx * sinR + ly * cosR });
    }

    traceSmoothSpline(ctx, ringPts, true);
    ctx.strokeStyle = `hsla(${this.getHue(35)}, 100%, 68%, ${0.26 + Math.max(0, this.breathPulse) * 0.22})`;
    ctx.lineWidth = 9 + this.smoothBass * 10 + Math.max(0, this.breathPulse) * 4;
    ctx.stroke();

    traceSmoothSpline(ctx, ringPts, true);
    ctx.strokeStyle = `hsla(${this.getHue(55)}, 100%, 88%, 0.88)`;
    ctx.lineWidth = 2.0 + this.beatPunch * 1.6;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Star Tunnel (Curving 3D Galaxy Flight with Sweeping Turns/Dips/Dives, Sparkling Stars & Beat Shockwaves)
   * The only visualizer whose vanishing focal point sways organically through 3D curves, turns, dips, and dives,
   * paired with twinkling galaxy starlight (no harsh lines) and crisp beat-by-beat shockwaves racing down the tunnel.
   */
  private renderStarfieldTunnel(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
    tunnelSpeed = 0.55,
  ): void {
    // Pure pitch-black cosmic void (no hazy background wash) so stars & neon tunnel rings are razor-crisp
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const speedScale = Math.max(0.18, Math.min(1.6, tunnelSpeed));
    const dt = (reducedMotion ? 0.35 : 1.0) * this.stepScale;

    const bass = Math.min(1.5, this.smoothBass * sens);
    const mid = Math.min(1.5, this.smoothMid * sens);
    const treble = Math.min(1.5, this.smoothTreble * sens);
    const flash = this.beatFlash;
    const kick = this.beatPunch;
    const snare = this.snarePunch;

    // 1. Evolving 3D Flight Path Engine: graceful sweeping turns, climbs, and dives
    const flightRate = dt * (0.45 + speedScale * 0.55);
    this.tunnelSwayClock += flightRate * (0.011 + mid * 0.008);
    this.tunnelCurveTimer -= flightRate;

    if (this.tunnelCurveTimer <= 0) {
      const angle = Math.random() * Math.PI * 2;
      const intensity = 0.22 + Math.random() * 0.34;
      this.tunnelTargetX = Math.cos(angle) * intensity;
      this.tunnelTargetY = Math.sin(angle) * intensity * 0.78;
      this.tunnelCurveTimer = 105 + Math.random() * 145;
    }

    const steerStiff = 0.0022 * flightRate;
    const steerDamp = Math.pow(0.945, flightRate);
    this.tunnelCurveVelX = (this.tunnelCurveVelX + (this.tunnelTargetX - this.tunnelCurveX) * steerStiff) * steerDamp;
    this.tunnelCurveVelY = (this.tunnelCurveVelY + (this.tunnelTargetY - this.tunnelCurveY) * steerStiff) * steerDamp;
    this.tunnelCurveX = Math.max(-0.56, Math.min(0.56, this.tunnelCurveX + this.tunnelCurveVelX));
    this.tunnelCurveY = Math.max(-0.46, Math.min(0.46, this.tunnelCurveY + this.tunnelCurveVelY));

    const weaveX = Math.sin(this.tunnelSwayClock * 0.9) * 0.085 + Math.cos(this.tunnelSwayClock * 0.43) * 0.045;
    const weaveY = Math.cos(this.tunnelSwayClock * 0.76) * 0.07 + Math.sin(this.tunnelSwayClock * 0.37) * 0.04;
    const totalBendX = reducedMotion ? 0 : this.tunnelCurveX + weaveX;
    const totalBendY = reducedMotion ? 0 : this.tunnelCurveY + weaveY;

    const targetRoll = -totalBendX * 0.32 - this.tunnelCurveVelX * 12;
    this.tunnelRoll += (targetRoll - this.tunnelRoll) * 0.055;

    const tunnelOffsetAt = (z: number): Point2D => {
      const bendPow = Math.pow(z, 1.6);
      const sCurve = Math.sin(z * Math.PI) * 0.2;
      return {
        x: cx + (totalBendX * bendPow + weaveX * sCurve) * (w * 0.42),
        y: cy + (totalBendY * bendPow + weaveY * sCurve) * (h * 0.38),
      };
    };

    // 2. Speed-controlled forward flight cadence & Consecutive 3-Band Wave Launcher (Bass -> Mids -> Treble)
    const ringForwardStep = reducedMotion
      ? 0.004 * speedScale
      : (0.0088 + bass * 0.0052) * speedScale;
    this.tunnelTravel = (this.tunnelTravel + ringForwardStep) % 1;

    const enqueueBandWave = (band: 'bass' | 'mid' | 'treble', strength: number, hueOffset: number) => {
      const existing = this.tunnelWaveQueue.find((item) => item.band === band);
      if (existing) {
        existing.strength = Math.max(existing.strength, strength);
        return;
      }
      if (this.tunnelWaveQueue.length < 4) {
        this.tunnelWaveQueue.push({ band, strength, hue: this.getHue(hueOffset) });
      }
    };

    if (this.beatTriggeredThisFrame) {
      enqueueBandWave('bass', Math.min(1.45, 0.88 + kick * 0.52), 0);
    }
    if (this.snareTriggeredThisFrame) {
      enqueueBandWave('mid', Math.min(1.3, 0.72 + snare * 0.52), 85);
    }
    if (this.trebleTriggeredThisFrame) {
      enqueueBandWave('treble', Math.min(1.25, 0.65 + this.treblePunch * 0.55), 175);
    }

    const newestWaveZ =
      this.tunnelBeatWaves.length > 0 ? this.tunnelBeatWaves[this.tunnelBeatWaves.length - 1].z : 0;
    const minWaveSpacingZ = 0.2;

    if (
      this.tunnelWaveQueue.length > 0 &&
      (this.tunnelBeatWaves.length === 0 || 0.97 - newestWaveZ >= minWaveSpacingZ)
    ) {
      const nextWave = this.tunnelWaveQueue.shift()!;
      if (this.tunnelBeatWaves.length >= 7) {
        this.tunnelBeatWaves.shift();
      }
      this.tunnelBeatWaves.push({
        z: 0.97,
        strength: nextWave.strength,
        hue: nextWave.hue,
        band: nextWave.band,
      });
    }

    const waveForwardSpeed = (0.0138 + bass * 0.0048) * Math.max(0.45, speedScale * 0.9) * dt;
    this.tunnelWaveImpact *= Math.pow(0.84, dt);
    for (let i = this.tunnelBeatWaves.length - 1; i >= 0; i--) {
      const bw = this.tunnelBeatWaves[i];
      const prevZ = bw.z;
      bw.z -= waveForwardSpeed * (0.55 + (1 - bw.z) * 0.92);

      if (prevZ > 0.085 && bw.z <= 0.085) {
        const bandImpactScale = bw.band === 'bass' ? 1.0 : bw.band === 'mid' ? 0.52 : 0.28;
        this.tunnelWaveImpact = Math.min(
          1.22,
          Math.max(this.tunnelWaveImpact, (0.68 + bw.strength * 0.4) * bandImpactScale),
        );
        this.tunnelImpactHue = bw.hue;
      }

      if (bw.z <= 0.012) {
        this.tunnelBeatWaves.splice(i, 1);
      }
    }

    const fov = minDim * (0.6 + this.tunnelWaveImpact * 0.12 + Math.max(0, this.ringCascade[2]) * 0.02);
    const vanishPt = tunnelOffsetAt(1.0);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // Helper: crisp tapered diamond 4-point (+ optional 8-point) starburst flare matching the reference stars
    const drawDiamondStar = (
      sx: number,
      sy: number,
      spikeLen: number,
      coreRad: number,
      hue: number,
      sat: number,
      alpha: number,
      eightPoint: boolean,
    ) => {
      const thin = Math.max(0.5, coreRad * 0.44);
      // Vivid colored starlight cross
      ctx.fillStyle = `hsla(${hue}, ${sat}%, 80%, ${Math.min(0.92, alpha * 0.78)})`;
      ctx.beginPath();
      ctx.moveTo(sx, sy - spikeLen);
      ctx.lineTo(sx + thin, sy - thin);
      ctx.lineTo(sx + spikeLen, sy);
      ctx.lineTo(sx + thin, sy + thin);
      ctx.lineTo(sx, sy + spikeLen);
      ctx.lineTo(sx - thin, sy + thin);
      ctx.lineTo(sx - spikeLen, sy);
      ctx.lineTo(sx - thin, sy - thin);
      ctx.closePath();
      ctx.fill();

      // White-hot diamond center flare
      const innerLen = spikeLen * 0.66;
      const innerThin = thin * 0.58;
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.99, alpha * 0.98)})`;
      ctx.beginPath();
      ctx.moveTo(sx, sy - innerLen);
      ctx.lineTo(sx + innerThin, sy - innerThin);
      ctx.lineTo(sx + innerLen, sy);
      ctx.lineTo(sx + innerThin, sy + innerThin);
      ctx.lineTo(sx, sy + innerLen);
      ctx.lineTo(sx - innerThin, sy + innerThin);
      ctx.lineTo(sx - innerLen, sy);
      ctx.lineTo(sx - innerThin, sy - innerThin);
      ctx.closePath();
      ctx.fill();

      // Secondary 45-degree diagonal glints on bright hero stars
      if (eightPoint) {
        const diag = spikeLen * 0.46;
        ctx.strokeStyle = `hsla(${hue}, ${Math.max(18, sat - 20)}%, 95%, ${alpha * 0.62})`;
        ctx.lineWidth = Math.max(0.6, thin * 0.65);
        ctx.beginPath();
        ctx.moveTo(sx - diag, sy - diag);
        ctx.lineTo(sx + diag, sy + diag);
        ctx.moveTo(sx + diag, sy - diag);
        ctx.lineTo(sx - diag, sy + diag);
        ctx.stroke();
      }
    };

    // 3. Dense Pinpoint Star Cluster & Brilliant Diamond Core right inside the distant tunnel vanishing throat
    const coreR = minDim * (0.14 + bass * 0.02 + flash * 0.015);
    for (let gIdx = 0; gIdx < 68; gIdx++) {
      const seedA = gIdx * 2.3999632; // golden angle
      const distNorm = Math.pow((gIdx + 0.5) / 68, 0.72);
      const gx = vanishPt.x + Math.cos(seedA + this.tunnelRoll * 0.4) * coreR * 0.85 * distNorm;
      const gy = vanishPt.y + Math.sin(seedA + this.tunnelRoll * 0.4) * coreR * 0.58 * distNorm;
      const tw = 0.5 + 0.5 * Math.sin(this.flowTime * (2.2 + (gIdx % 5) * 0.6) + gIdx * 1.7);
      const r = (0.55 + (1 - distNorm) * 1.25) * (0.88 + treble * 0.22);
      const al = (0.34 + (1 - distNorm) * 0.54) * (0.58 + tw * 0.42);
      ctx.fillStyle =
        gIdx % 7 === 0
          ? `rgba(255, 224, 170, ${al})`
          : gIdx % 3 === 0
            ? `rgba(170, 225, 255, ${al})`
            : `rgba(245, 250, 255, ${al})`;
      ctx.beginPath();
      ctx.arc(gx, gy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const coreStarR = minDim * (0.013 + flash * 0.011 + treble * 0.005);
    const coreGlow = ctx.createRadialGradient(vanishPt.x, vanishPt.y, 0, vanishPt.x, vanishPt.y, coreStarR * 3.4);
    coreGlow.addColorStop(0, `rgba(255, 255, 255, ${0.9 + flash * 0.1})`);
    coreGlow.addColorStop(0.32, `hsla(${this.getHue(18)}, 95%, 80%, ${0.38 + flash * 0.25})`);
    coreGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = coreGlow;
    ctx.beginPath();
    ctx.arc(vanishPt.x, vanishPt.y, coreStarR * 3.4, 0, Math.PI * 2);
    ctx.fill();
    drawDiamondStar(vanishPt.x, vanishPt.y, coreStarR * 2.8, coreStarR * 0.8, 208, 88, 0.94, true);

    // 4. 520 Sparkling Galaxy Tunnel & Deep-Space Diamond Stars (TREBLE waves ignite their glints layer-by-layer!)
    const starStep = reducedMotion
      ? 0.0026 * speedScale
      : (0.0068 + bass * 0.0038) * speedScale;
    const cosRoll = Math.cos(this.tunnelRoll);
    const sinRoll = Math.sin(this.tunnelRoll);

    for (let i = 0; i < this.tunnelStars.length; i++) {
      const s = this.tunnelStars[i];
      s.z -= starStep * (0.62 + (1 - s.z) * 0.88);
      if (s.z <= 0.032) {
        const ang = Math.random() * Math.PI * 2;
        const onWall = i < 340;
        const rad = onWall
          ? 0.21 + (Math.random() - 0.5) * 0.13 + Math.random() * 0.15
          : 0.34 + Math.pow(Math.random(), 0.7) * 1.44;
        s.x = Math.cos(ang) * rad;
        s.y = Math.sin(ang) * rad;
        s.z = 0.95 + Math.random() * 0.05;
        s.twinklePhase = Math.random() * Math.PI * 2;
        continue;
      }

      const depth = s.z;
      const proximity = 1 - depth;
      const center = tunnelOffsetAt(depth);

      const rx = s.x * cosRoll - s.y * sinRoll;
      const ry = s.x * sinRoll + s.y * cosRoll;

      const sx = center.x + (rx / depth) * fov * 0.54;
      const sy = center.y + (ry / depth) * fov * 0.54;
      if (sx < -45 || sx > w + 45 || sy < -45 || sy > h + 45) continue;

      let trebleWaveBoost = 0;
      let midWaveGlow = 0;
      for (let b = 0; b < this.tunnelBeatWaves.length; b++) {
        const bw = this.tunnelBeatWaves[b];
        const dz = Math.abs(depth - bw.z);
        if (dz < 0.095) {
          const k = 1 - dz / 0.095;
          const hit = k * k * bw.strength;
          if (bw.band === 'treble') {
            trebleWaveBoost = Math.max(trebleWaveBoost, hit);
          } else if (bw.band === 'mid') {
            midWaveGlow = Math.max(midWaveGlow, hit * 0.42);
          }
        }
      }

      const twinkle =
        0.6 +
        0.34 * Math.sin(this.flowTime * s.twinkleSpeed + s.twinklePhase) +
        trebleWaveBoost * 1.25 +
        midWaveGlow * 0.35;
      const alpha = Math.min(0.99, Math.pow(proximity, 0.6) * (0.34 + twinkle * 0.52));
      const starR = Math.max(0.65, s.size * (0.26 + proximity * 1.18) * (1 + trebleWaveBoost * 0.65 + midWaveGlow * 0.2));

      // Crisp natural star colors from star-tunnel.jpeg: electric sapphire, ice-white/cyan, soft violet, & champagne gold
      const starHue =
        s.starTemp < 0.44
          ? 212
          : s.starTemp < 0.68
            ? 196
            : s.starTemp < 0.82
              ? 288
              : 38;
      const starSat = s.starTemp < 0.44 ? 92 : s.starTemp < 0.68 ? 82 : s.starTemp < 0.82 ? 78 : 86;
      const starLight = Math.min(99, 80 + proximity * 14 + trebleWaveBoost * 12);

      // Subtle outer-edge radial warp streak for close hero stars whipping past the corners
      if (proximity > 0.62 && s.size > 1.75 && i % 5 === 0) {
        const prevDepth = Math.min(0.99, depth + starStep * 3.8);
        const prevCenter = tunnelOffsetAt(prevDepth);
        const px = prevCenter.x + (rx / prevDepth) * fov * 0.54;
        const py = prevCenter.y + (ry / prevDepth) * fov * 0.54;
        const streakGrad = ctx.createLinearGradient(px, py, sx, sy);
        streakGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
        streakGrad.addColorStop(1, `hsla(${starHue}, ${starSat}%, 84%, ${alpha * 0.36})`);
        ctx.strokeStyle = streakGrad;
        ctx.lineWidth = Math.max(0.75, starR * 0.48);
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(sx, sy);
        ctx.stroke();
      }

      if (starR > 1.05) {
        const haloR = starR * (2.8 + trebleWaveBoost * 2.2 + midWaveGlow * 0.7);
        const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, haloR);
        halo.addColorStop(0, `hsla(${starHue}, ${starSat}%, ${starLight}%, ${Math.min(0.86, alpha * 0.72)})`);
        halo.addColorStop(0.42, `hsla(${starHue}, ${starSat}%, 64%, ${alpha * 0.24})`);
        halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = `hsla(${starHue}, ${Math.max(10, starSat - 48)}%, ${Math.min(100, starLight + 14)}%, ${alpha})`;
      ctx.beginPath();
      ctx.arc(sx, sy, starR, 0, Math.PI * 2);
      ctx.fill();

      // Brilliant tapered 4-point & 8-point diamond starbursts like star-tunnel.jpeg
      if (s.isSparkle && proximity > 0.18 && (twinkle > 0.76 || trebleWaveBoost > 0.1)) {
        const spikeLen = starR * (3.6 + twinkle * 1.65 + trebleWaveBoost * 4.0);
        drawDiamondStar(sx, sy, spikeLen, starR, starHue, starSat, alpha, starR > 1.65);
      }
    }

    // 5. 24 Perspective-Packed Curving 3D Tunnel Neon Rings (using dynamic cycling/theme colors!)
    // BASS waves expand each ring | MID waves sculpt subtle harmonic ripples | TREBLE waves ignite the white-hot core!
    const ringCount = 24;
    const maxDrawR = Math.hypot(w, h) * 0.76;

    for (let r = ringCount - 1; r >= 0; r--) {
      const zLin = ((r / ringCount - this.tunnelTravel) + 1) % 1;
      const depth = 0.038 + Math.pow(zLin, 1.48) * 0.962;
      const proximity = 1 - depth;
      const center = tunnelOffsetAt(depth);

      let bassHit = 0;
      let midHit = 0;
      let trebleHit = 0;
      for (let b = 0; b < this.tunnelBeatWaves.length; b++) {
        const bw = this.tunnelBeatWaves[b];
        const dz = Math.abs(depth - bw.z);
        if (dz < 0.095) {
          const k = 1 - dz / 0.095;
          const hit = k * k * bw.strength;
          if (bw.band === 'bass') bassHit = Math.max(bassHit, hit);
          else if (bw.band === 'mid') midHit = Math.max(midHit, hit);
          else trebleHit = Math.max(trebleHit, hit);
        }
      }

      const beatScale = 1 + bassHit * 0.22 + bass * 0.03;
      const radius = (0.22 / depth) * fov * 0.5 * beatScale;
      if (radius > maxDrawR || radius < 4) continue;

      const band = sampleSmoothBand(frame.freqData, proximity * 0.72, sens, 120);
      const totalHit = Math.min(1.3, bassHit + midHit * 0.8 + trebleHit * 0.65);
      const hue = this.getHue(depth * 165 + this.sceneStage * 22 + bassHit * 18 + midHit * 75 + trebleHit * 140);
      const depthFade = Math.min(1, proximity * 1.55) * Math.min(1, (depth - 0.036) / 0.05);
      const edgeFade = radius > maxDrawR * 0.84 ? Math.max(0, 1 - (radius - maxDrawR * 0.84) / (maxDrawR * 0.16)) : 1;
      const alpha = Math.min(0.96, depthFade * edgeFade * (0.28 + band * 0.16 + totalHit * 0.58));
      if (alpha <= 0.02) continue;

      const rx = radius * (1 + Math.sin(this.wavePhase * 0.48 + r * 0.6) * (0.01 + midHit * 0.03));
      const ry = radius * (1 - Math.sin(this.wavePhase * 0.48 + r * 0.6) * (0.01 + midHit * 0.03));
      const rot = this.tunnelRoll + depth * 0.9;

      // Glowing outer neon aura
      ctx.beginPath();
      ctx.ellipse(center.x, center.y, rx, ry, rot, 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${hue}, 96%, ${58 + bassHit * 18 + midHit * 15}%, ${alpha * (0.2 + bassHit * 0.42 + midHit * 0.28)})`;
      ctx.lineWidth = Math.max(2.0, Math.pow(proximity, 1.32) * (7.5 + bassHit * 13 + midHit * 6.5));
      ctx.stroke();

      // Razor-crisp luminous inner rim
      ctx.beginPath();
      ctx.ellipse(center.x, center.y, rx, ry, rot, 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${(hue + 18) % 360}, ${Math.max(24, 92 - (bassHit + trebleHit) * 44)}%, ${Math.min(99, 76 + bassHit * 18 + trebleHit * 22 + midHit * 12)}%, ${alpha})`;
      ctx.lineWidth = Math.max(0.9, Math.pow(proximity, 1.2) * (1.8 + bassHit * 2.8 + midHit * 1.4 + trebleHit * 1.8));
      ctx.stroke();
    }

    // 6. Dedicated Consecutive Band-Signature Shockwave Rings racing past the viewer
    const screenDiag = Math.hypot(w, h) * 0.78;
    for (let b = 0; b < this.tunnelBeatWaves.length; b++) {
      const bw = this.tunnelBeatWaves[b];
      const depth = Math.max(0.014, bw.z);
      const proximity = 1 - depth;
      const center = tunnelOffsetAt(depth);
      const radius = (0.22 / depth) * fov * 0.52 * (1.05 + bw.strength * 0.11);
      if (radius > screenDiag) continue;

      const farFade = Math.min(1, proximity * 3.4);
      const edgeSweepFade = radius > screenDiag * 0.74 ? Math.max(0, 1 - (radius - screenDiag * 0.74) / (screenDiag * 0.26)) : 1;
      const wAlpha = Math.min(0.96, farFade * edgeSweepFade * (0.58 + bw.strength * 0.34));
      if (wAlpha <= 0.02) continue;

      if (bw.band === 'bass') {
        ctx.beginPath();
        ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `hsla(${bw.hue}, 100%, 66%, ${wAlpha * 0.44})`;
        ctx.lineWidth = Math.max(5.5, proximity * 25 * bw.strength);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 250, 255, ${wAlpha * 0.94})`;
        ctx.lineWidth = Math.max(2.0, proximity * 4.4 * bw.strength);
        ctx.stroke();
      } else if (bw.band === 'mid') {
        const midPts: Point2D[] = [];
        const segs = 44;
        for (let s = 0; s < segs; s++) {
          const ang = (s / segs) * Math.PI * 2;
          const waveOffset = Math.sin(ang * 6 + this.wavePhase * 1.4 + depth * 5) * radius * 0.07 * bw.strength;
          midPts.push({
            x: center.x + Math.cos(ang) * (radius + waveOffset),
            y: center.y + Math.sin(ang) * (radius + waveOffset),
          });
        }
        traceSmoothSpline(ctx, midPts, true);
        ctx.strokeStyle = `hsla(${bw.hue}, 96%, 72%, ${wAlpha * 0.36})`;
        ctx.lineWidth = Math.max(3.2, proximity * 14 * bw.strength);
        ctx.stroke();

        traceSmoothSpline(ctx, midPts, true);
        ctx.strokeStyle = `hsla(${(bw.hue + 24) % 360}, 85%, 90%, ${wAlpha * 0.88})`;
        ctx.lineWidth = Math.max(1.3, proximity * 2.6 * bw.strength);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `hsla(${bw.hue}, 90%, 84%, ${wAlpha * 0.32})`;
        ctx.lineWidth = Math.max(1.8, proximity * 7 * bw.strength);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(245, 252, 255, ${wAlpha * 0.92})`;
        ctx.lineWidth = Math.max(0.9, proximity * 1.65 * bw.strength);
        ctx.stroke();
      }
    }

    // 7. Peripheral Viewer-Impact Shockwave Wash right as each consecutive wave wraps past the camera
    if (this.tunnelWaveImpact > 0.025) {
      const imp = this.tunnelWaveImpact;
      const outerR = Math.hypot(w, h) * 0.56;
      const innerR = outerR * (0.58 - imp * 0.08);
      const impGrad = ctx.createRadialGradient(cx, cy, Math.max(1, innerR), cx, cy, outerR);
      impGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      impGrad.addColorStop(0.62, `hsla(${this.tunnelImpactHue}, 100%, 66%, ${imp * 0.14})`);
      impGrad.addColorStop(0.9, `hsla(${(this.tunnelImpactHue + 24) % 360}, 100%, 80%, ${imp * 0.28})`);
      impGrad.addColorStop(1, `rgba(255, 252, 255, ${imp * 0.34})`);
      ctx.fillStyle = impGrad;
      ctx.fillRect(0, 0, w, h);
    }

    ctx.restore();
  }

  /**
   * Lava Lamp (Full-Viewport Smooth Metaball Molten Wax Blobs & Slow Rising Bubbles)
   * Lush, silky, evenly shaded molten wax fills the entire viewing window—slowly warming, rising,
   * merging, stretching, and sinking alongside lazily drifting translucent bubbles.
   */
  private renderGeissPlasma(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const dt = reducedMotion ? 0.35 : 1.0;
    const t = this.flowTime * 0.36;

    const bass = Math.min(1.3, this.smoothBass * sens);
    const mid = Math.min(1.3, this.smoothMid * sens);
    const treble = Math.min(1.3, this.smoothTreble * sens);
    const pulse = Math.max(0, this.breathPulse);
    const kick = this.beatPunch;
    const snare = this.snarePunch;

    // Vibrant smooth molten lava palette (warm coral/magenta/amber in cycle mode or faithful user theme)
    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (this.hueClock * 0.45 + 344) % 360
        : this.getHue(0);
    const warmHue = (baseHue + 34) % 360;
    const coolHue = (baseHue - 18 + 360) % 360;

    // 1. Clean dark full-viewport liquid backdrop with a soft understated warm bottom glow
    ctx.fillStyle = '#030306';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    const baseGlow = ctx.createLinearGradient(0, h, 0, h * 0.25);
    baseGlow.addColorStop(0, `hsla(${warmHue}, 92%, 48%, ${0.12 + bass * 0.06})`);
    baseGlow.addColorStop(0.45, `hsla(${baseHue}, 82%, 34%, ${0.04 + bass * 0.02})`);
    baseGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = baseGlow;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    const aspect = w / Math.max(1, h);

    // 2. Slow, hypnotic, dreamy thermal buoyancy physics spanning the entire viewing window
    const audioThermalBoost = 1 + bass * 0.38 + kick * 0.22;
    for (let i = 0; i < this.lavaBlobs.length; i++) {
      const b = this.lavaBlobs[i];

      // Slowly warm near the bottom, slowly cool near the top
      if (b.y > 0.38) {
        const heatFactor = (b.y - 0.38) / 0.62;
        b.temp = Math.min(1, b.temp + (0.0012 + heatFactor * 0.0022) * audioThermalBoost * dt);
      } else if (b.y < -0.38) {
        const coolFactor = (-0.38 - b.y) / 0.62;
        b.temp = Math.max(0, b.temp - (0.0011 + coolFactor * 0.002) * (1 + mid * 0.2) * dt);
      } else {
        b.temp += (b.y * 0.00022 + Math.sin(t * 0.65 + b.phase) * 0.00028) * dt;
        b.temp = Math.max(0.04, Math.min(0.96, b.temp));
      }

      // Gentle buoyant lift (warm rises, cool sinks) + subtle smooth bass drift
      const buoyancy = -(b.temp - 0.5) * (0.00016 + bass * 0.0001);
      const gentleBassLift = kick > 0.2 && b.y > -0.35 ? -kick * 0.00009 : 0;
      b.vy += (buoyancy + gentleBassLift) * dt;

      // Lazy horizontal drift across the entire width so blobs gradually wander, meet, and merge
      const driftX =
        Math.sin(t * b.wobbleSpeed + b.phase + b.y * 1.4) * (0.000095 + mid * 0.00006) -
        b.x * 0.000045;
      b.vx += driftX * dt;

      // Thick, dreamy viscous wax damping
      b.vx *= Math.pow(0.986, dt);
      b.vy *= Math.pow(0.988, dt);

      // Slow, relaxing maximum velocities
      const maxVy = 0.0034 + bass * 0.0018 + kick * 0.0009;
      const maxVx = 0.0022 + mid * 0.001;
      b.vy = Math.max(-maxVy, Math.min(maxVy, b.vy));
      b.vx = Math.max(-maxVx, Math.min(maxVx, b.vx));

      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // Full-viewport soft walls
      const wallX = 0.94;
      if (b.x < -wallX) {
        b.x = -wallX;
        b.vx = Math.abs(b.vx) * 0.5 + 0.00025;
      } else if (b.x > wallX) {
        b.x = wallX;
        b.vx = -Math.abs(b.vx) * 0.5 - 0.00025;
      }

      const topLimit = -0.88;
      const botLimit = 0.92;
      if (b.y < topLimit) {
        b.y = topLimit;
        b.vy = Math.abs(b.vy) * 0.3;
        b.temp = Math.max(0.06, b.temp - 0.012 * dt);
      } else if (b.y > botLimit) {
        b.y = botLimit;
        b.vy = -Math.abs(b.vy) * 0.28;
        b.temp = Math.min(0.94, b.temp + 0.014 * dt);
      }
    }

    // 3. Build metaball array spanning the full viewport (13 floating blobs + 5 bottom wax bed pillows)
    const metaX: number[] = [];
    const metaY: number[] = [];
    const metaR2: number[] = [];
    const metaSquishY: number[] = [];

    const pulseScale = 1 + pulse * 0.055 + bass * 0.045;
    for (let i = 0; i < this.lavaBlobs.length; i++) {
      const b = this.lavaBlobs[i];
      const bandVal = samplePeriodicBand(frame.freqData, i / this.lavaBlobs.length, sens, 90, 0.1);
      const breath =
        1 +
        Math.sin(t * b.wobbleSpeed * 1.4 + b.phase) * 0.055 +
        bandVal * 0.075 +
        (b.temp - 0.5) * 0.09;
      const effR = b.r * breath * pulseScale;
      // Gentle smooth vertical elongation as blobs slowly glide up or down
      const stretchY = 1 + Math.min(0.18, Math.abs(b.vy) * 32);
      metaX.push(b.x);
      metaY.push(b.y);
      metaR2.push(effR * effR);
      metaSquishY.push(1 / stretchY);
    }

    // Smooth undulating heated wax bed spanning the entire bottom of the viewing window
    for (let k = -2; k <= 2; k++) {
      const bx = k * 0.42 + Math.sin(t * 0.55 + k * 1.7) * 0.08;
      const by = 0.99 + Math.cos(t * 0.65 + k * 2.1) * 0.03 - bass * 0.02;
      const br = (k === 0 ? 0.3 : 0.25) * (1 + bass * 0.06);
      metaX.push(bx);
      metaY.push(by);
      metaR2.push(br * br);
      metaSquishY.push(1.55); // soft flat molten wax floor
    }

    // Gentle cool wax pools resting along the very top edge
    for (let k = -1; k <= 1; k += 2) {
      metaX.push(k * 0.46 + Math.sin(t * 0.42 + k) * 0.1);
      metaY.push(-1.02 + Math.cos(t * 0.5 + k) * 0.02);
      metaR2.push(0.18 * 0.18 * (1 + mid * 0.05));
      metaSquishY.push(1.6);
    }

    const metaCount = metaX.length;

    // 4. Render silky, evenly shaded molten wax across the full viewport (no bullseye dots or pointy specular nubs)
    const pCtx = this.plasmaCtx;
    const img = this.plasmaImageData;
    if (pCtx && img) {
      const pw = img.width;
      const ph = img.height;
      const data = img.data;

      // Smooth continuous molten wax palette: warm luminous glow below -> rich velvety lava mid -> deep smooth top
      const [warmR, warmG, warmB] = hslToRgb(warmHue, 0.96, 0.62);
      const [midR, midG, midB] = hslToRgb(baseHue, 0.92, 0.5);
      const [coolR, coolG, coolB] = hslToRgb(coolHue, 0.88, 0.44);

      const threshold = 1.0;
      const edgeLow = 0.88;
      const edgeSpan = 0.24; // wide silky smoothstep edge for butter-smooth organic wax contours
      const haloLow = 0.62;
      const glowPulse = 1 + bass * 0.12 + pulse * 0.06;

      let idx = 0;
      for (let py = 0; py < ph; py++) {
        const ny = (py / (ph - 1)) * 2 - 1; // -1 (top) .. +1 (bottom)
        // Smooth vertical lamp illumination gradient (warmer near bottom heater, deeper toward top)
        const vNorm = (ny + 1) * 0.5; // 0 (top) .. 1 (bottom)
        const vSmooth = vNorm * vNorm * (3 - 2 * vNorm);

        // Pre-blend row wax color once per scanline for creamy uniform velvet wax shading
        let rowR: number;
        let rowG: number;
        let rowB: number;
        if (vSmooth < 0.5) {
          const k = vSmooth * 2;
          rowR = coolR + (midR - coolR) * k;
          rowG = coolG + (midG - coolG) * k;
          rowB = coolB + (midB - coolB) * k;
        } else {
          const k = (vSmooth - 0.5) * 2;
          rowR = midR + (warmR - midR) * k;
          rowG = midG + (warmG - midG) * k;
          rowB = midB + (warmB - midB) * k;
        }

        for (let px = 0; px < pw; px++) {
          const nx = (px / (pw - 1)) * 2 - 1;

          let field = 0;
          let gy = 0;

          for (let m = 0; m < metaCount; m++) {
            const dx = (nx - metaX[m]) * aspect;
            const dy = (ny - metaY[m]) * metaSquishY[m];
            const d2 = dx * dx + dy * dy + 0.0012;
            const contrib = metaR2[m] / d2;
            field += contrib;
            gy -= dy * (contrib / d2);
          }

          if (field < haloLow) {
            data[idx++] = 0;
            data[idx++] = 0;
            data[idx++] = 0;
            data[idx++] = 0;
            continue;
          }

          if (field < edgeLow) {
            // Soft subtle warm glow right along the outside of the wax
            const haloT = (field - haloLow) / (edgeLow - haloLow);
            const haloAlpha = haloT * haloT * (0.2 + bass * 0.08);
            data[idx++] = Math.min(255, Math.round(rowR * 0.92));
            data[idx++] = Math.min(255, Math.round(rowG * 0.92));
            data[idx++] = Math.min(255, Math.round(rowB * 0.92));
            data[idx++] = Math.min(255, Math.round(haloAlpha * 255));
            continue;
          }

          // Silky anti-aliased liquid wax silhouette
          const edgeT = Math.max(0, Math.min(1, (field - edgeLow) / edgeSpan));
          const smoothEdge = edgeT * edgeT * (3 - 2 * edgeT);

          // Gentle broad volumetric curvature (smooth matte-glossy wax with zero center dot or bullseye ring)
          const belly = Math.min(1, Math.max(0, (field - threshold) * 0.22));
          // Soft bottom-lit warmth along undersides of curved blobs (using vertical gradient sign only)
          const underBounce = gy > 0 ? Math.min(0.18, (gy / (field * field + 0.8)) * 0.22) : 0;
          const shade = (0.86 + smoothEdge * 0.12 + belly * 0.08 + underBounce) * glowPulse;

          // Blend softly with a touch of warm under-glow on the underside of each blob
          const cr = rowR * shade + warmR * underBounce * 0.45;
          const cg = rowG * shade + warmG * underBounce * 0.45;
          const cb = rowB * shade + warmB * underBounce * 0.35;

          data[idx++] = Math.max(0, Math.min(255, Math.round(cr)));
          data[idx++] = Math.max(0, Math.min(255, Math.round(cg)));
          data[idx++] = Math.max(0, Math.min(255, Math.round(cb)));
          data[idx++] = Math.min(255, Math.round((0.2 + smoothEdge * 0.8) * 255));
        }
      }

      pCtx.putImageData(img, 0, 0);

      // Draw seamlessly across 100% of the entire viewing window
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.plasmaCanvas, 0, 0, w, h);
      ctx.restore();
    }

    // 5. Slow, dreamy translucent rising bubbles floating across the entire viewing window
    ctx.save();
    const bubbleSpeedMul = (1 + mid * 0.35 + treble * 0.25 + snare * 0.35) * dt;
    const minDim = Math.min(w, h);
    const rScale = Math.max(0.75, minDim / 540);

    for (let i = 0; i < this.lavaBubbles.length; i++) {
      const bub = this.lavaBubbles[i];
      bub.y -= bub.vy * bubbleSpeedMul;
      const swayX = Math.sin(t * bub.swayFreq * 1.4 + bub.swayPhase) * bub.swayAmp;

      if (bub.y < -1.04) {
        bub.y = 1.02 + Math.random() * 0.08;
        bub.x = (Math.random() - 0.5) * 1.92;
        bub.r = 2.0 + Math.random() * 7.0;
        bub.vy = 0.0008 + Math.random() * 0.0019;
        bub.alpha = 0.22 + Math.random() * 0.36;
      }

      const px = cx + (bub.x + swayX) * (w * 0.5);
      const py = cy + bub.y * (h * 0.5);
      const bubPulse = 1 + treble * 0.09 + snare * 0.08 + Math.sin(t * 1.6 + bub.swayPhase) * 0.04;
      const br = bub.r * rScale * bubPulse;

      const edgeFade = Math.min(1, (1.02 - Math.abs(bub.y)) / 0.14);
      const alpha = bub.alpha * Math.max(0, edgeFade);
      if (alpha <= 0.02) continue;

      const bHue = (warmHue + bub.hueShift + 360) % 360;

      const bGrad = ctx.createRadialGradient(
        px - br * 0.26,
        py - br * 0.26,
        br * 0.08,
        px,
        py,
        br,
      );
      bGrad.addColorStop(0, `hsla(${bHue}, 85%, 92%, ${alpha * 0.36})`);
      bGrad.addColorStop(0.58, `hsla(${bHue}, 90%, 66%, ${alpha * 0.14})`);
      bGrad.addColorStop(0.88, `hsla(${baseHue}, 94%, 64%, ${alpha * 0.44})`);
      bGrad.addColorStop(1, `hsla(${warmHue}, 100%, 82%, ${alpha * 0.72})`);

      ctx.beginPath();
      ctx.arc(px, py, br, 0, Math.PI * 2);
      ctx.fillStyle = bGrad;
      ctx.fill();

      ctx.strokeStyle = `hsla(${bHue}, 100%, 84%, ${alpha * 0.55})`;
      ctx.lineWidth = Math.max(0.8, br * 0.11);
      ctx.stroke();

      if (br >= 2.8) {
        ctx.beginPath();
        ctx.ellipse(
          px - br * 0.33,
          py - br * 0.33,
          br * 0.22,
          br * 0.13,
          -Math.PI * 0.25,
          0,
          Math.PI * 2,
        );
        ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(0.82, alpha * 0.98)})`;
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /**
   * Winamp AVS: Superscope Mandala (Dynamic Evolving Sacred Lotus & Beat-Spin Reversals)
   */
  private renderAvsFractal(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);

    const wTilt = this.morphWeights[1];
    const implode = this.morphWeights[2] > 0.5;
    const zoom = implode
      ? 0.984 - this.smoothBass * 0.016
      : 1.018 + this.smoothBass * 0.032 + this.zoomKick * 0.022;
    const rot = this.spinDir * (-0.01 + Math.sin(this.flowTime * 0.48) * 0.018);
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.78, reducedMotion, cx, cy, 0.46, true);

    const maxR = minDim * (0.38 + Math.max(0, this.breathPulse) * 0.11 - this.morphWeights[2] * 0.06);
    const folds = Math.max(5, Math.min(7, Math.round(this.symmetrySmooth) + 1));

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let f = 0; f < folds; f++) {
      const cascadeLift = this.ringCascade[f % 4];
      ctx.save();
      ctx.rotate((f / folds) * Math.PI * 2 + this.orbitAngleA * 0.62);
      if (f % 2 === 1) ctx.scale(1, -1);

      const pts: Point2D[] = [];
      const segs = 24;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const band = sampleSmoothBand(frame.freqData, t * 0.72, sens, 110);
        const wave = sampleSmoothWave(frame.timeData, t * 0.55) * sens;
        const bend =
          Math.sin(t * Math.PI * (1.6 + wTilt * 0.8) - this.wavePhase * 0.95) *
            (18 + this.smoothMid * 46 + this.snarePunch * 20) +
          wave * minDim * 0.055;
        const px = t * maxR * (0.64 + this.smoothBass * 0.28 + cascadeLift * 0.16);
        const py = (bend + band * 38) * Math.sin(t * Math.PI);
        pts.push({ x: px, y: py });
      }

      const hue = this.getHue(f * 24 + this.sceneStage * 30);

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${hue}, 96%, 60%, ${0.2 + this.smoothBass * 0.12})`;
      ctx.lineWidth = 9 + this.smoothBass * 10 + Math.max(0, this.breathPulse) * 5;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 100%, 80%, 0.74)`;
      ctx.lineWidth = 1.6 + this.smoothBass * 1.4;
      ctx.stroke();
      ctx.restore();
    }

    // Elastic spring-pulsing circular core counter-rotating with the lotus petals
    const corePts: Point2D[] = [];
    const coreSegs = 56;
    const coreBaseR = minDim * (0.105 + Math.max(0, this.breathPulse) * 0.068 + this.smoothBass * 0.025);
    for (let i = 0; i < coreSegs; i++) {
      const frac = i / coreSegs;
      const ang = frac * Math.PI * 2 + this.orbitAngleB * 0.95;
      const shallow = Math.sin(frac * Math.PI * 2 * folds + this.wavePhase * 1.1) * coreBaseR * (0.095 + this.smoothMid * 0.05);
      const r = coreBaseR + shallow;
      corePts.push({ x: Math.cos(ang) * r, y: Math.sin(ang) * r });
    }
    traceSmoothSpline(ctx, corePts, true);
    ctx.strokeStyle = `hsla(${this.getHue(80)}, 100%, 86%, ${0.56 + Math.max(0, this.breathPulse) * 0.3})`;
    ctx.lineWidth = 1.9 + this.beatPunch * 0.8;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Battery: Harmonic Rings (Clean Classic WMP Battery — Centered Focal Pulse & Staggered Cascade Rings)
   * Four well-spaced concentric harmonic rings with staggered radial shockwave bounce and 3D orbital tilt.
   */
  private renderBattery(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const burstPower = Math.min(1.65, this.smoothBass * 0.8 + Math.max(0, this.breathPulse) * 0.85);

    const implode = this.morphWeights[2] > 0.55;
    const zoom = implode
      ? 0.985 - this.smoothBass * 0.015
      : 1.016 + this.smoothBass * 0.026 + this.zoomKick * 0.02;
    const rot = this.spinDir * (0.01 + this.smoothMid * 0.014) * Math.sin(this.flowTime * 0.48 + 0.5);
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.77, reducedMotion, cx, cy, 0.46);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = 'lighter';

    // Elastic spring-breathing central focal core driving the staggered shockwave across all 4 rings
    const coreR = minDim * (0.09 + Math.max(0, this.breathPulse) * 0.075 + this.smoothBass * 0.03);
    const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 1.95);
    coreGrad.addColorStop(0, `hsla(${this.getHue(20)}, 100%, 88%, ${0.38 + burstPower * 0.28})`);
    coreGrad.addColorStop(0.5, `hsla(${this.getHue(0)}, 95%, 56%, ${0.15 + burstPower * 0.14})`);
    coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 1.95, 0, Math.PI * 2);
    ctx.fill();

    const gyroBlend = 0.28 + this.morphWeights[1] * 0.72 + this.morphWeights[3] * 0.45;
    const layers = 4;
    for (let l = 0; l < layers; l++) {
      // Each ring catches the delayed beat shockwave from the focal core (ring 0 -> 1 -> 2 -> 3)
      const ringPulse = Math.max(0, this.ringCascade[l]);
      const baseR =
        minDim * (0.115 + l * 0.088) +
        ringPulse * minDim * (0.048 + l * 0.018);
      const hue = this.getHue(l * 44 + this.sceneStage * 24);
      const pts: Point2D[] = [];
      const steps = 64;
      const tiltX = 1 - gyroBlend * 0.34 * (0.5 + 0.5 * Math.sin(this.scenePhase * 0.85 + l * 1.05));
      const tiltY = 1 - gyroBlend * 0.28 * (0.5 + 0.5 * Math.cos(this.scenePhase * 0.76 + l * 0.85));
      const layerRot = (l % 2 === 0 ? this.orbitAngleA * 0.65 : this.orbitAngleB * 0.58) + l * 0.55;
      const cosL = Math.cos(layerRot);
      const sinL = Math.sin(layerRot);

      for (let i = 0; i < steps; i++) {
        const frac = i / steps;
        const theta = frac * Math.PI * 2;
        const band = samplePeriodicBand(frame.freqData, frac, sens, 120, l * 0.15);
        const harmonic = Math.max(3, Math.min(5, Math.round(this.symmetrySmooth))) + (l % 2);
        const shallowWave =
          Math.sin(theta * harmonic + this.wavePhase * (l % 2 === 0 ? 1.05 : -0.9)) *
            minDim * (0.014 + this.smoothMid * 0.02 + ringPulse * 0.012) +
          Math.cos(theta * (harmonic - 1) - this.wavePhase * 0.65) * minDim * 0.008;

        const r = baseR + shallowWave + band * minDim * 0.038;
        const lx = Math.cos(theta) * r * tiltX;
        const ly = Math.sin(theta) * r * tiltY;
        pts.push({
          x: lx * cosL - ly * sinL,
          y: lx * sinL + ly * cosL,
        });
      }

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 95%, 58%, ${0.18 + ringPulse * 0.18})`;
      ctx.lineWidth = 8.5 + ringPulse * 8;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 100%, 80%, ${0.56 + ringPulse * 0.34})`;
      ctx.lineWidth = 1.75 + ringPulse * 1.3;
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Bars and Waves: Classic WMP Spectrum Bars + Floating Peak Caps + Smooth Sky Wave
   */
  private renderBarsAndWaves(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    palette: [string, string, string, string],
    sens: number,
  ): void {
    const baseHue = this.getHue(0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Whisper-subtle ambient horizon glow strictly behind the bars
    const glowGrad = ctx.createRadialGradient(w * 0.5, h * 0.74, 10, w * 0.5, h * 0.74, w * 0.46);
    glowGrad.addColorStop(0, `hsla(${baseHue}, 90%, 48%, ${0.05 + this.smoothBass * 0.07 + this.beatPunch * 0.04})`);
    glowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glowGrad;
    ctx.fillRect(0, 0, w, h);

    // Stretched-out, dynamically surging WMP sky wave accelerating smoothly on beats
    const wavePts: Point2D[] = [];
    const waveSteps = 64;
    const waveCenterY = h * (0.22 - Math.max(0, this.breathPulse) * 0.025);
    const skyAmp = h * (0.044 + this.smoothMid * 0.068 + Math.max(0, this.breathPulse) * 0.045) * sens;
    for (let i = 0; i <= waveSteps; i++) {
      const frac = i / waveSteps;
      const sample = sampleSmoothWave(frame.timeData, frac * 0.65) * sens;
      const phase = frac * Math.PI * 2 * 1.35 - this.wavePhase * 0.95;
      const smoothCarry = Math.sin(phase) * 0.72 + Math.sin(phase * 0.5 + 0.5) * 0.28;
      wavePts.push({
        x: frac * w,
        y: waveCenterY + smoothCarry * skyAmp + sample * h * 0.075,
      });
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    traceSmoothSpline(ctx, wavePts, false);
    ctx.strokeStyle = `${palette[1]}44`;
    ctx.lineWidth = 8 + Math.max(0, this.breathPulse) * 5;
    ctx.stroke();
    traceSmoothSpline(ctx, wavePts, false);
    ctx.strokeStyle = palette[3];
    ctx.lineWidth = 2.0;
    ctx.stroke();
    ctx.restore();

    const bars = 44;
    const padX = Math.max(24, w * 0.06);
    const horizonY = h * 0.74;
    const maxBarH = h * 0.58;
    const usableW = w - padX * 2;
    const gap = Math.max(3, Math.floor(usableW * 0.008));
    const barW = Math.max(5, (usableW - gap * (bars - 1)) / bars);

    const crestPts: Point2D[] = [];

    for (let i = 0; i < bars; i++) {
      const startBin = Math.floor(Math.pow(i / bars, 1.72) * 340) + 1;
      const endBin = Math.max(startBin + 1, Math.floor(Math.pow((i + 1) / bars, 1.72) * 340) + 2);
      let sum = 0;
      for (let b = startBin; b < endBin && b < frame.freqData.length; b++) {
        sum += frame.freqData[b];
      }
      const raw = Math.min(1, (sum / Math.max(1, endBin - startBin) / 255) * sens * 1.24);
      this.smoothBars[i] =
        raw > this.smoothBars[i]
          ? this.smoothBars[i] * 0.42 + raw * 0.58
          : this.smoothBars[i] * 0.82 + raw * 0.18;
      const val = this.smoothBars[i];

      const x = padX + i * (barW + gap);
      // Authentic Classic Windows Media Player peak-hold hang time before gravity drop
      if (val >= this.peaks[i]) {
        this.peaks[i] = val;
        this.peakVel[i] = 0;
        this.peakHold[i] = 11;
      } else if (this.peakHold[i] > 0) {
        this.peakHold[i] -= Math.max(0.5, 60 / this.effectiveFPS);
      } else {
        this.peakVel[i] += 0.0012 * (60 / this.effectiveFPS);
        this.peaks[i] = Math.max(0, this.peaks[i] - this.peakVel[i]);
      }

      const barH = Math.max(3, val * maxBarH);
      const peakY = horizonY - this.peaks[i] * maxBarH - 6;
      crestPts.push({ x: x + barW * 0.5, y: peakY });

      const barHue =
        this.colorSpec.mode === 'cycle'
          ? (this.hueClock + (i / bars) * 95) % 360
          : this.getHue((i / bars) * 35);
      const grad = ctx.createLinearGradient(0, horizonY, 0, horizonY - maxBarH);
      grad.addColorStop(0, `hsla(${barHue}, 92%, 44%, 0.92)`);
      grad.addColorStop(0.55, `hsla(${(barHue + 28) % 360}, 96%, 58%, 0.96)`);
      grad.addColorStop(1, `hsla(${(barHue + 52) % 360}, 100%, 78%, 1)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x, horizonY - barH, barW, barH, [Math.min(4, barW * 0.4), Math.min(4, barW * 0.4), 0, 0]);
      ctx.fill();

      // Classic glowing WMP / Winamp floating peak cap
      ctx.fillStyle = 'rgba(240, 249, 255, 0.92)';
      ctx.fillRect(x, peakY, barW, 2.5);

      // Glossy mirror water reflection
      const reflH = Math.min(h - horizonY - 10, barH * 0.48);
      const reflGrad = ctx.createLinearGradient(0, horizonY + 3, 0, horizonY + 3 + reflH);
      reflGrad.addColorStop(0, `hsla(${barHue}, 92%, 55%, 0.38)`);
      reflGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = reflGrad;
      ctx.fillRect(x, horizonY + 3, barW, reflH);
    }

    // Horizon sheen line + flowing peak crest ribbon
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `hsla(${baseHue}, 90%, 72%, 0.25)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, horizonY + 1);
    ctx.lineTo(w - padX, horizonY + 1);
    ctx.stroke();

    traceSmoothSpline(ctx, crestPts, false);
    ctx.strokeStyle = `${palette[2]}44`;
    ctx.lineWidth = 7;
    ctx.stroke();

    traceSmoothSpline(ctx, crestPts, false);
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.78)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Bars and Waves: Scope (Clean Stretched-Out Phosphor Oscilloscope — Horizon Wave / Polar Ring)
   */
  private renderScope(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    palette: [string, string, string, string],
    sens: number,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);

    // Subtle phosphor persistence dissolving cleanly beyond the wave ribbons
    const zoom = 1.008 + this.smoothBass * 0.015 + this.zoomKick * 0.01;
    this.applyLiquidFeedback(ctx, w, h, zoom, 0, 0, 0, 0.74, false, cx, cy, 0.44);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // Smoothly morph between surging horizon waves, counter-phased swells, and 3D-tilting polar rings
    const wPolar = this.morphWeights[2] + this.morphWeights[3] * 0.35;
    const wHoriz = 1 - wPolar;
    const wTilt = this.morphWeights[1] + this.morphWeights[3] * 0.6;

    const ribbons = 2;
    const steps = 64;

    for (let r = 0; r < ribbons; r++) {
      const pts: Point2D[] = [];
      const ringPulse = Math.max(0, this.ringCascade[r]);
      const swellAmp = h * (0.12 - r * 0.022 + this.smoothBass * 0.08 + ringPulse * 0.065) * sens;
      const cycles = r === 0 ? 1.35 : 1.65;
      const speedMult = r === 0 ? 1.0 : -0.78;
      const tiltAspect = 1 - wTilt * 0.28 * (0.5 + 0.5 * Math.sin(this.scenePhase * 0.9 + r * 1.4));
      const pRoll = r === 0 ? this.orbitAngleA * 0.55 : this.orbitAngleB * 0.5;
      const cosR = Math.cos(pRoll);
      const sinR = Math.sin(pRoll);

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const waveSamplePos =
          wPolar > 0.5
            ? (0.5 - 0.5 * Math.cos(frac * Math.PI * 2)) * 0.62 + r * 0.16
            : (frac * 0.62 + r * 0.16) % 0.96;
        const sample = sampleSmoothWave(frame.timeData, waveSamplePos);

        // 1. Broad, stretched-out, dynamically surging horizontal wave
        const hx = frac * w;
        const phase = frac * Math.PI * 2 * cycles - this.wavePhase * speedMult + r * 2.0;
        const carry = Math.sin(phase) * 0.74 + Math.sin(phase * 0.5 + 0.5) * 0.26;
        const hy = cy + carry * swellAmp + sample * h * (0.145 - r * 0.025) * sens;

        // 2. Centered circular polar scope with elastic spring pulse & 3D tilt
        const pAng = frac * Math.PI * 2;
        const pBaseR = minDim * (0.2 + r * 0.09 + ringPulse * 0.075 + this.smoothBass * 0.03);
        const pShallow = Math.sin(pAng * (3 + r) + this.wavePhase * (r === 0 ? 1.0 : -0.85)) * minDim * (0.018 + this.smoothMid * 0.014);
        const pRad = pBaseR + pShallow + sample * minDim * 0.055 * sens;
        const lx = Math.cos(pAng) * pRad;
        const ly = Math.sin(pAng) * pRad * tiltAspect;
        const px = cx + lx * cosR - ly * sinR;
        const py = cy + lx * sinR + ly * cosR;

        pts.push({
          x: hx * wHoriz + px * wPolar,
          y: hy * wHoriz + py * wPolar,
        });
      }

      const hue = this.getHue(r * 52);
      const strokeMain = this.colorSpec.mode === 'cycle' ? `hsl(${hue}, 98%, 68%)` : palette[r % palette.length];
      const strokeGlow = this.colorSpec.mode === 'cycle' ? `hsla(${hue}, 96%, 56%, 0.28)` : `${palette[r % palette.length]}44`;

      traceSmoothSpline(ctx, pts, wPolar > 0.65);
      ctx.strokeStyle = strokeGlow;
      ctx.lineWidth = r === 0 ? 13 + Math.max(0, this.breathPulse) * 7 : 8 + ringPulse * 4;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, wPolar > 0.65);
      ctx.strokeStyle = strokeMain;
      ctx.lineWidth = r === 0 ? 2.4 + this.beatPunch * 1.0 : 1.5;
      ctx.globalAlpha = r === 0 ? 0.95 : 0.66;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  /**
   * Water (Clean Windows Media Player Ambience Water)
   * Centered luminous circular focal with elastic spring breathing, dynamically shifting shallow surface waves,
   * responsive staggered ripples, and one surging stretched-out horizon wave — zero flying orbs or clutter.
   */
  private renderAmbience(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const spring = Math.max(-0.14, this.breathPulse);
    const dyn = Math.min(1.55, 0.34 + this.smoothBass * 0.72 + Math.max(0, spring) * 0.62);

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (216 + Math.sin(this.flowTime * 0.32) * 28 + 360) % 360
        : this.colorSpec.baseHue;

    const zoom = 1.016 + this.smoothBass * 0.024 + this.zoomKick * 0.018;
    const waterRot = this.spinDir * (0.003 + this.smoothMid * 0.005) * Math.sin(this.scenePhase * 0.7);
    this.applyLiquidFeedback(ctx, w, h, zoom, waterRot, 0, 0, 0.74, reducedMotion, cx, cy, 0.5);

    // Elastic spring-breathing focal circle that expands vividly on kicks and rebounds smoothly
    const orbR = minDim * (0.145 + spring * 0.068 + this.smoothBass * 0.032);

    // Responsive concentric ripples launched on beats & musical surges (max 4, evenly spaced)
    const minRippleSpacing = minDim * 0.125;
    const newestRipple = this.ripples[this.ripples.length - 1];
    const hasRoomForRipple = !newestRipple || newestRipple.r - orbR > minRippleSpacing;
    if (!reducedMotion && hasRoomForRipple && (this.beatPunch > 0.42 || this.ripples.length < 2) && this.ripples.length < 4) {
      this.ripples.push({
        r: orbR * 1.04,
        alpha: 0.68,
        hue: baseHue,
        cxOff: 0,
        cyOff: 0,
        wobbleSeed: this.wavePhase,
      });
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // 1. Dynamic expanding concentric ripples accelerating with bass & breathing with shallow surface waves
    const rippleSegs = 64;
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += (2.2 + this.smoothBass * 4.4 + Math.max(0, spring) * 2.8) * this.stepScale;
      rp.alpha *= Math.pow(0.958, this.stepScale);
      if (rp.alpha < 0.02 || rp.r > maxDim * 0.54) {
        this.ripples.splice(i, 1);
        continue;
      }

      const distFade = Math.max(0, 1 - Math.max(0, rp.r - orbR) / (minDim * 0.46));
      const rpPts: Point2D[] = [];
      const shallowDepth = Math.min(minDim * 0.015, rp.r * 0.038) * (0.65 + this.smoothMid * 0.65 + this.snarePunch * 0.35);
      for (let s = 0; s < rippleSegs; s++) {
        const ang = (s / rippleSegs) * Math.PI * 2;
        const shallow =
          Math.sin(ang * 4 + this.wavePhase * 0.95 + rp.wobbleSeed) * shallowDepth +
          Math.cos(ang * 6 - this.orbitAngleB * 0.85) * shallowDepth * 0.38;
        const rr = rp.r + shallow;
        rpPts.push({ x: cx + Math.cos(ang) * rr, y: cy + Math.sin(ang) * rr });
      }

      traceSmoothSpline(ctx, rpPts, true);
      ctx.strokeStyle = `hsla(${rp.hue}, 96%, 56%, ${rp.alpha * distFade * 0.18})`;
      ctx.lineWidth = Math.max(4.5, minDim * 0.015);
      ctx.stroke();

      traceSmoothSpline(ctx, rpPts, true);
      ctx.strokeStyle = `hsla(${(rp.hue - 8 + 360) % 360}, 98%, 76%, ${rp.alpha * distFade * 0.52})`;
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }

    // 2. Centered luminous water circle with lively rotating shallow surface waves & harmonic morphing
    const sunGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, orbR * 1.22);
    sunGrad.addColorStop(0, `hsla(${(baseHue - 12 + 360) % 360}, 70%, 94%, ${0.64 + dyn * 0.28})`);
    sunGrad.addColorStop(0.46, `hsla(${(baseHue - 4 + 360) % 360}, 95%, 60%, ${0.44 + dyn * 0.22})`);
    sunGrad.addColorStop(0.8, `hsla(${baseHue}, 95%, 42%, ${0.14 + dyn * 0.08})`);
    sunGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, orbR * 1.22, 0, Math.PI * 2);
    ctx.fill();

    const orbPts: Point2D[] = [];
    const orbSegs = 72;
    const circleWaveAmp = orbR * (0.038 + this.smoothMid * 0.032 + Math.max(0, spring) * 0.024);
    const stageHarmonicBlend = this.morphWeights[1] + this.morphWeights[3];
    for (let i = 0; i < orbSegs; i++) {
      const frac = i / orbSegs;
      const ang = frac * Math.PI * 2;
      const band = samplePeriodicBand(frame.freqData, frac + (this.orbitAngleA * 0.05) % 1, sens, 100);
      const primaryWave = Math.sin(ang * 5 + this.wavePhase * 1.15);
      const altWave = Math.sin(ang * 6 - this.orbitAngleB * 1.35);
      const shallowRim =
        (primaryWave * (1 - stageHarmonicBlend * 0.45) + altWave * (stageHarmonicBlend * 0.45)) * circleWaveAmp +
        Math.cos(ang * 3 - this.wavePhase * 0.72) * circleWaveAmp * 0.5 +
        band * orbR * 0.028;
      const rr = orbR + shallowRim;
      orbPts.push({ x: cx + Math.cos(ang) * rr, y: cy + Math.sin(ang) * rr });
    }

    traceSmoothSpline(ctx, orbPts, true);
    ctx.strokeStyle = `hsla(${baseHue}, 96%, 58%, ${0.28 + dyn * 0.2})`;
    ctx.lineWidth = Math.max(7, minDim * 0.021) + Math.max(0, spring) * 3;
    ctx.stroke();

    traceSmoothSpline(ctx, orbPts, true);
    ctx.strokeStyle = `hsla(${(baseHue - 10 + 360) % 360}, 100%, 86%, ${0.64 + dyn * 0.3})`;
    ctx.lineWidth = 2.1 + Math.max(0, spring) * 0.8;
    ctx.stroke();

    // 3. Single stretched-out, dynamically surging horizon wave gliding smoothly through the center circle
    const steps = 64;
    const beamPts: Point2D[] = [];
    const amp = h * (0.032 + this.smoothMid * 0.062 + Math.max(0, spring) * 0.048) * sens;
    const gentleTilt = Math.sin(this.scenePhase * 0.68) * h * 0.045 * (this.morphWeights[1] + this.morphWeights[3]);
    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const sample = sampleSmoothWave(frame.timeData, frac * 0.65);
      const phase = frac * Math.PI * 2 * 1.3 - this.wavePhase * 0.92;
      const swell = (Math.sin(phase) * 0.72 + Math.sin(phase * 0.5 + 0.5) * 0.28) * h * (0.028 + Math.max(0, spring) * 0.026);
      beamPts.push({
        x: frac * w,
        y: cy + (frac - 0.5) * gentleTilt + swell + sample * amp,
      });
    }

    const waveGrad = ctx.createLinearGradient(0, cy, w, cy);
    waveGrad.addColorStop(0, `hsla(${baseHue}, 96%, 56%, 0.02)`);
    waveGrad.addColorStop(0.5, `hsla(${baseHue}, 96%, 56%, ${0.15 + dyn * 0.12})`);
    waveGrad.addColorStop(1, `hsla(${baseHue}, 96%, 56%, 0.02)`);
    traceSmoothSpline(ctx, beamPts, false);
    ctx.strokeStyle = waveGrad;
    ctx.lineWidth = Math.max(8, minDim * 0.028);
    ctx.stroke();

    const waveCoreGrad = ctx.createLinearGradient(0, cy, w, cy);
    waveCoreGrad.addColorStop(0, 'rgba(225, 245, 255, 0.05)');
    waveCoreGrad.addColorStop(0.5, `rgba(225, 245, 255, ${0.48 + dyn * 0.28})`);
    waveCoreGrad.addColorStop(1, 'rgba(225, 245, 255, 0.05)');
    traceSmoothSpline(ctx, beamPts, false);
    ctx.strokeStyle = waveCoreGrad;
    ctx.lineWidth = 1.65;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Starburst (Windows Media Player 11 Radial Supernova Starburst)
   * Pure central radial burst focal with elastic recoil & surrounding 3D gyroscopic rings that cascade,
   * tilt, ripple, and illuminate in direct response to the focal burst.
   */
  private renderStarburst(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const spring = Math.max(0, this.breathPulse);
    const burstPower = Math.min(1.75, this.smoothBass * 0.8 + spring * 0.95 + this.snarePunch * 0.3);
    const dyn = Math.min(1.55, 0.34 + this.smoothBass * 0.78 + spring * 0.65);

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (344 + Math.sin(this.flowTime * 0.35) * 36 + this.sceneStage * 18 + 360) % 360
        : this.colorSpec.baseHue;

    const zoom = 1.042 + this.smoothBass * 0.048 + this.zoomKick * 0.048;
    const microRot = this.spinDir * (0.008 + this.beatPunch * 0.016) * Math.sin(this.flowTime * 0.72);
    this.applyLiquidFeedback(ctx, w, h, zoom, microRot, 0, 0, 0.75, reducedMotion, cx, cy, 0.5);

    const moodGrad = ctx.createRadialGradient(cx, cy, minDim * 0.02, cx, cy, maxDim * 0.44);
    moodGrad.addColorStop(0, `hsla(${baseHue}, 94%, 46%, ${0.06 + dyn * 0.07})`);
    moodGrad.addColorStop(0.5, `hsla(${baseHue}, 88%, 24%, ${0.02 + dyn * 0.03})`);
    moodGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = moodGrad;
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1. Focal Supernova Radial Burst Rays surging outward with elastic beat punch & dynamic spin
    const rayCount = 32;
    const rayEnergies = new Float32Array(rayCount);
    const raySpinOffset = (this.orbitAngleA * 0.06) % 1;
    for (let r = 0; r < rayCount; r++) {
      const frac = r / rayCount;
      const ang =
        frac * Math.PI * 2 +
        this.orbitAngleA * 0.42 +
        Math.sin(this.wavePhase * 0.55 + r * 0.5) * 0.08;
      const energy = samplePeriodicBand(frame.freqData, frac + raySpinOffset, sens, 130);
      rayEnergies[r] = energy;
      const innerR = minDim * (0.022 + energy * 0.024);
      const outerR = minDim * (0.16 + energy * 0.48 + this.smoothBass * 0.2 + spring * 0.24);

      const rayGrad = ctx.createLinearGradient(
        cx + Math.cos(ang) * innerR,
        cy + Math.sin(ang) * innerR,
        cx + Math.cos(ang) * outerR,
        cy + Math.sin(ang) * outerR,
      );
      rayGrad.addColorStop(0, `hsla(${(baseHue + 20) % 360}, 98%, 86%, ${0.26 + energy * 0.38})`);
      rayGrad.addColorStop(0.45, `hsla(${baseHue}, 92%, 54%, ${0.15 + energy * 0.28})`);
      rayGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.strokeStyle = rayGrad;
      ctx.lineWidth = 2.4 + energy * 11 + spring * 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * innerR, cy + Math.sin(ang) * innerR);
      ctx.lineTo(cx + Math.cos(ang) * outerR, cy + Math.sin(ang) * outerR);
      ctx.stroke();
    }

    // 2. Incandescent elastic-breathing supernova center burst core
    const coreR = minDim * (0.1 + this.smoothBass * 0.08 + spring * 0.11);
    const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    coreGrad.addColorStop(0, `rgba(255, 248, 252, ${0.58 + dyn * 0.38})`);
    coreGrad.addColorStop(0.42, `hsla(${baseHue}, 96%, 64%, ${0.34 + dyn * 0.28})`);
    coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    // 3. Burst-reactive gyroscopic rings catching staggered shockwaves (ring 0 first, then ring 1)
    const orbitSegs = 68;
    const gyroMorph = 0.4 + this.morphWeights[1] * 0.6 + this.morphWeights[3] * 0.35;
    for (let ring = 0; ring < 2; ring++) {
      const orbitPts: Point2D[] = [];
      const ringShock = Math.max(0, this.ringCascade[ring * 2]);
      const tilt =
        (ring === 0 ? this.orbitAngleA * 0.52 : this.orbitAngleB * 0.46) +
        Math.sin(this.scenePhase * 0.72 + ring * 1.7) * (0.55 * gyroMorph);
      const cosT = Math.cos(tilt);
      const sinT = Math.sin(tilt);
      const smoothTilt = 0.5 + 0.5 * Math.cos(this.scenePhase * (0.85 + ring * 0.32) + ring * 1.4);

      const burstExpansion = minDim * (0.055 + ring * 0.03) * (ringShock * 0.95 + this.smoothBass * 0.45);
      const rxBase = minDim * (0.19 + smoothTilt * (0.14 * gyroMorph) + this.smoothMid * 0.055) + burstExpansion;
      const ryBase = minDim * (0.3 + this.smoothBass * 0.075) + burstExpansion * 1.15;

      for (let i = 0; i < orbitSegs; i++) {
        const frac = i / orbitSegs;
        const ang = frac * Math.PI * 2;
        const rayIdx = Math.floor(frac * rayCount) % rayCount;
        const nextRayIdx = (rayIdx + 1) % rayCount;
        const rayFrac = frac * rayCount - Math.floor(frac * rayCount);
        const dirBurst = rayEnergies[rayIdx] * (1 - rayFrac) + rayEnergies[nextRayIdx] * rayFrac;

        const shallowWave = Math.sin(ang * 4 + this.wavePhase * (ring === 0 ? 1.15 : -0.95) + ring) * minDim * 0.015;
        const radialPush = dirBurst * minDim * (0.07 + ringShock * 0.055) + shallowWave;
        const lx = Math.cos(ang) * (rxBase + radialPush);
        const ly = Math.sin(ang) * (ryBase + radialPush);
        orbitPts.push({
          x: cx + lx * cosT - ly * sinT,
          y: cy + lx * sinT + ly * cosT,
        });
      }

      const rHue = (baseHue + ring * 30) % 360;
      const ringGlow = Math.min(0.88, (ring === 0 ? 0.28 : 0.22) + ringShock * 0.32);
      traceSmoothSpline(ctx, orbitPts, true);
      ctx.strokeStyle = `hsla(${rHue}, 96%, 62%, ${ringGlow})`;
      ctx.lineWidth = (ring === 0 ? 6.5 : 4.8) + ringShock * 5.5;
      ctx.stroke();

      traceSmoothSpline(ctx, orbitPts, true);
      ctx.strokeStyle = `rgba(255, 240, 246, ${Math.min(0.96, (ring === 0 ? 0.64 : 0.46) + ringShock * 0.36)})`;
      ctx.lineWidth = (ring === 0 ? 1.85 : 1.4) + ringShock * 1.25;
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Firestorm (Classic WMP Firestorm Reimagined in Crisp HiDPI Optical Thermal Convection)
   * Real-time upward buoyancy advection with Planck blackbody thermal cooling (white-hot -> gold -> orange -> crimson -> black),
   * 44-band audio-reactive sculpted flame spires, blazing live waveform ignition ribbon, and physics-driven ember sparks.
   */
  private renderFirestorm(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const fpsScale = 60 / this.effectiveFPS;
    const dt = (reducedMotion ? 0.32 : 1.0) * fpsScale;

    const bass = Math.min(1.5, this.smoothBass * sens);
    const mid = Math.min(1.5, this.smoothMid * sens);
    const treble = Math.min(1.5, this.smoothTreble * sens);
    const kick = this.beatPunch;
    const snare = this.snarePunch;
    const spring = Math.max(0, this.breathPulse);
    const audioEnergy = Math.min(1.5, bass * 0.55 + mid * 0.35 + treble * 0.25 + kick * 0.5);

    // Relative Butterchurn surges make drops unmistakably explosive even on softer mastered tracks
    const bassSurge = Math.max(0, this.bcRel[0] - 1.05);
    const trebSurge = Math.max(0, this.bcRel[2] - 1.08);

    this.fireRise += dt * (0.065 + bass * 0.11 + kick * 0.14 + spring * 0.06);
    this.fireDraft += dt * (0.032 + mid * 0.055 + snare * 0.05);

    const customMode = this.colorSpec.mode !== 'cycle';
    const baseHue = customMode ? this.colorSpec.baseHue : 18;
    const outerHue = customMode ? (baseHue - 14 + 360) % 360 : 6;
    const midHue = customMode ? (baseHue + 10) % 360 : 28;
    const coreHue = customMode ? (baseHue + 28) % 360 : 48;

    // 1. HiDPI Upward Thermal Buoyancy Advection (1:1 backing pixel copy)
    const srcW = ctx.canvas.width;
    const srcH = ctx.canvas.height;
    if (this.feedbackCanvas.width !== srcW || this.feedbackCanvas.height !== srcH) {
      this.feedbackCanvas.width = srcW;
      this.feedbackCanvas.height = srcH;
    }
    const fb = this.feedbackCtx;
    if (fb && !reducedMotion) {
      fb.drawImage(ctx.canvas, 0, 0);
    }

    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    if (fb && !reducedMotion) {
      const originY = h * 0.96;
      const risePx = (2.6 + bass * 7.8 + kick * 10.5 + bassSurge * 4.5) * fpsScale;
      const swayPx =
        (Math.sin(this.fireDraft * 1.15) * (1.1 + mid * 2.6) +
          Math.cos(this.fireDraft * 2.1) * (0.5 + snare * 2.1)) *
        fpsScale;
      const decayAlpha = Math.pow(Math.min(0.91, 0.78 + audioEnergy * 0.085), fpsScale);

      ctx.save();
      ctx.globalAlpha = decayAlpha;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(cx + swayPx, originY - risePx);
      ctx.rotate(Math.sin(this.fireDraft * 0.85) * 0.0028 * (0.5 + mid));
      ctx.scale(0.9965, 1.012 + bass * 0.014 + kick * 0.012);
      ctx.drawImage(this.feedbackCanvas, -cx, -originY, w, h);
      ctx.restore();

      // Physical Planck Blackbody Thermal Cooling: white-hot cores cool into gold -> fiery orange -> crimson -> pure black
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      if (!customMode) {
        ctx.fillStyle = 'rgb(252, 188, 118)';
      } else {
        const [cr, cg, cb] = hslToRgb(baseHue, 0.92, 0.56);
        const coolR = Math.round(115 + cr * 0.54);
        const coolG = Math.round(115 + cg * 0.54);
        const coolB = Math.round(115 + cb * 0.54);
        ctx.fillStyle = `rgb(${coolR}, ${coolG}, ${coolB})`;
      }
      ctx.fillRect(0, 0, w, h);
      ctx.restore();

      // Clean top thermal dissipation so towering drops fade organically into pitch black
      const topFade = ctx.createLinearGradient(0, 0, 0, h * 0.34);
      topFade.addColorStop(0, 'rgba(0, 0, 0, 0.58)');
      topFade.addColorStop(0.55, 'rgba(0, 0, 0, 0.16)');
      topFade.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = topFade;
      ctx.fillRect(0, 0, w, h * 0.34);
    }
    ctx.restore();

    // 2. Beat-Triggered Localized Hearth Ignition Flare along the bottom floor
    const hearthStrength = Math.min(0.68, 0.1 + bass * 0.24 + kick * 0.28 + bassSurge * 0.14);
    const hearthGrad = ctx.createRadialGradient(
      cx,
      h * 1.02,
      w * 0.02,
      cx,
      h * 0.98,
      w * (0.34 + bass * 0.14 + kick * 0.1),
    );
    hearthGrad.addColorStop(0, `hsla(${coreHue}, 100%, 72%, ${hearthStrength})`);
    hearthGrad.addColorStop(0.35, `hsla(${midHue}, 100%, 50%, ${hearthStrength * 0.52})`);
    hearthGrad.addColorStop(0.75, `hsla(${outerHue}, 96%, 32%, ${hearthStrength * 0.18})`);
    hearthGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = hearthGrad;
    ctx.fillRect(0, h * 0.45, w, h * 0.55);

    // 3. 44-Band Symmetrical Audio-Reactive Sculpted Flame Spires
    const bandCount = this.fireBands.length;
    const halfSpan = w * 0.47;
    const baseY = h * 0.96;
    const colSpacing = (halfSpan * 2) / (bandCount - 1);
    const attackRate = 1 - Math.pow(0.42, fpsScale);
    const releaseRate = Math.pow(0.81, fpsScale);
    const peakDecay = Math.pow(0.88, fpsScale);

    for (let i = 0; i < bandCount; i++) {
      const u = i / (bandCount - 1); // 0..1 across width
      const symDist = Math.abs(u * 2 - 1); // 0 at center (bass), 1 at outer flanks (treble)
      const edgeTaper = Math.pow(Math.max(0.06, 1 - symDist * symDist * 0.86), 0.72);

      // Map center columns to booming bass/sub-bass, mid columns to vocals/leads, outer edges to crisp highs
      const freqPos = Math.pow(symDist, 1.25) * 0.82;
      const rawBand = sampleSmoothBand(frame.freqData, freqPos, sens, 140);
      const bandBoost =
        symDist < 0.35
          ? rawBand * (1.18 + bassSurge * 0.42) + kick * 0.38 * (1 - symDist * 2.4)
          : symDist < 0.7
            ? rawBand * (1.12 + mid * 0.25) + snare * 0.28
            : rawBand * (1.28 + trebSurge * 0.45) + snare * 0.24;

      const target = Math.min(1.45, bandBoost * edgeTaper);
      const prev = this.fireBands[i];
      const next = target > prev ? prev + (target - prev) * attackRate : prev * releaseRate + target * (1 - releaseRate);
      this.fireBands[i] = next;

      // Track sudden band ignition spikes to flare white-hot tips & launch sparks
      const delta = Math.max(0, target - prev);
      this.firePeaks[i] = Math.min(1.5, Math.max(this.firePeaks[i] * peakDecay, delta * 2.4));

      const x = cx + (u * 2 - 1) * halfSpan;
      // Wide dynamic range: quiet smoldering coals -> towering flames surging near top on heavy beats
      const flicker =
        Math.sin(this.fireRise * 3.4 + i * 1.37) * 0.14 +
        Math.cos(this.fireRise * 5.6 - i * 2.13) * 0.08;
      const spireHeight =
        h *
        Math.min(
          0.86,
          (0.032 + next * (0.44 + bass * 0.14 + kick * 0.12) + this.firePeaks[i] * 0.11) *
            (0.88 + flicker) *
            (0.42 + edgeTaper * 0.65),
        );

      if (spireHeight < 6) continue;

      const flameW = colSpacing * (1.35 + next * 0.62);
      const curl =
        (Math.sin(this.fireRise * 2.6 + i * 0.92) * 0.55 +
          Math.cos(this.fireDraft * 2.2 - i * 0.45) * 0.45) *
        flameW *
        (0.45 + mid * 0.65 + snare * 0.5);
      const tipX = x + curl;
      const tipY = baseY - spireHeight;

      // Outer crimson-to-orange sculpted flame tongue
      const outerGrad = ctx.createLinearGradient(x, baseY, tipX, tipY);
      outerGrad.addColorStop(0, `hsla(${midHue}, 100%, 56%, ${Math.min(0.85, 0.34 + next * 0.42)})`);
      outerGrad.addColorStop(0.45, `hsla(${outerHue + 6}, 100%, 46%, ${Math.min(0.68, 0.22 + next * 0.34)})`);
      outerGrad.addColorStop(0.82, `hsla(${outerHue}, 96%, 34%, ${Math.min(0.32, 0.08 + next * 0.18)})`);
      outerGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.fillStyle = outerGrad;
      ctx.beginPath();
      ctx.moveTo(x - flameW * 0.72, baseY + 8);
      ctx.bezierCurveTo(
        x - flameW * 0.68,
        baseY - spireHeight * 0.36,
        tipX - flameW * 0.22,
        baseY - spireHeight * 0.72,
        tipX,
        tipY,
      );
      ctx.bezierCurveTo(
        tipX + flameW * 0.22,
        baseY - spireHeight * 0.72,
        x + flameW * 0.68,
        baseY - spireHeight * 0.36,
        x + flameW * 0.72,
        baseY + 8,
      );
      ctx.closePath();
      ctx.fill();

      // Inner incandescent gold-to-white core tongue (flares brightly on every band strike)
      const innerH = spireHeight * (0.48 + Math.min(0.28, this.firePeaks[i] * 0.22 + kick * 0.12));
      const innerW = flameW * 0.44;
      const innerTipX = x + curl * 0.55;
      const innerTipY = baseY - innerH;
      const coreAlpha = Math.min(0.95, 0.28 + next * 0.48 + this.firePeaks[i] * 0.35);
      const innerGrad = ctx.createLinearGradient(x, baseY, innerTipX, innerTipY);
      innerGrad.addColorStop(0, `hsla(${coreHue}, 100%, 92%, ${coreAlpha})`);
      innerGrad.addColorStop(0.55, `hsla(${midHue + 8}, 100%, 66%, ${coreAlpha * 0.62})`);
      innerGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.fillStyle = innerGrad;
      ctx.beginPath();
      ctx.moveTo(x - innerW, baseY + 4);
      ctx.bezierCurveTo(
        x - innerW * 0.75,
        baseY - innerH * 0.42,
        innerTipX - innerW * 0.18,
        baseY - innerH * 0.76,
        innerTipX,
        innerTipY,
      );
      ctx.bezierCurveTo(
        innerTipX + innerW * 0.18,
        baseY - innerH * 0.76,
        x + innerW * 0.75,
        baseY - innerH * 0.42,
        x + innerW,
        baseY + 4,
      );
      ctx.closePath();
      ctx.fill();

      // Spawn crisp glowing embers straight from hot spiking flame tips
      if (
        !reducedMotion &&
        this.fireEmbers.length < 130 &&
        (this.firePeaks[i] > 0.22 || (next > 0.38 && Math.random() < 0.08 + snare * 0.18 + trebSurge * 0.12))
      ) {
        this.fireEmbers.push({
          x: tipX + (Math.random() - 0.5) * flameW * 0.4,
          y: tipY + spireHeight * (0.1 + Math.random() * 0.32),
          vx: (Math.random() - 0.5) * (1.8 + snare * 3.4) + curl * 0.06,
          vy: -(3.2 + next * 6.8 + kick * 5.2 + Math.random() * 3.4),
          life: 0,
          maxLife: 28 + Math.random() * 44,
          size: 1.2 + Math.random() * 2.1 + kick * 0.6,
          seed: Math.random() * Math.PI * 2,
          heat: 0.75 + Math.random() * 0.25,
        });
      }
    }

    // 4. Classic WMP Firestorm Blazing Live Acoustic Waveform Ignition Ribbon
    const waveN = this.fireWave.length;
    const wavePts: Point2D[] = [];
    const waveBaseY = h * 0.915;
    const waveAmp = h * (0.095 + bass * 0.115 + kick * 0.085 + mid * 0.055);
    const waveSmooth = 1 - Math.pow(0.45, fpsScale);

    for (let i = 0; i < waveN; i++) {
      const frac = i / (waveN - 1);
      const tIdx = Math.min(frame.timeData.length - 1, Math.floor(frac * frame.timeData.length));
      const rawSample = ((frame.timeData[tIdx] ?? 128) - 128) / 128;
      // Hann window tapers edges gracefully so the fireline stays framed inside the stage
      const win = Math.sin(frac * Math.PI);
      const smoothWin = Math.pow(win, 0.75);
      const bandIdx = Math.min(bandCount - 1, Math.floor(frac * bandCount));
      const bandLift = this.fireBands[bandIdx] * h * 0.075;
      const targetY = waveBaseY - bandLift - Math.abs(rawSample) * waveAmp * 0.55 * smoothWin + rawSample * waveAmp * smoothWin;

      if (this.fireWave[i] === 0) {
        this.fireWave[i] = targetY;
      } else {
        this.fireWave[i] += (targetY - this.fireWave[i]) * waveSmooth;
      }

      wavePts.push({
        x: cx + (frac * 2 - 1) * halfSpan,
        y: Math.min(h * 0.97, Math.max(h * 0.28, this.fireWave[i])),
      });
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer fiery mantle stroke
    traceSmoothSpline(ctx, wavePts, false);
    ctx.strokeStyle = `hsla(${outerHue + 10}, 100%, 50%, ${0.28 + audioEnergy * 0.24})`;
    ctx.lineWidth = 15 + bass * 12 + kick * 8;
    ctx.stroke();

    // Mid molten gold flame ribbon
    traceSmoothSpline(ctx, wavePts, false);
    ctx.strokeStyle = `hsla(${midHue + 12}, 100%, 66%, ${0.55 + audioEnergy * 0.28})`;
    ctx.lineWidth = 5.2 + bass * 3.8 + kick * 3.2;
    ctx.stroke();

    // Razor-crisp white-hot incandescent core (drives upward thermal convection curtains!)
    traceSmoothSpline(ctx, wavePts, false);
    ctx.strokeStyle = `hsla(${coreHue}, 100%, 94%, ${0.72 + audioEnergy * 0.24})`;
    ctx.lineWidth = 1.9 + snare * 1.4 + kick * 1.1;
    ctx.stroke();

    // 5. Physics-Driven Swirling Fire Embers & Sparks
    for (let i = this.fireEmbers.length - 1; i >= 0; i--) {
      const e = this.fireEmbers[i];
      e.life += fpsScale;
      if (e.life >= e.maxLife || e.y < -20 || e.x < -30 || e.x > w + 30) {
        this.fireEmbers.splice(i, 1);
        continue;
      }

      const prevX = e.x;
      const prevY = e.y;
      const turb = Math.sin(this.fireRise * 3.8 + e.seed + e.y * 0.015) * (0.34 + mid * 0.45);
      e.vx = e.vx * Math.pow(0.97, fpsScale) + turb * fpsScale;
      // Buoyancy accelerates sparks upward on bass kicks
      e.vy = e.vy * Math.pow(0.985, fpsScale) - (0.09 + bass * 0.22 + kick * 0.28) * fpsScale;
      e.x += e.vx * fpsScale;
      e.y += e.vy * fpsScale;

      const age = e.life / e.maxLife;
      const cool = Math.max(0, 1 - age);
      const emberAlpha = Math.min(1, cool * cool * 1.4) * (0.65 + 0.35 * Math.sin(e.life * 0.9 + e.seed));
      const emberHue = customMode
        ? (baseHue + cool * 26) % 360
        : 8 + cool * 42;
      const emberLight = 44 + cool * 52;

      // Glowing spark tail streak
      ctx.strokeStyle = `hsla(${emberHue}, 100%, ${emberLight}%, ${emberAlpha * 0.78})`;
      ctx.lineWidth = Math.max(0.8, e.size * (0.45 + cool * 0.75));
      ctx.beginPath();
      ctx.moveTo(prevX, prevY);
      ctx.lineTo(e.x, e.y);
      ctx.stroke();

      // White-hot ember head
      ctx.fillStyle = `hsla(${coreHue}, 100%, ${Math.min(98, emberLight + 14)}%, ${emberAlpha})`;
      ctx.beginPath();
      ctx.arc(e.x, e.y, Math.max(0.8, e.size * cool * 0.85), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * Aurora (Clean WMP Northern Lights — Broad, Stretched-Out Rolling Polar Curtains)
   * Pure continuous, predictable rounded northern-light ribbons billowing and accelerating gracefully with music.
   */
  private renderAurora(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const spring = Math.max(0, this.breathPulse);
    const dyn = Math.min(1.5, 0.34 + this.smoothMid * 0.78 + this.smoothBass * 0.45 + spring * 0.42);

    const primaryHue =
      this.colorSpec.mode === 'cycle'
        ? (156 + Math.sin(this.flowTime * 0.32) * 38 + 360) % 360
        : this.colorSpec.baseHue;
    const secondaryHue =
      this.colorSpec.mode === 'cycle'
        ? (272 + Math.cos(this.flowTime * 0.28) * 42 + 360) % 360
        : (this.colorSpec.baseHue + 42) % 360;

    const srcW = ctx.canvas.width;
    const srcH = ctx.canvas.height;
    if (this.feedbackCanvas.width !== srcW || this.feedbackCanvas.height !== srcH) {
      this.feedbackCanvas.width = srcW;
      this.feedbackCanvas.height = srcH;
    }
    const fb = this.feedbackCtx;
    if (fb && !reducedMotion) {
      fb.drawImage(ctx.canvas, 0, 0);
    }

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Smooth upward polar curtain shimmer surging with mids & fading cleanly into deep night sky
    if (fb && !reducedMotion) {
      const step = this.stepScale;
      const driftX = Math.sin(this.flowTime * 0.55) * (2.4 + this.smoothMid * 2.2) * step;
      const liftY = (3.0 + this.smoothMid * 4.5 + spring * 3.0) * step;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = Math.pow(0.76, step);
      ctx.translate(cx + driftX, cy - liftY);
      ctx.scale(
        Math.pow(1.008 + this.smoothBass * 0.014, step),
        Math.pow(1.026 + this.smoothMid * 0.022 + spring * 0.014, step),
      );
      ctx.drawImage(this.feedbackCanvas, -cx, -cy, w, h);
      ctx.restore();

      const skyMask = ctx.createLinearGradient(0, 0, 0, h);
      skyMask.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
      skyMask.addColorStop(0.28, 'rgba(0, 0, 0, 0)');
      skyMask.addColorStop(0.76, 'rgba(0, 0, 0, 0)');
      skyMask.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
      ctx.fillStyle = skyMask;
      ctx.fillRect(0, 0, w, h);
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 3 broad, stretched-out rolling aurora curtains with staggered vertical breathing & dynamic wave flow
    const steps = 64;
    const curtainConfigs = [
      { baseYFrac: 0.44, cycles: 1.25, speed: 0.78, phaseOffset: 0.0, hue: primaryHue, bandPos: 0.18, tap: 0 },
      { baseYFrac: 0.56, cycles: 1.5, speed: -0.62, phaseOffset: 2.1, hue: secondaryHue, bandPos: 0.45, tap: 1 },
      { baseYFrac: 0.68, cycles: 1.1, speed: 0.5, phaseOffset: 4.2, hue: primaryHue, bandPos: 0.72, tap: 2 },
    ];

    for (let c = 0; c < curtainConfigs.length; c++) {
      const cfg = curtainConfigs[c];
      const cascade = Math.max(0, this.ringCascade[cfg.tap]);
      const verticalBreath = Math.sin(this.scenePhase * 0.75 + c * 1.4) * h * 0.045;
      const baseY = h * cfg.baseYFrac + verticalBreath - cascade * h * 0.042;
      const bandEnergy = sampleSmoothBand(frame.freqData, cfg.bandPos, sens, 120);
      const swellAmp = h * (0.095 + this.smoothMid * 0.09 + bandEnergy * 0.075 + cascade * 0.055);
      const pts: Point2D[] = [];

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const phase = frac * Math.PI * 2 * cfg.cycles - this.wavePhase * cfg.speed + cfg.phaseOffset;
        const smoothWave = Math.sin(phase) * 0.72 + Math.sin(phase * 0.5 + 0.6) * 0.28;
        pts.push({
          x: frac * w,
          y: baseY - smoothWave * swellAmp,
        });
      }

      // Whisper-soft translucent veil rising subtly above the smooth wave crest
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) * 0.5;
        const my = (pts[i].y + pts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
      ctx.lineTo(w, Math.max(0, baseY - h * 0.26));
      ctx.lineTo(0, Math.max(0, baseY - h * 0.26));
      ctx.closePath();

      const veilGrad = ctx.createLinearGradient(0, baseY + swellAmp, 0, Math.max(0, baseY - h * 0.26));
      veilGrad.addColorStop(0, `hsla(${cfg.hue}, 96%, 56%, ${0.045 + dyn * 0.038})`);
      veilGrad.addColorStop(0.5, `hsla(${secondaryHue}, 92%, 52%, ${0.02 + dyn * 0.02})`);
      veilGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = veilGrad;
      ctx.fill();

      // Broad glowing aurora ribbon body
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${cfg.hue}, 96%, 56%, ${0.22 + dyn * 0.18})`;
      ctx.lineWidth = Math.max(11, minDim * 0.038) + cascade * 4;
      ctx.stroke();

      // Luminous fine curtain crest
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(cfg.hue + 14) % 360}, 100%, 86%, ${c === 0 ? 0.62 + cascade * 0.3 : 0.42 + cascade * 0.24})`;
      ctx.lineWidth = c === 0 ? 2.1 : 1.5;
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Solar Eclipse (Clean WMP Dark Eclipse Disk, Smooth Coronal Glow & Shallow-Wave Corona Ring)
   */
  private renderEclipse(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const spring = this.breathPulse;
    const burstPower = Math.min(1.6, this.smoothBass * 0.92 + this.beatPunch * 0.78 + Math.max(0, spring) * 0.42);
    const dyn = Math.min(1.55, 0.34 + this.smoothBass * 0.84 + this.beatPunch * 0.62 + Math.max(0, spring) * 0.25);

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (28 + Math.sin(this.flowTime * 0.28) * 22 + 360) % 360
        : this.colorSpec.baseHue;
    const flareHue = (baseHue + 20) % 360;

    const zoom = 1.036 + this.smoothBass * 0.036 + this.zoomKick * 0.032 + Math.max(0, spring) * 0.018;
    const rot = this.spinDir * (0.005 + this.snarePunch * 0.009) * Math.sin(this.scenePhase * 0.55);
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.75, reducedMotion, cx, cy, 0.5);

    const eclipseR = minDim * (0.186 + this.smoothBass * 0.03 + spring * 0.022 + this.beatPunch * 0.016);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // 1. Elastic looping magnetic solar prominence arches unfurling with the shockwave cascade
    const archCount = 4;
    const archCascade = Math.max(0, this.ringCascade[1]);
    for (let a = 0; a < archCount; a++) {
      const aStart = (a / archCount) * Math.PI * 2 + this.orbitAngleA * 0.34;
      const span = 0.46 + this.smoothMid * 0.22 + this.snarePunch * 0.14 + Math.sin(this.scenePhase * 0.7 + a) * 0.08;
      const aEnd = aStart + span;
      const aMid = (aStart + aEnd) * 0.5;
      const band = samplePeriodicBand(frame.freqData, (a + 0.5) / archCount, sens, 120);
      const archH =
        eclipseR +
        minDim * (0.085 + band * 0.19 + this.smoothBass * 0.095 + archCascade * 0.095 + this.snarePunch * 0.055);

      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(aStart) * eclipseR * 0.96, cy + Math.sin(aStart) * eclipseR * 0.96);
      ctx.quadraticCurveTo(
        cx + Math.cos(aMid) * archH,
        cy + Math.sin(aMid) * archH,
        cx + Math.cos(aEnd) * eclipseR * 0.96,
        cy + Math.sin(aEnd) * eclipseR * 0.96,
      );
      ctx.strokeStyle = `hsla(${baseHue}, 100%, 56%, ${0.24 + band * 0.32 + archCascade * 0.16})`;
      ctx.lineWidth = 4.6 + band * 5.8 + archCascade * 3.0;
      ctx.stroke();

      ctx.strokeStyle = `hsla(${flareHue}, 100%, 84%, ${0.46 + band * 0.34 + archCascade * 0.18})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // 2. Surging radial coronal plasma rays erupting outward from the eclipse rim (seamless periodic wrap)
    const rays = 32;
    const rayEnergies = new Float32Array(rays);
    const raySpin = this.orbitAngleA * 0.24;
    for (let i = 0; i < rays; i++) {
      const frac = i / rays;
      const ang = frac * Math.PI * 2 + raySpin;
      const band = samplePeriodicBand(frame.freqData, frac, sens, 130);
      rayEnergies[i] = band;
      const pulseWave = 0.5 + 0.5 * Math.sin(frac * Math.PI * 6 - this.wavePhase * 1.15);
      const len =
        minDim *
        (0.085 +
          band * 0.36 +
          this.smoothBass * 0.16 +
          Math.max(0, spring) * 0.14 +
          this.beatPunch * 0.11 +
          pulseWave * 0.045);
      const sx = cx + Math.cos(ang) * (eclipseR * 0.95);
      const sy = cy + Math.sin(ang) * (eclipseR * 0.95);
      const ex = cx + Math.cos(ang) * (eclipseR + len);
      const ey = cy + Math.sin(ang) * (eclipseR + len);

      const g = ctx.createLinearGradient(sx, sy, ex, ey);
      g.addColorStop(0, `hsla(${flareHue}, 100%, 84%, ${0.26 + band * 0.38})`);
      g.addColorStop(0.45, `hsla(${baseHue}, 98%, 50%, ${0.14 + band * 0.26})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.strokeStyle = g;
      ctx.lineWidth = 2.6 + band * 9.4 + Math.max(0, spring) * 2.0;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }

    // 3. Clean circular corona ring with silky traveling shallow waves & elastic shockwave response
    const coronaCascade = Math.max(0, this.ringCascade[0]);
    const segs = 72;
    const coronaPts: Point2D[] = [];
    for (let i = 0; i < segs; i++) {
      const frac = i / segs;
      const ang = frac * Math.PI * 2;
      const rayIdx = Math.floor(frac * rays) % rays;
      const nextIdx = (rayIdx + 1) % rays;
      const rayFrac = frac * rays - Math.floor(frac * rays);
      const dirBurst = rayEnergies[rayIdx] * (1 - rayFrac) + rayEnergies[nextIdx] * rayFrac;

      const shallowWave =
        Math.sin(ang * 5 + this.wavePhase * 1.15) * minDim * (0.008 + this.smoothMid * 0.006) +
        Math.cos(ang * 3 - this.wavePhase * 0.72) * minDim * 0.0045;
      const r =
        eclipseR * (1.036 + coronaCascade * 0.065) +
        shallowWave +
        dirBurst * minDim * (0.034 + burstPower * 0.02);
      coronaPts.push({
        x: cx + Math.cos(ang) * r,
        y: cy + Math.sin(ang) * r,
      });
    }

    traceSmoothSpline(ctx, coronaPts, true);
    ctx.strokeStyle = `hsla(${baseHue}, 100%, 54%, ${0.38 + dyn * 0.26})`;
    ctx.lineWidth = Math.max(8, minDim * 0.028) + coronaCascade * 3.5;
    ctx.stroke();

    traceSmoothSpline(ctx, coronaPts, true);
    ctx.strokeStyle = `rgba(255, 246, 226, ${0.7 + dyn * 0.28})`;
    ctx.lineWidth = 2.1;
    ctx.stroke();

    // Twin dynamically accelerating diamond-ring solar flares orbiting the eclipse rim
    for (let d = 0; d < 2; d++) {
      const diamondAng =
        (d === 0 ? this.orbitAngleA * 0.56 : -this.orbitAngleB * 0.44) +
        d * Math.PI * 0.9 -
        Math.PI * 0.28;
      const dx = cx + Math.cos(diamondAng) * eclipseR;
      const dy = cy + Math.sin(diamondAng) * eclipseR;
      const flareR =
        minDim *
        ((d === 0 ? 0.078 : 0.054) +
          this.smoothTreble * 0.09 +
          this.beatPunch * 0.075 +
          Math.max(0, spring) * 0.035);
      const diamondGrad = ctx.createRadialGradient(dx, dy, 0, dx, dy, flareR);
      diamondGrad.addColorStop(0, `rgba(255, 252, 242, ${0.74 + this.beatPunch * 0.24})`);
      diamondGrad.addColorStop(0.38, `hsla(${flareHue}, 100%, 68%, 0.48)`);
      diamondGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = diamondGrad;
      ctx.beginPath();
      ctx.arc(dx, dy, flareR, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Pitch-black velvet eclipse core disk
    ctx.save();
    const diskGrad = ctx.createRadialGradient(cx, cy, eclipseR * 0.72, cx, cy, eclipseR);
    diskGrad.addColorStop(0, '#000000');
    diskGrad.addColorStop(0.9, '#020205');
    diskGrad.addColorStop(1, `hsla(${baseHue}, 95%, 18%, 0.95)`);
    ctx.fillStyle = diskGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, eclipseR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Kaleidoscope (Clean WMP Luminous Stained-Glass Prism — Centered Focal & Smooth Rounded Arcs)
   * Pure luminous symmetrical light petals radiating cleanly from the center — no harsh dark outlines.
   */
  private renderKaleidoscope(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const spring = this.breathPulse;
    const dyn = Math.min(1.55, 0.34 + this.smoothBass * 0.84 + this.beatPunch * 0.58 + Math.max(0, spring) * 0.24);
    const baseHue = this.getHue(0);

    const collapse = this.morphWeights[2] > 0.48;
    const zoom = collapse
      ? 0.982 - this.smoothBass * 0.016 - this.zoomKick * 0.014
      : 1.022 + this.smoothBass * 0.032 + this.zoomKick * 0.024 + Math.max(0, spring) * 0.014;
    const rot = this.spinDir * (0.013 + this.smoothMid * 0.016 + this.snarePunch * 0.01) * Math.sin(this.scenePhase * 0.55 + 0.6);
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.76, reducedMotion, cx, cy, 0.48);

    // Smooth symmetrical light arcs (6 <-> 8 folds) with dynamic bloom & curl choreography
    const folds = Math.max(6, Math.min(8, Math.round(this.symmetrySmooth) + 2));
    const segs = 28;
    const curlAmp = 0.38 + this.morphWeights[1] * 0.24 + this.morphWeights[3] * 0.18 + this.smoothMid * 0.2;
    const reachBoost = 0.35 + this.smoothBass * 0.18 + spring * 0.095 + this.beatPunch * 0.065;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.orbitAngleA * 0.52);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let f = 0; f < folds; f++) {
      const sliceAng = (f / folds) * Math.PI * 2;
      const hue = this.getHue(f * 30 + this.sceneStage * 34);
      const tapCascade = Math.max(0, this.ringCascade[f % 4]);
      const petalPts: Point2D[] = [];
      for (let i = 0; i <= segs; i++) {
        const frac = i / segs;
        const band = sampleSmoothBand(frame.freqData, frac * 0.78, sens, 120);
        const r = minDim * (0.045 + frac * (reachBoost + tapCascade * 0.085));
        const ang =
          Math.sin(frac * Math.PI * 1.55 - this.wavePhase * 1.12 + f * 0.22) * curlAmp +
          band * 0.18 * Math.sin(frac * Math.PI);
        petalPts.push({
          x: Math.cos(ang) * r,
          y: Math.sin(ang) * r,
        });
      }

      for (const mirror of [1, -1]) {
        ctx.save();
        ctx.rotate(sliceAng);
        ctx.scale(1, mirror);

        traceSmoothSpline(ctx, petalPts, false);
        ctx.strokeStyle = `hsla(${hue}, 96%, 54%, ${0.24 + dyn * 0.2 + tapCascade * 0.12})`;
        ctx.lineWidth = Math.max(7, minDim * 0.022) + tapCascade * 2.4;
        ctx.stroke();

        traceSmoothSpline(ctx, petalPts, false);
        ctx.strokeStyle = `hsla(${(hue + 24) % 360}, 98%, 88%, ${0.52 + dyn * 0.3 + tapCascade * 0.15})`;
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.restore();
      }
    }

    // Luminous centered circular crystal core with elastic spring recoil
    const gemR = minDim * (0.098 + this.smoothBass * 0.06 + spring * 0.036 + this.beatPunch * 0.03);
    const gemGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, gemR * 1.38);
    gemGrad.addColorStop(0, `hsla(${baseHue}, 85%, 94%, ${0.64 + dyn * 0.28})`);
    gemGrad.addColorStop(0.5, `hsla(${(baseHue + 45) % 360}, 96%, 54%, ${0.32 + dyn * 0.2})`);
    gemGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gemGrad;
    ctx.beginPath();
    ctx.arc(0, 0, gemR * 1.38, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Night Sky (Deep Astronomical Starfield — Pure Twinkling Stars, Milky Way Dust & Diamond Starlight)
   * Zero warp lines: 520 multi-magnitude stars gently wheeling across a pitch-dark sky,
   * twinkling and blooming in crisp diamond flares directly to the bass, melodies, and treble.
   */
  private renderPlenoptic(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxDim = Math.max(w, h);
    const bass = Math.min(1.4, this.smoothBass * sens);
    const mid = Math.min(1.4, this.smoothMid * sens);
    const treble = Math.min(1.4, this.smoothTreble * sens);
    const kick = this.beatPunch;
    const snare = this.snarePunch;
    const trebSurge = Math.max(0, this.bcRel[2] - 1.05);
    const bassSurge = Math.max(0, this.bcRel[0] - 1.04);
    const customMode = this.colorSpec.mode !== 'cycle';
    const themeHue = this.colorSpec.baseHue;

    // 1. Crisp deep-night astronomical sky backdrop (zero residual streak trails)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
    skyGrad.addColorStop(0, '#010206');
    skyGrad.addColorStop(0.65, '#02040b');
    skyGrad.addColorStop(1, '#040814');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. Subtle Milky Way starlight dust band diagonally across the night sky
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(cx, cy);
    ctx.rotate(-0.52 + Math.sin(this.scenePhase * 0.14) * 0.03);
    const bandAlpha = 0.032 + mid * 0.028 + bass * 0.02 + kick * 0.018;
    const mwHue = customMode ? themeHue : 222;
    const mwGrad = ctx.createLinearGradient(0, -maxDim * 0.24, 0, maxDim * 0.24);
    mwGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    mwGrad.addColorStop(0.32, `hsla(${mwHue}, 58%, 36%, ${bandAlpha * 0.45})`);
    mwGrad.addColorStop(0.5, `hsla(${(mwHue + 18) % 360}, 62%, 52%, ${bandAlpha})`);
    mwGrad.addColorStop(0.68, `hsla(${(mwHue + 34) % 360}, 54%, 34%, ${bandAlpha * 0.42})`);
    mwGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = mwGrad;
    ctx.fillRect(-maxDim * 0.85, -maxDim * 0.24, maxDim * 1.7, maxDim * 0.48);
    ctx.restore();

    // 3. Stately sidereal sky rotation (slow, smooth wheeling of real stars — zero lines)
    const domeAngle = reducedMotion ? this.flowTime * 0.008 : this.flowTime * 0.022;
    const cosRot = Math.cos(domeAngle);
    const sinRot = Math.sin(domeAngle);
    const skyScale = maxDim * 0.56;
    const tNow = this.flowTime * 2.1;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];

      // Rotate gently around the celestial dome center
      const rx = s.x * cosRot - s.y * sinRot;
      const ry = s.x * sinRot + s.y * cosRot;
      const sx = cx + rx * skyScale;
      const sy = cy + ry * skyScale;

      if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;

      // Audio reactivity: each star responds subtly to its own frequency band + global twinkle
      const bandVal = sampleSmoothBand(frame.freqData, s.bandPos, sens, 130);
      const twinkleWave = 0.5 + 0.5 * Math.sin(tNow * s.twinkleSpeed + s.curve);
      const scintillation =
        0.52 +
        twinkleWave * 0.48 +
        (s.tier === 0 ? treble * 0.35 + trebSurge * 0.3 : s.tier === 1 ? bandVal * 0.55 + snare * 0.22 : bandVal * 0.65 + kick * 0.55 + bassSurge * 0.35);

      const alpha = Math.min(1, s.z * scintillation);

      // Authentic astronomical star color temperatures (or harmonious user-chosen theme tint)
      let starHue: number;
      let starSat: number;
      let starLight: number;
      if (!customMode) {
        if (s.hueOffset < 0.34) {
          // Blue-white O/B star (Rigel / Spica)
          starHue = 208 + s.hueOffset * 32;
          starSat = 78;
          starLight = 86;
        } else if (s.hueOffset < 0.72) {
          // Pure crisp diamond white star (Vega / Sirius)
          starHue = 215;
          starSat = 18;
          starLight = 96;
        } else if (s.hueOffset < 0.9) {
          // Soft champagne gold star (Capella)
          starHue = 42;
          starSat = 72;
          starLight = 88;
        } else {
          // Warm amber giant star (Betelgeuse / Antares)
          starHue = 24;
          starSat = 84;
          starLight = 78;
        }
      } else {
        starHue = (themeHue + (s.hueOffset - 0.5) * 32 + 360) % 360;
        starSat = s.tier === 2 ? 70 : 62;
        starLight = s.tier === 2 ? 90 : 84;
      }

      if (s.tier === 0) {
        // Crisp pinpoint background star
        const r = s.size * (0.85 + twinkleWave * 0.28 + bandVal * 0.35);
        ctx.fillStyle = `hsla(${starHue}, ${starSat}%, ${starLight}%, ${alpha * 0.85})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (s.tier === 1) {
        // Medium bright star with soft astronomical halo & crisp white pinpoint center
        const r = s.size * (0.9 + bandVal * 0.42 + kick * 0.2);
        const haloR = r * (3.2 + bandVal * 1.8 + kick * 0.9);
        const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, haloR);
        halo.addColorStop(0, `hsla(${starHue}, ${Math.max(15, starSat - 25)}%, 97%, ${alpha * 0.82})`);
        halo.addColorStop(0.32, `hsla(${starHue}, ${starSat}%, ${starLight}%, ${alpha * 0.36})`);
        halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, alpha * 0.96)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(0.9, r * 0.65), 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Hero 1st-magnitude star: soft corona + razor-sharp 4-point diamond diffraction spikes + white core
        const pulse = 1 + bandVal * 0.65 + kick * 0.55 + bassSurge * 0.32;
        const r = s.size * (0.85 + pulse * 0.25);
        const haloR = r * (4.4 + pulse * 1.4);

        const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, haloR);
        halo.addColorStop(0, `hsla(${starHue}, 25%, 99%, ${Math.min(1, alpha * 0.92)})`);
        halo.addColorStop(0.26, `hsla(${starHue}, ${starSat}%, ${starLight}%, ${alpha * 0.45})`);
        halo.addColorStop(0.6, `hsla(${starHue}, ${starSat}%, 60%, ${alpha * 0.14})`);
        halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp tapered 4-point diamond starlight flare (breathes & gleams with music)
        const spikeLen = (7.5 + s.size * 3.8) * (0.72 + twinkleWave * 0.38 + bandVal * 0.48 + kick * 0.52);
        const spikeW = Math.max(1.0, r * 0.48);

        ctx.fillStyle = `hsla(${starHue}, ${Math.min(85, starSat)}%, 94%, ${Math.min(0.92, alpha * 0.86)})`;
        ctx.beginPath();
        ctx.moveTo(sx, sy - spikeLen);
        ctx.quadraticCurveTo(sx + spikeW * 0.45, sy - spikeW * 0.45, sx + spikeLen, sy);
        ctx.quadraticCurveTo(sx + spikeW * 0.45, sy + spikeW * 0.45, sx, sy + spikeLen);
        ctx.quadraticCurveTo(sx - spikeW * 0.45, sy + spikeW * 0.45, sx - spikeLen, sy);
        ctx.quadraticCurveTo(sx - spikeW * 0.45, sy - spikeW * 0.45, sx, sy - spikeLen);
        ctx.closePath();
        ctx.fill();

        // Subtle secondary diagonal glint on strong treble / bass peaks
        const diagLen = spikeLen * (0.36 + treble * 0.16 + kick * 0.14);
        const diagW = spikeW * 0.55;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(Math.PI * 0.25);
        ctx.fillStyle = `hsla(${starHue}, ${starSat}%, 92%, ${Math.min(0.65, alpha * 0.52)})`;
        ctx.beginPath();
        ctx.moveTo(0, -diagLen);
        ctx.quadraticCurveTo(diagW * 0.4, -diagW * 0.4, diagLen, 0);
        ctx.quadraticCurveTo(diagW * 0.4, diagW * 0.4, 0, diagLen);
        ctx.quadraticCurveTo(-diagW * 0.4, diagW * 0.4, -diagLen, 0);
        ctx.quadraticCurveTo(-diagW * 0.4, -diagW * 0.4, 0, -diagLen);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Pure diamond-white star nucleus
        ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1, alpha)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(1.2, r * 0.72), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawTiledTexture(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    w: number,
    h: number,
    offsetX: number,
    offsetY: number,
    scale: number,
    rotation: number,
    alpha: number,
    composite: GlobalCompositeOperation = 'source-over',
  ): void {
    let pattern = this.patternCache.get(img);
    if (pattern === undefined) {
      pattern = ctx.createPattern(img, 'repeat');
      this.patternCache.set(img, pattern);
    }
    if (!pattern) return;

    const safeScale = Math.max(0.2, scale);
    const diag = Math.hypot(w, h) / safeScale;
    const pad = Math.max(img.naturalWidth || 256, img.naturalHeight || 256) * 2;
    const span = Math.ceil(diag + pad);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.globalCompositeOperation = composite;
    ctx.translate(w * 0.5, h * 0.5);
    ctx.rotate(rotation);
    ctx.scale(safeScale, safeScale);
    ctx.translate(offsetX, offsetY);
    ctx.fillStyle = pattern;
    ctx.fillRect(-span * 0.5 - offsetX, -span * 0.5 - offsetY, span, span);
    ctx.restore();
  }

  private drawDarkVignette(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    innerFrac = 0.24,
    edgeOpacity = 0.72,
  ): void {
    const key = `${w}x${h}:${innerFrac}:${edgeOpacity}`;
    if (!this.vignetteCache || this.vignetteCache.key !== key) {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const minDim = Math.min(w, h);
      const maxDim = Math.max(w, h);
      const grad = ctx.createRadialGradient(cx, cy, minDim * innerFrac, cx, cy, maxDim * 0.72);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(0.65, `rgba(0, 0, 0, ${(edgeOpacity * 0.42).toFixed(3)})`);
      grad.addColorStop(1, `rgba(0, 0, 0, ${edgeOpacity.toFixed(3)})`);
      this.vignetteCache = { key, grad };
    }
    ctx.fillStyle = this.vignetteCache.grad;
    ctx.fillRect(0, 0, w, h);
  }

  /**
   * Electric Nebula (Clean Deep-Space Plasma Clouds & Smooth Stretched Energy Waves)
   * Centered nebula cloud core with smooth, predictable rounded plasma waves — no jagged random lightning or spark dots.
   */
  private renderElectricNebula(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const dyn = Math.min(1.45, 0.34 + this.smoothBass * 0.8 + this.beatPunch * 0.58);
    const pullPhase = this.morphWeights[2] * 0.85;

    const nebulaImg = textureBank.getImage('electricNebula');
    const smokeImg = textureBank.getImage('smokeCloud');

    const fbZoom =
      (pullPhase > 0.45
        ? 0.988 - this.smoothBass * 0.014
        : 1.016 + this.smoothBass * 0.024) +
      this.zoomKick * 0.024;

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      Math.sin(this.flowTime * 0.36) * 0.008 * this.spinDir,
      0,
      0,
      0.74,
      reducedMotion,
      cx,
      cy,
      0.48,
    );

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (255 + Math.sin(this.flowTime * 0.32) * 58 + this.hueClock * 0.25 + 360) % 360
        : this.colorSpec.baseHue;

    // Whisper-soft translucent background nebula sheets — strictly secondary to the focal core & waves
    if (nebulaImg) {
      const drift1 = this.flowTime * 22;
      const drift2 = -this.flowTime * 17;
      const scale1 = (minDim / 220) * (0.94 + this.smoothBass * 0.16 + this.beatPunch * 0.06);
      const scale2 = (minDim / 180) * (1.16 - this.smoothMid * 0.1 + this.snarePunch * 0.05);

      this.drawTiledTexture(
        ctx,
        nebulaImg,
        w,
        h,
        drift1,
        Math.sin(this.flowTime * 0.42) * 65,
        scale1,
        this.swirlAngle * 0.14,
        0.075 + dyn * 0.045,
        'screen',
      );
      this.drawTiledTexture(
        ctx,
        nebulaImg,
        w,
        h,
        Math.cos(this.flowTime * 0.35) * 58,
        drift2,
        scale2,
        -this.swirlAngle * 0.11 + 0.8,
        0.05 + dyn * 0.035,
        'lighter',
      );
    }

    if (smokeImg) {
      this.drawTiledTexture(
        ctx,
        smokeImg,
        w,
        h,
        -this.flowTime * 14,
        this.flowTime * 16,
        (minDim / 320) * (1.0 + this.smoothMid * 0.16),
        this.swirlAngle * 0.08,
        0.045 + this.smoothMid * 0.035,
        'screen',
      );
    }

    if (this.colorSpec.mode === 'fixed') {
      ctx.save();
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle = `hsla(${baseHue}, 90%, 48%, 0.78)`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Fade background beyond the focal into near-transparent darkness BEFORE drawing the focal core & waves
    this.drawDarkVignette(ctx, w, h, 0.12, 0.92);

    // Centered luminous plasma core + 2 counter-flowing, dynamically surging smooth energy waves
    const spring = this.breathPulse;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const coreR = minDim * (0.135 + this.smoothBass * 0.088 + spring * 0.048 + this.beatPunch * 0.05);
    const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 1.92);
    coreGrad.addColorStop(0, `hsla(${(baseHue + 28) % 360}, 100%, 88%, ${0.44 + dyn * 0.3 + Math.max(0, spring) * 0.14})`);
    coreGrad.addColorStop(0.5, `hsla(${baseHue}, 95%, 56%, ${0.22 + dyn * 0.19})`);
    coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 1.92, 0, Math.PI * 2);
    ctx.fill();

    // Gentle dynamic stage tilt on alternating choreography phases while staying anchored at center
    const waveTilt = Math.sin(this.scenePhase * 0.56) * 0.14 * (this.morphWeights[1] + this.morphWeights[3]);
    ctx.translate(cx, cy);
    ctx.rotate(waveTilt);

    const steps = 64;
    const spanW = Math.hypot(w, h) * 0.54;
    for (let a = 0; a < 2; a++) {
      const cascade = Math.max(0, this.ringCascade[a * 2]);
      const pts: Point2D[] = [];
      const bandEnergy = sampleSmoothBand(frame.freqData, a === 0 ? 0.2 : 0.55, sens, 120);
      const swellAmp = h * (0.07 + this.smoothBass * 0.072 + bandEnergy * 0.068 + cascade * 0.065);
      const cycles = a === 0 ? 1.3 : 1.6;
      const travelDir = a === 0 ? 1.12 : -0.88;

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const phase = frac * Math.PI * 2 * cycles - this.wavePhase * travelDir + a * 2.2;
        const smoothWave = Math.sin(phase) * 0.72 + Math.sin(phase * 0.5 + 0.5) * 0.28;
        const sample = sampleSmoothWave(frame.timeData, (frac * 0.65 + a * 0.15) % 0.96);
        pts.push({
          x: (frac - 0.5) * spanW * 2,
          y: smoothWave * swellAmp + sample * h * (0.058 + cascade * 0.025) * sens,
        });
      }

      const arcHue = (baseHue + a * 34) % 360;
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${arcHue}, 95%, 58%, ${0.22 + dyn * 0.18 + cascade * 0.12})`;
      ctx.lineWidth = 8.5 + this.smoothBass * 6.5 + cascade * 4.2;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(arcHue + 18) % 360}, 100%, 88%, ${0.56 + dyn * 0.3 + cascade * 0.16})`;
      ctx.lineWidth = a === 0 ? 2.1 : 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Planet Earth (Real-Time 3D Spinning Globe in Deep Space)
   * Centered spinning globe with smooth, shallow-wave 3D orbiting atmospheric rings — no stray sparks.
   */
  private renderPlanetEarth(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const dyn = Math.min(1.45, 0.32 + this.smoothBass * 0.76 + this.beatPunch * 0.55);

    const starsImg = textureBank.getImage('starsMap');
    const dayBuf = textureBank.getBuffer('earthDay', 512, 256);
    const nightBuf = textureBank.getBuffer('earthNight', 512, 256);
    const cloudBuf = textureBank.getBuffer('earthClouds', 512, 256);

    const rimHue =
      this.colorSpec.mode === 'cycle'
        ? (204 + Math.sin(this.flowTime * 0.22) * 28 + 360) % 360
        : this.colorSpec.baseHue;
    const auroraHue = (rimHue + 128) % 360;
    const [rimR, rimG, rimB] = hslToRgb(rimHue, 0.92, 0.62);

    const maxDim = Math.max(w, h);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Whisper-subtle deep-space starfield — nearly transparent so Earth & its rings own the frame
    if (starsImg) {
      this.drawTiledTexture(
        ctx,
        starsImg,
        w,
        h,
        -this.flowTime * 8,
        Math.sin(this.flowTime * 0.14) * 14,
        Math.max(w / Math.max(1, starsImg.naturalWidth), h / Math.max(1, starsImg.naturalHeight)) * 1.15,
        Math.sin(this.flowTime * 0.08) * 0.04,
        0.13 + this.smoothTreble * 0.05,
        'screen',
      );
      this.drawDarkVignette(ctx, w, h, 0.18, 0.88);
    }

    const spring = this.breathPulse;
    const globeRadius =
      minDim * (0.275 + this.smoothBass * 0.025 + spring * 0.018 + this.beatPunch * 0.012);
    const ringSegs = 96;
    const ringWavePhase = this.wavePhase * 0.95;
    const bandSpin = ((this.orbitAngleA * 0.045) % 1 + 1) % 1;
    const c0 = Math.max(0, this.ringCascade[0]);
    const c2 = Math.max(0, this.ringCascade[2]);

    const ringSpecs = [
      {
        tiltX: Math.max(0.21, Math.min(0.46, 0.32 + Math.sin(this.scenePhase * 0.58) * 0.09 + this.morphWeights[1] * 0.05)),
        roll: -0.24 + Math.sin(this.orbitAngleA * 0.28) * 0.44,
        radius: globeRadius * (1.42 + this.smoothMid * 0.075 + c0 * 0.11 + spring * 0.04),
        hue: rimHue,
        bandOffset: 0.0,
        alphaScale: 1.0,
      },
      {
        tiltX: Math.max(0.21, Math.min(0.46, 0.29 + Math.cos(this.scenePhase * 0.52) * 0.09 + this.morphWeights[3] * 0.06)),
        roll: 0.56 + Math.cos(this.orbitAngleB * 0.26) * 0.48,
        radius: globeRadius * (1.62 + this.smoothTreble * 0.075 + c2 * 0.12 + this.snarePunch * 0.045),
        hue: auroraHue,
        bandOffset: 0.38,
        alphaScale: 0.76 + (this.morphWeights[1] + this.morphWeights[3]) * 0.22,
      },
    ];

    // Build ONE unbroken, C-infinity periodic closed ring in ring-local coordinates
    // where y <= 0 is strictly BEHIND Earth and y >= 0 is strictly IN FRONT of Earth.
    // Drawing the identical closed spline clipped to y <= 0 (before Earth) and y >= 0 (after Earth)
    // guarantees zero gap, zero break, and pixel-perfect tangent continuity on every beat.
    const ringLoops = ringSpecs.map((spec, idx) => {
      const localPts: Point2D[] = [];
      let maxAbsY = 1;
      const dir = idx === 0 ? 1 : -1;
      for (let i = 0; i < ringSegs; i++) {
        const frac = i / ringSegs;
        const phi = frac * Math.PI * 2;
        const band = samplePeriodicBand(frame.freqData, frac + bandSpin * dir, sens, 120, spec.bandOffset);
        const shallowWave =
          Math.sin(phi * 4 + ringWavePhase * dir) * minDim * (0.0075 + this.smoothMid * 0.004) +
          Math.cos(phi * 2 - ringWavePhase * 0.7 * dir) * minDim * 0.0045;
        const r = Math.max(globeRadius * 1.32, spec.radius + shallowWave + band * minDim * 0.032);
        const xLocal = Math.cos(phi) * r;
        const yLocal = Math.sin(phi) * r * spec.tiltX;
        if (Math.abs(yLocal) > maxAbsY) maxAbsY = Math.abs(yLocal);
        localPts.push({ x: xLocal, y: yLocal });
      }
      return { spec, localPts, maxAbsY };
    });

    const drawRingHalf = (half: 'back' | 'front') => {
      for (const { spec, localPts, maxAbsY } of ringLoops) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(spec.roll);

        // Clip cleanly at y = 0 in ring-local space (exact front/back equator outside the globe)
        ctx.beginPath();
        if (half === 'back') {
          ctx.rect(-maxDim, -maxDim, maxDim * 2, maxDim);
        } else {
          ctx.rect(-maxDim, 0, maxDim * 2, maxDim);
        }
        ctx.clip();

        ctx.globalCompositeOperation = 'lighter';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        const glowGrad = ctx.createLinearGradient(0, -maxAbsY, 0, maxAbsY);
        glowGrad.addColorStop(0, `hsla(${spec.hue}, 92%, 52%, ${(0.13 + dyn * 0.11) * spec.alphaScale})`);
        glowGrad.addColorStop(0.5, `hsla(${spec.hue}, 94%, 55%, ${(0.19 + dyn * 0.16) * spec.alphaScale})`);
        glowGrad.addColorStop(1, `hsla(${spec.hue}, 96%, 58%, ${(0.25 + dyn * 0.2) * spec.alphaScale})`);

        const coreGrad = ctx.createLinearGradient(0, -maxAbsY, 0, maxAbsY);
        coreGrad.addColorStop(0, `hsla(${(spec.hue + 18) % 360}, 96%, 76%, ${(0.3 + dyn * 0.2) * spec.alphaScale})`);
        coreGrad.addColorStop(0.5, `hsla(${(spec.hue + 20) % 360}, 98%, 82%, ${(0.44 + dyn * 0.28) * spec.alphaScale})`);
        coreGrad.addColorStop(1, `hsla(${(spec.hue + 20) % 360}, 100%, 88%, ${(0.6 + dyn * 0.32) * spec.alphaScale})`);

        traceSmoothSpline(ctx, localPts, true);
        ctx.strokeStyle = glowGrad;
        ctx.lineWidth = 7.8;
        ctx.stroke();

        traceSmoothSpline(ctx, localPts, true);
        ctx.strokeStyle = coreGrad;
        ctx.lineWidth = 1.75;
        ctx.stroke();

        ctx.restore();
      }
    };

    // Draw back halves of 3D orbiting frequency rings BEHIND Earth
    drawRingHalf('back');

    // Soft atmospheric outer glow behind the globe
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const haloGrad = ctx.createRadialGradient(
      cx - globeRadius * 0.12,
      cy - globeRadius * 0.08,
      globeRadius * 0.86,
      cx,
      cy,
      globeRadius * (1.36 + this.beatPunch * 0.1),
    );
    haloGrad.addColorStop(0, `hsla(${rimHue}, 95%, 58%, ${0.26 + dyn * 0.2})`);
    haloGrad.addColorStop(0.45, `hsla(${rimHue}, 92%, 44%, ${0.11 + dyn * 0.09})`);
    haloGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius * (1.36 + this.beatPunch * 0.1), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Render 3D textured globe into offscreen buffer
    if (dayBuf && this.earthCtx && this.earthImageData) {
      const es = this.earthSize;
      const out = this.earthImageData.data;
      const bw = dayBuf.width;
      const bh = dayBuf.height;
      const dayData = dayBuf.data;
      const nightData = nightBuf?.data ?? null;
      const cloudData = cloudBuf?.data ?? null;

      const spinU = ((reducedMotion ? 0.12 : this.earthSpin) % 1 + 1) % 1;
      const cloudSpinU = ((spinU * 1.38 + 0.25) % 1 + 1) % 1;
      const cityBoost = 1.08 + this.smoothTreble * 1.1 + this.beatPunch * 0.78 + Math.max(0, spring) * 0.35;
      const rimIntensity = 0.44 + dyn * 0.38;

      const total = es * es;
      for (let idx = 0; idx < total; idx++) {
        const a = this.earthAlpha[idx];
        const o = idx << 2;
        if (a === 0) {
          out[o + 3] = 0;
          continue;
        }

        const v = this.earthV[idx];
        const ty = Math.min(bh - 1, Math.max(0, (v * bh) | 0));
        const uDay = (this.earthU[idx] + spinU) % 1;
        const txDay = (uDay * bw) | 0;
        const pDay = (ty * bw + txDay) << 2;

        const ndotl = this.earthShade[idx];
        const dayLit = Math.max(0, ndotl);
        const tRaw = (ndotl + 0.16) / 0.46;
        const dayWeight = tRaw <= 0 ? 0 : tRaw >= 1 ? 1 : tRaw * tRaw * (3 - 2 * tRaw);
        const nightWeight = 1 - dayWeight;

        let r = dayData[pDay] * (0.06 + dayLit * 0.94);
        let g = dayData[pDay + 1] * (0.07 + dayLit * 0.94);
        let b = dayData[pDay + 2] * (0.09 + dayLit * 0.96);

        if (cloudData) {
          const uCloud = (this.earthU[idx] + cloudSpinU) % 1;
          const txCloud = (uCloud * bw) | 0;
          const pCloud = (ty * bw + txCloud) << 2;
          const cVal = (cloudData[pCloud] / 255) * 0.62 * (0.1 + dayLit * 0.9);
          r = r * (1 - cVal) + 235 * cVal;
          g = g * (1 - cVal) + 242 * cVal;
          b = b * (1 - cVal) + 252 * cVal;
        }

        if (nightData && nightWeight > 0.01) {
          const nr = nightData[pDay] * nightWeight * cityBoost * 1.45;
          const ng = nightData[pDay + 1] * nightWeight * cityBoost * 1.25;
          const nb = nightData[pDay + 2] * nightWeight * cityBoost * 0.9;
          r += nr;
          g += ng;
          b += nb;
        }

        const rim = this.earthRim[idx] * rimIntensity * (0.35 + dayWeight * 0.75);
        r += rimR * rim;
        g += rimG * rim;
        b += rimB * rim;

        out[o] = r > 255 ? 255 : r | 0;
        out[o + 1] = g > 255 ? 255 : g | 0;
        out[o + 2] = b > 255 ? 255 : b | 0;
        out[o + 3] = a;
      }

      this.earthCtx.putImageData(this.earthImageData, 0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(
        this.earthCanvas,
        cx - globeRadius,
        cy - globeRadius,
        globeRadius * 2,
        globeRadius * 2,
      );
      ctx.restore();
    } else {
      const fallbackGrad = ctx.createRadialGradient(
        cx - globeRadius * 0.3,
        cy - globeRadius * 0.25,
        globeRadius * 0.1,
        cx,
        cy,
        globeRadius,
      );
      fallbackGrad.addColorStop(0, `hsla(${rimHue}, 82%, 44%, 0.95)`);
      fallbackGrad.addColorStop(0.7, `hsla(${rimHue}, 75%, 16%, 0.98)`);
      fallbackGrad.addColorStop(1, '#02040a');
      ctx.fillStyle = fallbackGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, globeRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw front halves of 3D orbiting frequency rings IN FRONT of Earth
    drawRingHalf('front');
  }

  /**
   * Fractal Spiral (Clean Centered Nautilus Spiral Tunnel & Smooth Counter-Spiraling Arms)
   */
  private renderFractalSpiral(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.45, 0.3 + this.smoothBass * 0.8 + this.beatPunch * 0.55);

    const spiralImg = textureBank.getImage('fractalSpiral');
    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (162 + Math.sin(this.flowTime * 0.3) * 48 + this.hueClock * 0.25 + 360) % 360
        : this.colorSpec.baseHue;

    const implodeFactor = this.morphWeights[1] + this.morphWeights[3] * 0.7;
    const zoomDir = implodeFactor > 0.55 ? -1 : 1;
    const fbZoom =
      1 +
      zoomDir * (0.018 + this.smoothBass * 0.026 + this.zoomKick * 0.02);

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      (Math.sin(this.flowTime * 0.44) * 0.012 + this.smoothMid * 0.008) * this.spinDir,
      0,
      0,
      0.74,
      reducedMotion,
      cx,
      cy,
      0.48,
      true,
    );

    // Whisper-soft background spiral texture — fades gently into darkness beyond the focal spiral arms
    if (spiralImg) {
      const drawSize =
        maxDim * (0.94 + this.smoothBass * 0.14 + this.beatPunch * 0.07);
      const aspect = spiralImg.naturalWidth / Math.max(1, spiralImg.naturalHeight);
      const dw = drawSize * aspect;
      const dh = drawSize;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.swirlAngle * 0.32);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.085 + dyn * 0.05;
      ctx.drawImage(spiralImg, -dw * 0.5, -dh * 0.5, dw, dh);
      ctx.restore();

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-this.swirlAngle * 0.2 + Math.PI * 0.5);
      ctx.scale(-0.76 - this.smoothMid * 0.1, 0.76 + this.smoothMid * 0.1);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.05 + dyn * 0.035;
      ctx.drawImage(spiralImg, -dw * 0.5, -dh * 0.5, dw, dh);
      ctx.restore();
    }

    if (this.colorSpec.mode === 'fixed') {
      ctx.save();
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle = `hsla(${baseHue}, 88%, 46%, 0.82)`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    this.drawDarkVignette(ctx, w, h, 0.12, 0.92);

    // Two dynamically coiling & unwinding smooth counter-spiraling acoustic arms radiating from center
    const spring = this.breathPulse;
    const coilTurns =
      4.3 +
      Math.sin(this.scenePhase * 0.62) * 0.8 +
      this.morphWeights[2] * 0.65 -
      this.morphWeights[0] * 0.38 +
      spring * 0.35;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const arms = 2;
    const total = 72;
    for (let arm = 0; arm < arms; arm++) {
      const cascade = Math.max(0, this.ringCascade[arm * 2]);
      const pts: Point2D[] = [];
      const armOffset = (arm / arms) * Math.PI * 2;
      const armDir = arm % 2 === 0 ? 1 : -1;
      const spinPhase = arm === 0 ? this.orbitAngleA * 0.56 : -this.orbitAngleB * 0.48;
      for (let i = 0; i <= total; i++) {
        const frac = i / total;
        const ang = frac * Math.PI * coilTurns * armDir + spinPhase + armOffset;
        const band = sampleSmoothBand(frame.freqData, (frac * 0.75 + arm * 0.15) % 1, sens, 120);
        const shallowWave =
          Math.sin(frac * Math.PI * 3.2 - this.wavePhase * 1.25 * armDir) *
          minDim *
          (0.013 + this.smoothMid * 0.008);
        const r =
          frac * minDim * (0.35 + this.smoothBass * 0.1 + spring * 0.055 + cascade * 0.065) +
          shallowWave +
          band * minDim * 0.022;
        pts.push({
          x: cx + Math.cos(ang) * r,
          y: cy + Math.sin(ang) * r,
        });
      }
      const armHue = (baseHue + arm * 38) % 360;
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${armHue}, 95%, 64%, ${0.26 + dyn * 0.22 + cascade * 0.14})`;
      ctx.lineWidth = 5.4 + this.beatPunch * 2.6 + cascade * 2.4;
      ctx.stroke();
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(armHue + 22) % 360}, 100%, 88%, ${0.58 + dyn * 0.3 + cascade * 0.14})`;
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Liquid Chrome (Centered Glossy Mercury Pool, Calm Concentric Ripples & Shallow-Wave Crest)
   * Pure centered liquid-mercury focal with evenly spaced ripples — no off-center clutter or sparks.
   */
  private renderLiquidChrome(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const dyn = Math.min(1.42, 0.3 + this.smoothBass * 0.8 + this.beatPunch * 0.54);

    const chromeImg = textureBank.getImage('liquidChrome');
    const cellsImg = textureBank.getImage('chromeCells');

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (228 + Math.sin(this.flowTime * 0.32) * 68 + this.hueClock * 0.2 + 360) % 360
        : this.colorSpec.baseHue;

    const fbZoom =
      (this.morphWeights[2] > 0.5 ? 0.99 : 1.015 + this.smoothBass * 0.022) +
      this.zoomKick * 0.018;

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      Math.sin(this.flowTime * 0.34) * 0.007 * this.spinDir,
      0,
      0,
      0.74,
      reducedMotion,
      cx,
      cy,
      0.48,
    );

    // Translucent liquid-chrome sheen kept subtle beyond the mercury focal
    if (chromeImg) {
      const s1 =
        (minDim / 360) *
        (1.04 + Math.sin(this.flowTime * 0.44) * 0.12 + this.smoothBass * 0.16 + this.beatPunch * 0.06);
      this.drawTiledTexture(
        ctx,
        chromeImg,
        w,
        h,
        this.flowTime * 20,
        Math.sin(this.flowTime * 0.34) * 52,
        s1,
        this.swirlAngle * 0.12,
        0.085 + dyn * 0.045,
        'screen',
      );
    }

    if (cellsImg) {
      const s2 = (minDim / 230) * (1.0 + this.smoothMid * 0.14 + this.snarePunch * 0.06);
      this.drawTiledTexture(
        ctx,
        cellsImg,
        w,
        h,
        -this.flowTime * 16,
        this.flowTime * 14,
        s2,
        -this.swirlAngle * 0.12,
        0.06 + dyn * 0.04,
        'lighten',
      );
    }

    // Moody liquid metallic tinting centered on the focal point
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const tintGrad = ctx.createRadialGradient(
      cx,
      cy,
      minDim * 0.04,
      cx,
      cy,
      Math.max(w, h) * 0.62,
    );
    tintGrad.addColorStop(0, `hsla(${(baseHue + this.beatPunch * 20) % 360}, 78%, 64%, 0.92)`);
    tintGrad.addColorStop(0.45, `hsla(${(baseHue + 32) % 360}, 84%, 28%, 0.95)`);
    tintGrad.addColorStop(1, 'rgba(1, 2, 6, 0.99)');
    ctx.fillStyle = tintGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    this.drawDarkVignette(ctx, w, h, 0.14, 0.92);

    const spring = this.breathPulse;
    const crestR = minDim * (0.142 + this.smoothBass * 0.062 + spring * 0.044 + this.beatPunch * 0.028);

    // Lively, evenly spaced centered mercury ripples accelerating smoothly on bass hits
    const minSpacing = minDim * 0.125;
    const newest = this.ripples[this.ripples.length - 1];
    const hasRoom = !newest || newest.r - crestR > minSpacing;
    if (!reducedMotion && hasRoom && (this.beatPunch > 0.44 || this.ripples.length < 2) && this.ripples.length < 4) {
      this.ripples.push({
        r: crestR * 1.04,
        alpha: 0.66,
        hue: baseHue,
        cxOff: 0,
        cyOff: 0,
        wobbleSeed: this.wavePhase,
      });
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const segs = 64;
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      const step = this.stepScale;
      rp.r += (reducedMotion ? 1.0 : 2.5 + this.smoothBass * 4.8 + Math.max(0, spring) * 2.8 + this.beatPunch * 2.2) * step;
      rp.alpha *= Math.pow(0.954, step);
      if (rp.alpha < 0.02 || rp.r > Math.max(w, h) * 0.56) {
        this.ripples.splice(i, 1);
        continue;
      }

      const distFade = Math.max(0, 1 - rp.r / (Math.max(w, h) * 0.52));
      const ringPts: Point2D[] = [];
      const shallowDepth = Math.min(minDim * 0.014, rp.r * 0.035);
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const wob =
          Math.sin(ang * 4 + this.wavePhase * 1.2 + rp.wobbleSeed) * shallowDepth +
          Math.cos(ang * 3 - this.orbitAngleB * 0.6) * shallowDepth * 0.35;
        ringPts.push({
          x: cx + Math.cos(ang) * (rp.r + wob),
          y: cy + Math.sin(ang) * (rp.r + wob),
        });
      }
      traceSmoothSpline(ctx, ringPts, true);
      ctx.strokeStyle = `hsla(${rp.hue}, 92%, 78%, ${rp.alpha * distFade * 0.62})`;
      ctx.lineWidth = 2.1 + this.beatPunch * 1.2;
      ctx.stroke();
    }

    // Centered elastic circular mercury focal with morphing shallow surface waves (seamless periodic wrap)
    const crestPts: Point2D[] = [];
    const lobeMix = 0.5 + 0.5 * Math.sin(this.scenePhase * 0.58);
    const waveDepth = crestR * (0.044 + this.smoothMid * 0.025 + this.snarePunch * 0.022);
    for (let i = 0; i < segs; i++) {
      const frac = i / segs;
      const a = frac * Math.PI * 2 + this.orbitAngleA * 0.34;
      const band = samplePeriodicBand(frame.freqData, frac, sens, 110);
      const shallow =
        (Math.sin(a * 5 + this.wavePhase * 1.32) * (1 - lobeMix * 0.45) +
          Math.sin(a * 4 - this.orbitAngleB * 0.85) * (lobeMix * 0.55)) *
          waveDepth +
        band * crestR * 0.032;
      const rr = crestR + shallow;
      crestPts.push({
        x: cx + Math.cos(a) * rr,
        y: cy + Math.sin(a) * rr,
      });
    }
    traceSmoothSpline(ctx, crestPts, true);
    ctx.strokeStyle = `hsla(${(baseHue + 18) % 360}, 92%, 64%, ${0.28 + dyn * 0.22})`;
    ctx.lineWidth = 7.8 + Math.max(0, spring) * 2.5;
    ctx.stroke();

    traceSmoothSpline(ctx, crestPts, true);
    ctx.strokeStyle = `hsla(${(baseHue + 20) % 360}, 94%, 88%, ${0.58 + dyn * 0.3})`;
    ctx.lineWidth = 2.1;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Optical Vortex (Clean MilkDrop Spinning Warp Grid & Shallow-Wave Concentric Pulse Rings)
   */
  private renderOpticalVortex(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.42, 0.28 + this.smoothBass * 0.78 + this.beatPunch * 0.54);

    const warpImg = textureBank.getImage('opticalWarp');
    const ringsImg = textureBank.getImage('colorRings');

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (this.hueClock + 20) % 360
        : this.colorSpec.baseHue;

    const invertZoom = this.morphWeights[2] > 0.48;
    const fbZoom =
      (invertZoom
        ? 0.98 - this.smoothBass * 0.018
        : 1.022 + this.smoothBass * 0.03) +
      this.zoomKick * (invertZoom ? -0.02 : 0.024);

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      Math.sin(this.flowTime * 0.52) * 0.016 * this.spinDir,
      0,
      0,
      0.73,
      reducedMotion,
      cx,
      cy,
      0.48,
    );

    // Subtle nearly transparent warp texture behind the central harmonic rings
    if (warpImg) {
      const size =
        maxDim *
        (1.06 + Math.sin(this.flowTime * 0.65) * 0.08 + this.smoothBass * 0.12 + this.beatPunch * 0.06);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.swirlAngle * 0.36);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.075 + dyn * 0.045;
      ctx.drawImage(warpImg, -size * 0.5, -size * 0.5, size, size);
      ctx.restore();
    }

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    if (this.colorSpec.mode === 'cycle' && ringsImg) {
      const ringSize = maxDim * (1.06 + this.smoothMid * 0.18 + this.beatPunch * 0.06);
      ctx.translate(cx, cy);
      ctx.rotate(-this.swirlAngle * 0.28);
      ctx.globalAlpha = 0.92;
      ctx.drawImage(ringsImg, -ringSize * 0.5, -ringSize * 0.5, ringSize, ringSize);
    } else {
      const colGrad = ctx.createRadialGradient(cx, cy, minDim * 0.03, cx, cy, maxDim * 0.62);
      colGrad.addColorStop(0, `hsla(${(baseHue + 24) % 360}, 95%, 64%, 0.95)`);
      colGrad.addColorStop(0.45, `hsla(${baseHue}, 92%, 34%, 0.96)`);
      colGrad.addColorStop(1, 'rgba(2, 3, 8, 0.99)');
      ctx.fillStyle = colGrad;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    this.drawDarkVignette(ctx, w, h, 0.12, 0.93);

    // Dual counter-breathing 3D gyroscopic shallow-wave vortex rings catching staggered shockwaves
    const spring = this.breathPulse;
    const tiltBlend = this.morphWeights[1] * 0.85 + this.morphWeights[3] * 0.65;
    const lobeMix = 0.5 + 0.5 * Math.sin(this.scenePhase * 0.52);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const segs = 72;
    for (let layer = 0; layer < 2; layer++) {
      const cascade = Math.max(0, this.ringCascade[layer === 0 ? 0 : 2]);
      const pts: Point2D[] = [];
      const baseR =
        minDim *
        (layer === 0
          ? 0.215 + this.smoothBass * 0.095 + spring * 0.045 + cascade * 0.075
          : 0.115 + this.smoothMid * 0.062 - spring * 0.02 + cascade * 0.068);
      const dir = layer === 0 ? 1 : -1;
      const spinPhase = layer === 0 ? this.orbitAngleA * 0.46 : -this.orbitAngleB * 0.44;
      const lobeDepth = minDim * (0.013 + this.smoothMid * 0.018 + cascade * 0.012);

      // Smooth 3D gyroscopic precession on Stage 1 / Stage 3 without ever clipping or kinking
      const roll = layer === 0 ? this.orbitAngleA * 0.28 : -this.orbitAngleB * 0.32 + 1.1;
      const tiltY = 1 - tiltBlend * (0.34 + Math.sin(this.scenePhase * 0.6 + layer * 1.7) * 0.12);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(roll * tiltBlend);
      ctx.scale(1, Math.max(0.42, tiltY));

      for (let i = 0; i < segs; i++) {
        const frac = i / segs;
        const ang = frac * Math.PI * 2 + spinPhase;
        const band = samplePeriodicBand(frame.freqData, frac, sens, 120, layer * 0.25);
        const shallowWave =
          (Math.sin(frac * Math.PI * 2 * 4 + this.wavePhase * 1.38 * dir) * (1 - lobeMix * 0.45) +
            Math.sin(frac * Math.PI * 2 * 5 - this.wavePhase * 1.12 * dir) * (lobeMix * 0.55)) *
          lobeDepth;
        const r = baseR + shallowWave + band * minDim * 0.038;
        pts.push({
          x: Math.cos(ang) * r,
          y: Math.sin(ang) * r,
        });
      }
      const hue = (baseHue + layer * 44) % 360;
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 95%, 58%, ${0.26 + dyn * 0.22 + cascade * 0.14})`;
      ctx.lineWidth = (layer === 0 ? 7.2 + this.beatPunch * 3.2 : 5.0) + cascade * 2.6;
      ctx.stroke();
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 100%, 88%, ${0.6 + dyn * 0.3 + cascade * 0.15})`;
      ctx.lineWidth = layer === 0 ? 2.0 : 1.5;
      ctx.stroke();

      ctx.restore();
    }
    ctx.restore();
  }

  /**
   * Escher Cubes (Clean Centered Isometric 3D Cube Hall & Breathing Geometric Rings)
   * Centered luminous core with 4 clean nested geometric frames — no crossing spoke clutter or sparks.
   */
  private renderEscherCubes(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.44, 0.3 + this.smoothBass * 0.8 + this.beatPunch * 0.54);

    const cubesImg = textureBank.getImage('escherCubes');
    const pyramidImg = textureBank.getImage('escherPyramids');

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (208 + Math.sin(this.flowTime * 0.3) * 62 + this.hueClock * 0.2 + 360) % 360
        : this.colorSpec.baseHue;

    const pullIn = this.morphWeights[3] > 0.48;
    const fbZoom =
      (pullIn ? 0.985 : 1.02 + this.smoothBass * 0.028) +
      this.zoomKick * (pullIn ? -0.016 : 0.024);

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      Math.sin(this.flowTime * 0.32) * 0.008 * this.spinDir,
      0,
      0,
      0.73,
      reducedMotion,
      cx,
      cy,
      0.48,
      true,
    );

    // Whisper-soft isometric cube & pyramid background textures with smooth continuous zoom (no wrap snap)
    if (cubesImg) {
      const zoomCycle = 1.08 + Math.sin(this.flowTime * 0.42) * 0.24;
      const scale = (minDim / 240) * (zoomCycle + this.smoothBass * 0.14 + this.beatPunch * 0.06);
      this.drawTiledTexture(
        ctx,
        cubesImg,
        w,
        h,
        this.flowTime * 16,
        this.flowTime * 11,
        scale,
        Math.sin(this.flowTime * 0.24) * 0.2,
        0.08 + dyn * 0.045,
        'screen',
      );
    }

    if (pyramidImg) {
      const scale2 = (minDim / 280) * (1.18 + this.smoothMid * 0.12 + this.snarePunch * 0.06);
      this.drawTiledTexture(
        ctx,
        pyramidImg,
        w,
        h,
        -this.flowTime * 12,
        -this.flowTime * 14,
        scale2,
        -Math.sin(this.flowTime * 0.22) * 0.16,
        0.05 + this.smoothMid * 0.035,
        'lighten',
      );
    }

    // Deep atmospheric jewel spotlight centered cleanly
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const spotGrad = ctx.createRadialGradient(
      cx,
      cy,
      minDim * 0.04,
      cx,
      cy,
      maxDim * 0.58,
    );
    spotGrad.addColorStop(0, `hsla(${(baseHue + 18) % 360}, 90%, 66%, 0.94)`);
    spotGrad.addColorStop(0.42, `hsla(${baseHue}, 88%, 26%, 0.96)`);
    spotGrad.addColorStop(1, 'rgba(1, 2, 6, 0.99)');
    ctx.fillStyle = spotGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    this.drawDarkVignette(ctx, w, h, 0.12, 0.93);

    // Clean nested isometric hexagon frames with staggered 4-ring shockwave cascade & 3D tilt breathing
    const spring = this.breathPulse;
    const tiltBlend = this.morphWeights[1] * 0.72 + this.morphWeights[3] * 0.58;
    const tiltY = Math.max(0.56, 1 - tiltBlend * (0.28 + Math.sin(this.scenePhase * 0.55) * 0.09));
    const tiltRoll = Math.sin(this.scenePhase * 0.42) * 0.34 * tiltBlend;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tiltRoll);
    ctx.scale(1, tiltY);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    const sides = 6;
    const ringCount = 4;

    for (let ring = 0; ring < ringCount; ring++) {
      const cascade = Math.max(0, this.ringCascade[ring]);
      const band = sampleSmoothBand(frame.freqData, ring * 0.22, sens, 120);
      const r =
        minDim *
        (0.105 +
          ring * 0.102 +
          this.smoothBass * 0.052 +
          spring * (0.036 - ring * 0.005) +
          cascade * 0.068 +
          band * 0.038);
      const rot =
        (ring % 2 === 0 ? this.orbitAngleA * 0.3 : -this.orbitAngleB * 0.24) +
        (ring * Math.PI) / sides;
      const hue = (baseHue + ring * 28) % 360;

      ctx.beginPath();
      for (let side = 0; side <= sides; side++) {
        const ang = rot + (side / sides) * Math.PI * 2;
        const px = Math.cos(ang) * r;
        const py = Math.sin(ang) * r;
        if (side === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      ctx.strokeStyle = `hsla(${hue}, 94%, 56%, ${0.22 + dyn * 0.18 + cascade * 0.16})`;
      ctx.lineWidth = 6.8 + this.beatPunch * 2.4 + cascade * 3.0;
      ctx.stroke();

      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 100%, 88%, ${0.58 + dyn * 0.28 + cascade * 0.18})`;
      ctx.lineWidth = 1.9;
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Cosmic Eye (Living 3D Animated Eyeball)
   * Pure pitch-black backdrop with a realistic 3D shaded eyeball that smoothly looks around
   * Cosmic Eye (Glowing Circular Cosmic Iris, Electric Plasma Tendrils, Galaxy Pupil & Neon Waveform Rings)
   * Matches the signature Cosmic Eye artwork while dynamically cycling or locking to any user color preset.
   */
  private renderCosmicEye(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const bass = Math.min(1.45, this.smoothBass * sens);
    const mid = Math.min(1.45, this.smoothMid * sens);
    const treble = Math.min(1.45, this.smoothTreble * sens);
    const kick = this.beatPunch;
    const snare = this.snarePunch;
    const spring = Math.max(-0.1, this.breathPulse);
    const bassSurge = Math.max(0, this.bcRel[0] - 1.04);
    const dyn = Math.min(1.5, 0.35 + bass * 0.72 + kick * 0.45 + Math.max(0, spring) * 0.35);

    // Pure pitch-black space background
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Color system: in Auto ('cycle') mode, anchored around electric cyan + vivid violet/indigo cycling smoothly;
    // in fixed/custom color mode, locks strictly to the user's chosen hue with harmonious tonal depth.
    const isFixed = this.colorSpec.mode !== 'cycle';
    const primaryHue = isFixed
      ? this.colorSpec.baseHue
      : (192 + Math.sin(this.hueClock * (Math.PI / 180) * 0.65) * 42 + this.hueClock * 0.18 + 360) % 360;
    const secondaryHue = isFixed
      ? (this.colorSpec.baseHue + 28) % 360
      : (primaryHue + 64) % 360;
    const coreTintHue = isFixed
      ? (this.colorSpec.baseHue - 12 + 360) % 360
      : (primaryHue - 8 + 360) % 360;

    // Proportional geometry matching the Cosmic Eye framing
    const irisR = minDim * (0.278 + bass * 0.018 + Math.max(0, spring) * 0.016 + kick * 0.01);
    const pupilR = irisR * (0.435 + bass * 0.055 + kick * 0.045 + Math.max(0, spring) * 0.04);
    const tFlow = reducedMotion ? this.flowTime * 0.25 : this.flowTime;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1. Subtle deep-space stardust glinting between the outer neon rings
    const dustRot = tFlow * 0.035;
    for (let i = 0; i < this.cosmicRingDust.length; i++) {
      const d = this.cosmicRingDust[i];
      const ang = d.ang + dustRot * (i % 2 === 0 ? 1 : -0.6);
      const r = irisR * d.dist;
      const sx = cx + Math.cos(ang) * r;
      const sy = cy + Math.sin(ang) * r;
      if (sx < 0 || sx > w || sy < 0 || sy > h) continue;
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(tFlow * 2.4 + d.twinkle));
      const a = tw * (0.28 + treble * 0.35);
      const hDust = i % 3 === 0 ? secondaryHue : primaryHue;
      ctx.fillStyle = `hsla(${hDust}, 78%, 84%, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, d.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Concentric Neon Rings & Interlaced Audio Waveform Rings (4 layered families around the iris)
    const drawNeonPath = (
      pts: Point2D[],
      hue: number,
      glowW: number,
      bodyW: number,
      coreW: number,
      intensity: number,
    ) => {
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 100%, 56%, ${(0.16 * intensity).toFixed(3)})`;
      ctx.lineWidth = glowW;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 98%, 64%, ${(0.64 * intensity).toFixed(3)})`;
      ctx.lineWidth = bodyW;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(hue + 8) % 360}, 100%, 92%, ${(0.88 * intensity).toFixed(3)})`;
      ctx.lineWidth = coreW;
      ctx.stroke();
    };

    const drawNeonCircle = (
      radius: number,
      hue: number,
      glowW: number,
      bodyW: number,
      coreW: number,
      intensity: number,
    ) => {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${hue}, 100%, 54%, ${(0.16 * intensity).toFixed(3)})`;
      ctx.lineWidth = glowW;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${hue}, 96%, 62%, ${(0.62 * intensity).toFixed(3)})`;
      ctx.lineWidth = bodyW;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = `hsla(${(hue + 10) % 360}, 100%, 92%, ${(0.84 * intensity).toFixed(3)})`;
      ctx.lineWidth = coreW;
      ctx.stroke();
    };

    const ringSegs = 96;
    const cascade0 = Math.max(0, this.ringCascade[0]);
    const cascade1 = Math.max(0, this.ringCascade[1]);
    const cascade2 = Math.max(0, this.ringCascade[2]);
    const cascade3 = Math.max(0, this.ringCascade[3]);

    // Inner circular frame rings tightly embracing the cosmic iris
    drawNeonCircle(irisR * (1.22 + cascade0 * 0.03), primaryHue, 9, 2.8, 1.0, 0.85 + dyn * 0.25);
    drawNeonCircle(irisR * (1.30 + cascade0 * 0.035), secondaryHue, 8, 2.3, 0.9, 0.78 + dyn * 0.22);

    // Inner interlaced dual waveform rings (4-lobe cardinal diamond crests + 6-lobe harmonic weave)
    const innerWaveR = irisR * (1.46 + cascade1 * 0.045);
    const innerAmp = irisR * (0.068 + bass * 0.055 + kick * 0.042 + bassSurge * 0.025);
    for (let layer = 0; layer < 2; layer++) {
      const pts: Point2D[] = [];
      const phase = layer === 0 ? tFlow * 0.55 : -tFlow * 0.45 + Math.PI / 4;
      const lobes = layer === 0 ? 4 : 8;
      for (let i = 0; i < ringSegs; i++) {
        const frac = i / ringSegs;
        const ang = frac * Math.PI * 2;
        const band = samplePeriodicBand(frame.freqData, frac, sens, 120, layer * 0.25);
        // Crisp cardinal 4-point crest accent (top/bottom/left/right peaks matching cosmic-eye.jpeg)
        const crest = Math.cos(ang * 4) * (layer === 0 ? 0.65 : -0.35);
        const harmonic = Math.sin(ang * lobes + phase) * 0.48;
        const r = innerWaveR + (crest + harmonic) * innerAmp + band * irisR * 0.055;
        pts.push({ x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r });
      }
      drawNeonPath(
        pts,
        layer === 0 ? primaryHue : secondaryHue,
        11,
        3.2,
        1.15,
        0.88 + dyn * 0.25,
      );
    }

    // Mid-outer clean concentric circle rails
    drawNeonCircle(irisR * (1.64 + cascade1 * 0.04), secondaryHue, 10, 2.9, 1.05, 0.86 + dyn * 0.24);
    drawNeonCircle(irisR * (1.76 + cascade2 * 0.045), primaryHue, 11, 3.2, 1.15, 0.92 + dyn * 0.25);

    // Outer undulating twin-strand neon waveform ring (high-energy spectral waves)
    const outerWaveR = irisR * (1.96 + cascade2 * 0.055);
    const outerAmp = irisR * (0.072 + mid * 0.055 + bass * 0.045 + snare * 0.038);
    for (let layer = 0; layer < 2; layer++) {
      const pts: Point2D[] = [];
      const phase = layer === 0 ? -tFlow * 0.68 : tFlow * 0.52 + 0.7;
      for (let i = 0; i < ringSegs; i++) {
        const frac = i / ringSegs;
        const ang = frac * Math.PI * 2;
        const band = samplePeriodicBand(frame.freqData, frac, sens, 130, 0.15 + layer * 0.35);
        const wave =
          Math.cos(ang * 4 + (layer === 0 ? 0 : Math.PI / 4)) * 0.58 +
          Math.sin(ang * 6 + phase) * 0.42;
        const r = outerWaveR + wave * outerAmp + band * irisR * 0.065;
        pts.push({ x: cx + Math.cos(ang) * r, y: cy + Math.sin(ang) * r });
      }
      drawNeonPath(
        pts,
        layer === 0 ? primaryHue : (primaryHue + 28) % 360,
        12,
        3.5,
        1.2,
        0.92 + dyn * 0.25,
      );
    }

    // Outermost framing neon circles (cyan companion + bold secondary outer perimeter ring)
    drawNeonCircle(irisR * (2.12 + cascade3 * 0.05), primaryHue, 11, 3.1, 1.1, 0.86 + dyn * 0.22);
    drawNeonCircle(irisR * (2.34 + cascade3 * 0.055), secondaryHue, 12, 3.3, 1.1, 0.84 + dyn * 0.24);

    ctx.restore();

    // 3. The Luminous Circular Cosmic Iris (clipped cleanly to irisR)
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
    ctx.clip();

    // Deep luminous cosmic iris backing (velvet obsidian-blue/theme depth so glowing plasma fibers pop)
    const irisBg = ctx.createRadialGradient(cx, cy, pupilR * 0.85, cx, cy, irisR);
    irisBg.addColorStop(0, '#02030a');
    irisBg.addColorStop(0.42, `hsla(${secondaryHue}, 74%, 14%, 1)`);
    irisBg.addColorStop(0.78, `hsla(${primaryHue}, 82%, 18%, 1)`);
    irisBg.addColorStop(0.95, `hsla(${primaryHue}, 92%, 28%, 1)`);
    irisBg.addColorStop(1, `hsla(${primaryHue}, 95%, 42%, 1)`);
    ctx.fillStyle = irisBg;
    ctx.fillRect(cx - irisR - 2, cy - irisR - 2, irisR * 2 + 4, irisR * 2 + 4);

    // 108 Intertwined Swirling Bioluminescent Electric Plasma Iris Tendrils
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const irisSpin = tFlow * 0.045;
    const pulseWave = tFlow * 2.8;

    for (let i = 0; i < this.cosmicTendrils.length; i++) {
      const td = this.cosmicTendrils[i];
      const frac = ((td.baseAng / (Math.PI * 2)) % 1 + 1) % 1;
      const band = samplePeriodicBand(frame.freqData, frac, sens, 120, td.layer * 0.25);

      const startAng = td.baseAng + irisSpin * (td.layer === 0 ? -0.7 : 1.0);
      const r0 = pupilR * 0.94;
      const r1 = irisR * 0.99;
      const span = r1 - r0;

      // Smooth organic neural/plasma curl along 5 control points from pupil to outer limbal ring
      const pts: Point2D[] = [];
      const steps = 6;
      const liveCurl = td.curlAmp * (0.85 + mid * 0.32 + band * 0.25);
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const r = r0 + span * u;
        const wiggle =
          Math.sin(u * Math.PI * td.curlFreq + td.phase + tFlow * (td.layer === 0 ? 1.15 : 1.55)) *
            liveCurl *
            Math.sin(u * Math.PI) +
          Math.sin(u * Math.PI * 2.6 - pulseWave + td.phase) * 0.045 * (0.4 + treble * 0.6) * u;
        const a = startAng + wiggle + td.forkOffset * u * u;
        pts.push({
          x: cx + Math.cos(a) * r,
          y: cy + Math.sin(a) * r,
        });
      }

      const tendrilHue =
        td.layer === 0
          ? (secondaryHue + Math.sin(td.phase) * 14 + 360) % 360
          : (primaryHue + Math.cos(td.phase) * 12 + 360) % 360;
      const energyBoost = 0.55 + band * 0.55 + kick * 0.28;

      // Soft plasma sheath
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${tendrilHue}, 96%, ${td.layer === 0 ? 58 : 66}%, ${Math.min(0.62, (td.layer === 0 ? 0.24 : 0.34) * energyBoost).toFixed(3)})`;
      ctx.lineWidth = (td.layer === 0 ? 3.2 : 2.6) * td.weight;
      ctx.stroke();

      // Razor-crisp bright filament core
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(tendrilHue + 10) % 360}, 100%, ${td.layer === 0 ? 82 : 91}%, ${Math.min(0.92, (td.layer === 0 ? 0.44 : 0.62) * energyBoost).toFixed(3)})`;
      ctx.lineWidth = (td.layer === 0 ? 1.05 : 1.15) * td.weight;
      ctx.stroke();
    }

    // Subtle glowing radial energy halo right around the pupil edge (collarette)
    const collarette = ctx.createRadialGradient(cx, cy, pupilR * 0.9, cx, cy, pupilR * 1.48);
    collarette.addColorStop(0, `hsla(${coreTintHue}, 100%, 78%, ${(0.34 + bass * 0.24 + kick * 0.2).toFixed(3)})`);
    collarette.addColorStop(0.45, `hsla(${primaryHue}, 96%, 56%, ${(0.14 + mid * 0.1).toFixed(3)})`);
    collarette.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = collarette;
    ctx.beginPath();
    ctx.arc(cx, cy, pupilR * 1.48, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore(); // end iris tendrils lighter pass
    ctx.restore(); // end iris clip

    // 4. Razor-Bright Glowing Limbal Ring framing the Cosmic Iris (iconic signature rim from cosmic-eye.jpeg)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawNeonCircle(irisR, primaryHue, 14 + bass * 6, 4.2 + kick * 1.8, 1.6, 1.0 + kick * 0.2);
    ctx.restore();

    // 5. The Deep-Space Galaxy Pupil (miniature cosmic nebula, swirling stars, and 1:30-o'clock starburst glint!)
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, pupilR, 0, Math.PI * 2);
    ctx.clip();

    // Deep pitch-black cosmic void inside the pupil
    const pupilVoid = ctx.createRadialGradient(cx, cy, pupilR * 0.1, cx, cy, pupilR);
    pupilVoid.addColorStop(0, '#03030a');
    pupilVoid.addColorStop(0.68, '#020208');
    pupilVoid.addColorStop(1, '#000003');
    ctx.fillStyle = pupilVoid;
    ctx.fillRect(cx - pupilR - 2, cy - pupilR - 2, pupilR * 2 + 4, pupilR * 2 + 4);

    // Miniature diagonal spiral nebula galaxy cloud swirling slowly inside the pupil
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.translate(cx, cy);
    const galRot = -0.62 + tFlow * 0.08;
    ctx.rotate(galRot);

    const nebHueA = isFixed ? (this.colorSpec.baseHue + 18) % 360 : (secondaryHue + 24) % 360;
    const nebHueB = isFixed ? (this.colorSpec.baseHue - 14 + 360) % 360 : (primaryHue + 12) % 360;
    const nebAlpha = 0.24 + mid * 0.18 + kick * 0.12;

    // Two offset diagonal nebula clouds with dark dust rift between them (just like cosmic-eye.jpeg!)
    const cloud1 = ctx.createRadialGradient(-pupilR * 0.18, -pupilR * 0.06, 0, -pupilR * 0.14, -pupilR * 0.04, pupilR * 0.68);
    cloud1.addColorStop(0, `hsla(${nebHueA}, 82%, 74%, ${(nebAlpha * 1.1).toFixed(3)})`);
    cloud1.addColorStop(0.42, `hsla(${nebHueA}, 76%, 46%, ${(nebAlpha * 0.62).toFixed(3)})`);
    cloud1.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = cloud1;
    ctx.beginPath();
    ctx.ellipse(-pupilR * 0.12, -pupilR * 0.04, pupilR * 0.72, pupilR * 0.34, 0.2, 0, Math.PI * 2);
    ctx.fill();

    const cloud2 = ctx.createRadialGradient(pupilR * 0.24, pupilR * 0.12, 0, pupilR * 0.2, pupilR * 0.1, pupilR * 0.58);
    cloud2.addColorStop(0, `hsla(${nebHueB}, 85%, 72%, ${(nebAlpha * 0.92).toFixed(3)})`);
    cloud2.addColorStop(0.45, `hsla(${secondaryHue}, 72%, 40%, ${(nebAlpha * 0.48).toFixed(3)})`);
    cloud2.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = cloud2;
    ctx.beginPath();
    ctx.ellipse(pupilR * 0.2, pupilR * 0.12, pupilR * 0.62, pupilR * 0.32, -0.25, 0, Math.PI * 2);
    ctx.fill();

    // Subtle dark galactic core dust pocket at center-left of the pupil
    ctx.globalCompositeOperation = 'source-over';
    const darkCore = ctx.createRadialGradient(-pupilR * 0.06, pupilR * 0.08, 0, -pupilR * 0.06, pupilR * 0.08, pupilR * 0.32);
    darkCore.addColorStop(0, 'rgba(0, 0, 4, 0.84)');
    darkCore.addColorStop(0.6, 'rgba(0, 0, 4, 0.35)');
    darkCore.addColorStop(1, 'rgba(0, 0, 4, 0)');
    ctx.fillStyle = darkCore;
    ctx.beginPath();
    ctx.arc(-pupilR * 0.06, pupilR * 0.08, pupilR * 0.32, 0, Math.PI * 2);
    ctx.fill();

    // 64 Crisp Miniature Galaxy Stars twinkling inside the pupil
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.cosmicPupilStars.length; i++) {
      const st = this.cosmicPupilStars[i];
      const r = st.dist * pupilR;
      const sx = Math.cos(st.ang) * r;
      const sy = Math.sin(st.ang) * r;
      const tw = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(tFlow * 3.1 + st.twinkle));
      const a = Math.min(1, tw * (0.68 + treble * 0.42));
      const stHue = st.temp < 0.35 ? primaryHue : st.temp < 0.72 ? 210 : 42;
      const stSat = st.temp < 0.35 ? 65 : st.temp < 0.72 ? 15 : 70;
      ctx.fillStyle = `hsla(${stHue}, ${stSat}%, 94%, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, st.size * (0.85 + treble * 0.25), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore(); // end rotated galaxy pupil

    // Soft velvety shadow right along the inner pupil rim so the galaxy feels recessed inside the iris
    const pupilRim = ctx.createRadialGradient(cx, cy, pupilR * 0.74, cx, cy, pupilR);
    pupilRim.addColorStop(0, 'rgba(0, 0, 0, 0)');
    pupilRim.addColorStop(0.75, 'rgba(0, 0, 0, 0.45)');
    pupilRim.addColorStop(1, 'rgba(0, 0, 0, 0.92)');
    ctx.fillStyle = pupilRim;
    ctx.fillRect(cx - pupilR - 2, cy - pupilR - 2, pupilR * 2 + 4, pupilR * 2 + 4);

    ctx.restore(); // end pupil clip

    // 6. Signature Radiant 4-Point Diamond Starburst Catchlight (at ~1:30 o'clock on the upper-right pupil edge)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const glintX = cx + pupilR * 0.48;
    const glintY = cy - pupilR * 0.5;
    const glintPulse = 1 + kick * 0.45 + snare * 0.35 + treble * 0.25;
    const glintHaloR = pupilR * (0.38 + kick * 0.12);

    const glintHalo = ctx.createRadialGradient(glintX, glintY, 0, glintX, glintY, glintHaloR);
    glintHalo.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
    glintHalo.addColorStop(0.22, `hsla(${primaryHue}, 90%, 84%, 0.65)`);
    glintHalo.addColorStop(0.55, `hsla(${primaryHue}, 92%, 58%, 0.2)`);
    glintHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glintHalo;
    ctx.beginPath();
    ctx.arc(glintX, glintY, glintHaloR, 0, Math.PI * 2);
    ctx.fill();

    // Razor-sharp 4-point diamond starburst flare
    const spikeV = pupilR * 0.42 * glintPulse;
    const spikeH = pupilR * 0.36 * glintPulse;
    const spikeW = Math.max(1.8, pupilR * 0.045);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    ctx.beginPath();
    ctx.moveTo(glintX, glintY - spikeV);
    ctx.quadraticCurveTo(glintX + spikeW * 0.45, glintY - spikeW * 0.45, glintX + spikeH, glintY);
    ctx.quadraticCurveTo(glintX + spikeW * 0.45, glintY + spikeW * 0.45, glintX, glintY + spikeV);
    ctx.quadraticCurveTo(glintX - spikeW * 0.45, glintY + spikeW * 0.45, glintX - spikeH, glintY);
    ctx.quadraticCurveTo(glintX - spikeW * 0.45, glintY - spikeW * 0.45, glintX, glintY - spikeV);
    ctx.closePath();
    ctx.fill();

    // Bright diamond-white pinpoint core
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(glintX, glintY, Math.max(2.2, pupilR * 0.068), 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}
