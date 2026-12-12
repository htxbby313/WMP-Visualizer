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
  x: number;
  y: number;
  z: number;
  curve: number;
  hueOffset: number;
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
  private smoothBars: number[] = new Array(48).fill(0);
  private orbs: AmbienceOrb[] = [];
  private ripples: Ripple[] = [];
  private stars: FluidStar[] = [];
  private tunnelStars: FluidStar[] = [];
  private vortexParticles: VortexParticle[] = [];
  private sparks: SparkParticle[] = [];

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

  // Dual-speed audio envelopes: fast punch for hits + smooth inertia for organic flow
  private smoothBass = 0;
  private smoothMid = 0;
  private smoothTreble = 0;
  private smoothBeat = 0;
  private beatPunch = 0;
  private snarePunch = 0;
  private prevRawMid = 0;
  private prevRawBeat = 0;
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

  // Elastic spring beat physics & radial shockwave cascade (smooth dynamic energy without glitches)
  private breathPulse = 0;
  private breathVel = 0;
  private ringCascade: [number, number, number, number] = [0, 0, 0, 0];
  private wavePhase = 0; // monotonically integrated wave travel phase (accelerates smoothly on beats)
  private orbitAngleA = 0; // bass/kick-driven smooth orbital accumulator
  private orbitAngleB = 0; // mid/snare-driven counter-orbital accumulator
  private earthSpin = 0; // smooth integrated Earth longitude spin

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
    this.feedbackCtx = this.feedbackCanvas.getContext('2d');

    this.plasmaCanvas = document.createElement('canvas');
    this.plasmaCanvas.width = 144;
    this.plasmaCanvas.height = 84;
    this.plasmaCtx = this.plasmaCanvas.getContext('2d');
    if (this.plasmaCtx) {
      this.plasmaImageData = this.plasmaCtx.createImageData(144, 84);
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

    for (let i = 0; i < 160; i++) {
      this.stars.push({
        x: (Math.random() - 0.5) * 2.2,
        y: (Math.random() - 0.5) * 2.2,
        z: Math.random() * 0.95 + 0.05,
        curve: (Math.random() - 0.5) * 0.9,
        hueOffset: Math.random() * 90 - 45,
      });
    }

    for (let i = 0; i < 240; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 0.24 + Math.random() * 1.08;
      this.tunnelStars.push({
        x: Math.cos(ang) * rad,
        y: Math.sin(ang) * rad,
        z: Math.random() * 0.96 + 0.04,
        curve: (Math.random() - 0.5) * 1.2,
        hueOffset: Math.random() * 120 - 60,
      });
    }

    for (let i = 0; i < 260; i++) {
      this.vortexParticles.push(this.spawnFlowParticle(true));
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
    const dt = reducedMotion ? 0.35 : 1;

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
      sp.vx *= sp.drag;
      sp.vy *= sp.drag;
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
    this.smoothBars.fill(0);
    this.ripples = [];
    this.sparks = [];
    this.sceneAge = 0;
    this.breathPulse = 0;
    this.breathVel = 0;
    this.ringCascade = [0, 0, 0, 0];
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
  ): void {
    const sens = Math.max(0.4, Math.min(2.2, sensitivity));
    this.colorSpec = colorSpec;
    const palette = colorSpec.palette;

    const rawBass = Math.min(1.5, frame.bass * sens);
    const rawMid = Math.min(1.5, frame.mid * sens);
    const rawTreble = Math.min(1.5, frame.treble * sens);
    const rawBeat = Math.min(1.5, frame.beat * sens);

    // Fast-attack / smooth-release envelopes so drums PUNCH instead of getting blurred out
    this.smoothBass =
      rawBass > this.smoothBass
        ? this.smoothBass * 0.45 + rawBass * 0.55
        : this.smoothBass * 0.87 + rawBass * 0.13;
    this.smoothMid =
      rawMid > this.smoothMid
        ? this.smoothMid * 0.52 + rawMid * 0.48
        : this.smoothMid * 0.88 + rawMid * 0.12;
    this.smoothTreble =
      rawTreble > this.smoothTreble
        ? this.smoothTreble * 0.48 + rawTreble * 0.52
        : this.smoothTreble * 0.86 + rawTreble * 0.14;
    this.smoothBeat =
      rawBeat > this.smoothBeat
        ? this.smoothBeat * 0.35 + rawBeat * 0.65
        : this.smoothBeat * 0.84 + rawBeat * 0.16;

    // Detect kick & snare transients responsively across both chill and high-energy tracks
    const beatJump = rawBeat - this.prevRawBeat;
    const midJump = rawMid - this.prevRawMid;
    this.prevRawBeat = rawBeat;
    this.prevRawMid = rawMid;

    if (beatJump > 0.11 && rawBeat > 0.28) {
      this.beatPunch = Math.min(1.4, Math.max(this.beatPunch, rawBeat * 1.18 + beatJump * 0.9));
      this.zoomKick = Math.min(1.15, this.zoomKick + 0.58);
    } else {
      this.beatPunch *= 0.85;
      this.zoomKick *= 0.83;
    }

    if (midJump > 0.08 && rawMid > 0.24) {
      this.snarePunch = Math.min(1.3, Math.max(this.snarePunch, rawMid * 0.98 + midJump * 1.65));
    } else {
      this.snarePunch *= 0.85;
    }

    // Elastic spring beat oscillator: crisp expand -> gentle overshoot -> smooth settle
    const springTarget = reducedMotion ? this.smoothBass * 0.25 : this.smoothBass * 0.68 + this.beatPunch * 0.92;
    const springForce = (springTarget - this.breathPulse) * 0.25;
    this.breathVel = (this.breathVel + springForce) * 0.76;
    this.breathPulse = Math.max(-0.22, Math.min(1.65, this.breathPulse + this.breathVel));

    // 4-tap radial shockwave delay line so beat energy ripples outward from focal -> ring 1 -> ring 2 -> ring 3
    this.ringCascade[3] += (this.ringCascade[2] - this.ringCascade[3]) * 0.26;
    this.ringCascade[2] += (this.ringCascade[1] - this.ringCascade[2]) * 0.31;
    this.ringCascade[1] += (this.ringCascade[0] - this.ringCascade[1]) * 0.38;
    this.ringCascade[0] += (this.breathPulse - this.ringCascade[0]) * 0.52;

    // Livelier Evolving Choreography Clock: fluidly shifts between 4 distinct movement personalities
    this.sceneAge += 1;
    this.spinFlipCooldown = Math.max(0, this.spinFlipCooldown - 1);
    const heavyDrop = this.beatPunch > 0.66 && this.spinFlipCooldown === 0;
    if (!reducedMotion && heavyDrop && this.sceneAge > 110) {
      this.spinDirTarget *= -1;
      this.spinFlipCooldown = 115;
      if (this.colorSpec.mode === 'cycle') {
        this.hueClock = (this.hueClock + 44) % 360;
      }
    }

    const shouldAdvanceStage =
      !reducedMotion && (this.sceneAge > 290 || (this.sceneAge > 155 && this.beatPunch > 0.7));
    if (shouldAdvanceStage) {
      this.sceneStage = (this.sceneStage + 1) % 4;
      this.sceneAge = 0;
      const foldsChoices = [3, 5, 4, 6, 5];
      this.symmetryTarget = foldsChoices[(this.sceneStage + Math.floor(this.flowTime)) % foldsChoices.length];
      if (this.colorSpec.mode === 'cycle') {
        this.hueClock = (this.hueClock + 54) % 360;
      }
    }

    // Smooth crossfade weights for each of the 4 choreography stages
    for (let s = 0; s < 4; s++) {
      const target = s === this.sceneStage ? 1 : 0;
      this.morphWeights[s] += (target - this.morphWeights[s]) * 0.036;
    }
    this.symmetrySmooth += (this.symmetryTarget - this.symmetrySmooth) * 0.035;
    this.spinDir += (this.spinDirTarget - this.spinDir) * 0.05;

    // Keep focal point anchored cleanly at screen center (no sweeping/wandering)
    this.focalX = 0;
    this.focalY = 0;

    // Expressive non-linear swirl momentum & integrated dynamic wave/orbit clocks (zero phase jumps)
    const targetSwirl = reducedMotion
      ? 0.0025
      : this.spinDir *
        (0.012 +
          Math.sin(this.flowTime * 0.62) * 0.015 +
          this.smoothBass * 0.034 +
          this.beatPunch * 0.032);
    this.swirlVelocity = this.swirlVelocity * 0.85 + targetSwirl * 0.15;
    this.swirlAngle += this.swirlVelocity;
    this.flowTime += reducedMotion
      ? 0.004
      : 0.016 + this.smoothBass * 0.028 + this.smoothMid * 0.015 + this.beatPunch * 0.02;
    this.wavePhase += reducedMotion
      ? 0.006
      : 0.02 + this.smoothBass * 0.036 + this.smoothMid * 0.024 + this.beatPunch * 0.042;
    this.orbitAngleA += reducedMotion
      ? 0.003
      : this.spinDir * (0.01 + this.smoothBass * 0.024 + this.beatPunch * 0.028);
    this.orbitAngleB += reducedMotion
      ? -0.002
      : -this.spinDir * (0.008 + this.smoothMid * 0.022 + this.snarePunch * 0.026);
    this.earthSpin = (this.earthSpin + (reducedMotion ? 0.00025 : 0.0009 + this.smoothBass * 0.0014 + this.beatPunch * 0.0012)) % 1;
    this.scenePhase += reducedMotion ? 0.003 : 0.014 + this.smoothMid * 0.018;
    this.hueClock =
      (this.hueClock + (reducedMotion ? 0.04 : 0.25 + this.smoothMid * 0.65 + this.beatPunch * 0.78)) % 360;

    switch (mode) {
      case 'alchemy':
        this.renderAlchemy(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'milkdrop-vortex':
        this.renderMilkdropVortex(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'starfield-tunnel':
        this.renderStarfieldTunnel(ctx, width, height, frame, sens, reducedMotion);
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
      case 'electric-nebula':
        this.renderElectricNebula(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'planet-earth':
        this.renderPlanetEarth(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'fractal-spiral':
        this.renderFractalSpiral(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'liquid-chrome':
        this.renderLiquidChrome(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'optical-vortex':
        this.renderOpticalVortex(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'escher-cubes':
        this.renderEscherCubes(ctx, width, height, frame, sens, reducedMotion);
        break;
      case 'plenoptic':
        this.renderPlenoptic(ctx, width, height, frame, sens, reducedMotion);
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
  ): void {
    if (this.feedbackCanvas.width !== w || this.feedbackCanvas.height !== h) {
      this.feedbackCanvas.width = w;
      this.feedbackCanvas.height = h;
    }
    const fb = this.feedbackCtx;
    if (fb) {
      fb.clearRect(0, 0, w, h);
      fb.drawImage(ctx.canvas, 0, 0, w, h);
    }

    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);
    if (fb && !reducedMotion) {
      ctx.globalAlpha = alpha;
      ctx.imageSmoothingEnabled = true;
      ctx.translate(originX + driftX, originY + driftY);
      ctx.rotate(rot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(this.feedbackCanvas, -originX, -originY, w, h);
    }
    ctx.restore();

    // Gently dissolve outer feedback trails beyond the focal so the background stays an understated whisper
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

    this.applyLiquidFeedback(ctx, w, h, baseZoom, rot, 0, 0, 0.77, reducedMotion, cx, cy, 0.46);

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
    this.applyLiquidFeedback(ctx, w, h, zoom, swirl, 0, 0, 0.75, reducedMotion, cx, cy, 0.48);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const speedMult = reducedMotion ? 0.25 : 1.05 + this.smoothBass * 2.3 + Math.max(0, this.breathPulse) * 1.45;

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
      p.life += 1;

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
   * MilkDrop: Starfield Tunnel (Smooth Centered Wormhole & Shallow-Wave Conduit Rings)
   * Evenly spaced concentric tunnel rings with gentle shallow waves flowing cleanly from center.
   */
  private renderStarfieldTunnel(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    ctx.fillStyle = `rgba(0, 1, 6, ${0.28 - Math.min(0.05, this.beatPunch * 0.04)})`;
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const fov = minDim * (0.56 + Math.max(0, this.breathPulse) * 0.09);
    const speed = reducedMotion
      ? 0.003
      : 0.012 + this.smoothBass * 0.036 + Math.max(0, this.breathPulse) * 0.026;

    const lobeCount = Math.max(3, Math.min(5, Math.round(this.symmetrySmooth)));
    const wTilt = this.morphWeights[1] + this.morphWeights[3] * 0.6;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // 10 evenly spaced concentric tunnel rings with traveling Z-wave shockwave & dynamic warp speed
    const ringCount = 10;
    const ringPoints = 40;
    const tunnelScroll = (this.wavePhase * 0.22) % 1;
    for (let r = ringCount - 1; r >= 0; r--) {
      const z = ((r / ringCount - tunnelScroll) + 1) % 1;
      const depth = Math.max(0.055, z);
      const cascadeTap = this.ringCascade[Math.min(3, Math.floor((1 - depth) * 4))];
      const radius = (0.24 / depth) * fov * (0.46 + cascadeTap * 0.085);
      if (radius > Math.max(w, h) * 1.2) continue;

      const band = sampleSmoothBand(frame.freqData, (1 - depth) * 0.75, sens, 120);
      const hue = this.getHue(depth * 175 + this.sceneStage * 24);
      const outerFade = Math.max(0.08, 1 - Math.max(0, radius - minDim * 0.28) / (minDim * 0.55));
      const alpha = Math.min(0.86, (1 - depth) * outerFade * (0.82 + this.beatPunch * 0.24));

      const tiltX = 1 - wTilt * 0.2 * (0.5 + 0.5 * Math.sin(this.scenePhase * 0.8 + depth * 2.2));
      const tiltY = 1 - wTilt * 0.18 * (0.5 + 0.5 * Math.cos(this.scenePhase * 0.72 + depth * 2.0));
      const ringRot = this.orbitAngleA * 0.5 + depth * 1.25;
      const cosR = Math.cos(ringRot);
      const sinR = Math.sin(ringRot);

      const pts: Point2D[] = [];
      for (let s = 0; s < ringPoints; s++) {
        const frac = s / ringPoints;
        const ang = frac * Math.PI * 2;
        const shallowWave =
          Math.sin(ang * lobeCount + this.wavePhase * 1.05 + depth * 3.0) * radius * (0.048 + band * 0.065) +
          Math.cos(ang * 2 - this.orbitAngleB * 0.9) * radius * 0.025;
        const pr = radius + shallowWave;
        const lx = Math.cos(ang) * pr * tiltX;
        const ly = Math.sin(ang) * pr * tiltY;
        pts.push({ x: cx + lx * cosR - ly * sinR, y: cy + lx * sinR + ly * cosR });
      }

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 96%, 60%, ${alpha * 0.28})`;
      ctx.lineWidth = Math.max(2.5, (1 - depth) * (9 + Math.max(0, this.breathPulse) * 5));
      ctx.stroke();

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 98%, 80%, ${alpha})`;
      ctx.lineWidth = Math.max(1.0, (1 - depth) * (2.2 + this.smoothBass * 1.6));
      ctx.stroke();
    }

    // Whisper-subtle background star streaks beyond the tunnel focal
    for (const s of this.tunnelStars) {
      const prevZ = s.z;
      s.z -= speed;
      if (s.z <= 0.035) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 0.26 + Math.random() * 1.05;
        s.x = Math.cos(ang) * rad;
        s.y = Math.sin(ang) * rad;
        s.z = 1.0;
        continue;
      }

      const bend = (1 - s.z) * 0.24 * s.curve;
      const cosB = Math.cos(bend);
      const sinB = Math.sin(bend);
      const rx = s.x * cosB - s.y * sinB;
      const ry = s.x * sinB + s.y * cosB;

      const sx = cx + (rx / s.z) * fov * 0.56;
      const sy = cy + (ry / s.z) * fov * 0.56;
      const px = cx + (s.x / prevZ) * fov * 0.56;
      const py = cy + (s.y / prevZ) * fov * 0.56;

      const distFade = Math.max(0.08, 1 - Math.hypot(sx - cx, sy - cy) / (Math.max(w, h) * 0.54));
      const alpha = Math.min(0.42, (1 - s.z) * 0.55) * distFade;
      const hue = this.getHue(s.hueOffset + (1 - s.z) * 55);
      ctx.strokeStyle = `hsla(${hue}, 95%, 80%, ${alpha})`;
      ctx.lineWidth = Math.max(0.9, (1 - s.z) * (1.8 + this.smoothTreble * 1.1));
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(sx, sy);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Geiss: Liquid Plasma Shader (Smooth Swirling Plasma & Single Stretched-Out Acoustic Wave)
   * Lush organic liquid plasma paired with a single stretched-out, rounded, predictable acoustic ribbon.
   */
  private renderGeissPlasma(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const pCtx = this.plasmaCtx;
    const img = this.plasmaImageData;

    if (pCtx && img) {
      const pw = img.width;
      const ph = img.height;
      const data = img.data;
      const t = this.flowTime * (reducedMotion ? 0.35 : 1.05);
      const bassSwell = 0.88 + this.smoothBass * 1.25 + this.beatPunch * 0.35;
      const hueRad = (this.hueClock * Math.PI) / 180;
      const rotAng = this.swirlAngle * 0.2;
      const cosR = Math.cos(rotAng);
      const sinR = Math.sin(rotAng);

      let idx = 0;
      for (let y = 0; y < ph; y++) {
        const ny0 = (y / ph - 0.5) * 3.6;
        for (let x = 0; x < pw; x++) {
          const nx0 = (x / pw - 0.5) * 5.2;
          const nx = nx0 * cosR - ny0 * sinR;
          const ny = nx0 * sinR + ny0 * cosR;

          const wx = nx + Math.sin(ny * 1.35 + t * 0.9) * 0.95 + Math.cos((nx - ny) * 0.75 - t * 0.65) * 0.52;
          const wy = ny + Math.cos(nx * 1.2 - t * 0.8) * 0.95 + Math.sin((nx + ny) * 0.7 + t * 0.72) * 0.52;

          const r = Math.sqrt(wx * wx + wy * wy);
          const v =
            (Math.sin(wx * 1.05 + Math.cos(wy * 1.15 + t)) +
              Math.cos(wy * 1.1 - Math.sin(wx * 1.0 - t * 0.8)) +
              Math.sin(r * (1.55 * bassSwell) - t * 1.35)) /
            3;

          // Subtle, nearly transparent atmospheric plasma backdrop so the centered wave ribbon leads cleanly
          const glow =
            Math.pow(Math.max(0, Math.min(1.0, (v + 0.85) * 0.5)), 1.7) *
            (0.18 + this.smoothBass * 0.16 + this.beatPunch * 0.06);

          if (this.colorSpec.mode === 'cycle') {
            data[idx++] = Math.min(255, Math.floor((0.5 + 0.5 * Math.sin(v * 3.1 + hueRad)) * 205 * glow));
            data[idx++] = Math.min(255, Math.floor((0.5 + 0.5 * Math.sin(v * 3.1 + hueRad + 2.094)) * 205 * glow));
            data[idx++] = Math.min(255, Math.floor((0.5 + 0.5 * Math.sin(v * 3.1 + hueRad + 4.188)) * 225 * glow));
          } else {
            const localHue = this.colorSpec.baseHue + v * this.colorSpec.spread * 1.55;
            const [cr, cg, cb] = hslToRgb(localHue, 0.9, Math.min(0.42, glow * 0.42));
            data[idx++] = cr;
            data[idx++] = cg;
            data[idx++] = cb;
          }
          data[idx++] = 255;
        }
      }

      pCtx.putImageData(img, 0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.plasmaCanvas, 0, 0, w, h);

      const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.08, w / 2, h / 2, Math.max(w, h) * 0.62);
      vig.addColorStop(0, 'rgba(0,0,0,0.18)');
      vig.addColorStop(0.55, 'rgba(0,0,0,0.68)');
      vig.addColorStop(1, 'rgba(0,0,0,0.95)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Single stretched-out, smoothly rounded Geiss horizon wave surging dynamically with the music
    const steps = 64;
    const pts: Point2D[] = [];
    const swellAmp = h * (0.075 + this.smoothBass * 0.095 + Math.max(0, this.breathPulse) * 0.085 + this.smoothMid * 0.065) * sens;
    const waveTilt = Math.sin(this.scenePhase * 0.75) * h * 0.055 * (this.morphWeights[1] + this.morphWeights[3]);

    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const sample = sampleSmoothWave(frame.timeData, frac * 0.65) * sens;
      const phase = frac * Math.PI * 2 * 1.35 - this.wavePhase * 0.92;
      const smoothWave = Math.sin(phase) * 0.72 + Math.sin(phase * 0.5 + 0.5) * 0.28;
      pts.push({
        x: frac * w,
        y: h * 0.5 + (frac - 0.5) * waveTilt + smoothWave * swellAmp + sample * h * 0.105,
      });
    }

    const ribbonHue =
      this.colorSpec.mode === 'cycle' ? (this.hueClock + 145) % 360 : this.getHue(16);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    traceSmoothSpline(ctx, pts, false);
    ctx.strokeStyle = `hsla(${ribbonHue}, 100%, 74%, ${0.26 + Math.max(0, this.breathPulse) * 0.14})`;
    ctx.lineWidth = 12 + Math.max(0, this.breathPulse) * 7;
    ctx.stroke();

    traceSmoothSpline(ctx, pts, false);
    ctx.strokeStyle = `hsla(${(ribbonHue + 20) % 360}, 100%, 90%, 0.9)`;
    ctx.lineWidth = 2.2 + this.beatPunch * 0.9;
    ctx.stroke();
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
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.77, reducedMotion, cx, cy, 0.46);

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
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.76, reducedMotion, cx, cy, 0.48);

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
      if (val >= this.peaks[i]) {
        this.peaks[i] = val;
        this.peakVel[i] = 0;
      } else {
        this.peakVel[i] += 0.0011;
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
      rp.r += 2.2 + this.smoothBass * 4.4 + Math.max(0, spring) * 2.8;
      rp.alpha *= 0.958;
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
   * Firestorm (Smooth, Stretched-Out Rolling Flame Waves & Rising Thermal Glow)
   * Continuous, predictable rounded flame swells with dynamic beat-accelerated roll speed
   * and staggered bass-to-treble cascade lifts — no random dots, erratic lines, or pointed cusps.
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
    const minDim = Math.min(w, h);
    const spring = Math.max(0, this.breathPulse);
    const dyn = Math.min(1.55, 0.34 + this.smoothBass * 0.78 + spring * 0.58);

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (16 + Math.sin(this.flowTime * 0.36) * 18 + 360) % 360
        : this.colorSpec.baseHue;
    const hotHue = (baseHue + 30) % 360;
    const emberHue = (baseHue - 12 + 360) % 360;

    if (this.feedbackCanvas.width !== w || this.feedbackCanvas.height !== h) {
      this.feedbackCanvas.width = w;
      this.feedbackCanvas.height = h;
    }
    const fb = this.feedbackCtx;
    if (fb) {
      fb.clearRect(0, 0, w, h);
      fb.drawImage(ctx.canvas, 0, 0, w, h);
    }

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Smooth, steady upward thermal rise accelerating smoothly on kicks & fading cleanly into pitch black
    const gentleDrift = Math.sin(this.flowTime * 0.75) * (2.2 + this.smoothMid * 2.4);
    if (fb && !reducedMotion) {
      const lift = 4.2 + this.smoothBass * 8.5 + spring * 6.5;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.76;
      ctx.translate(cx + gentleDrift, h * 0.68 - lift);
      ctx.scale(1.008 + this.smoothBass * 0.014, 1.034 + this.smoothMid * 0.025 + spring * 0.018);
      ctx.drawImage(this.feedbackCanvas, -cx, -h * 0.68, w, h);
      ctx.restore();

      const skyFade = ctx.createLinearGradient(0, 0, 0, h * 0.58);
      skyFade.addColorStop(0, 'rgba(0, 0, 0, 0.62)');
      skyFade.addColorStop(0.6, 'rgba(0, 0, 0, 0.24)');
      skyFade.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = skyFade;
      ctx.fillRect(0, 0, w, h * 0.58);
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Subtle ember glow strictly beneath the base wave
    const coreGrad = ctx.createRadialGradient(
      cx,
      h * 0.98,
      0,
      cx,
      h * 0.94,
      Math.max(w, h) * 0.42,
    );
    coreGrad.addColorStop(0, `hsla(${baseHue}, 98%, 50%, ${0.09 + dyn * 0.08})`);
    coreGrad.addColorStop(0.55, `hsla(${emberHue}, 95%, 24%, ${0.03 + dyn * 0.04})`);
    coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = coreGrad;
    ctx.fillRect(0, 0, w, h);

    // 3 gently smoothed spectral energy bands
    let lowBand = 0;
    let midBand = 0;
    let highBand = 0;
    for (let b = 0; b < 16; b++) lowBand += frame.freqData[b] / 255;
    for (let b = 16; b < 48; b++) midBand += frame.freqData[b] / 255;
    for (let b = 48; b < 96; b++) highBand += frame.freqData[b] / 255;
    lowBand = (lowBand / 16) * sens;
    midBand = (midBand / 32) * sens;
    highBand = (highBand / 48) * sens;

    // 3 broad, stretched-out, smoothly rounded rolling flame waves with staggered cascade lift & dynamic speed
    const steps = 64;
    const layerConfigs = [
      { baseYFrac: 0.82, cycles: 1.35, speed: 1.05, phaseOffset: 0.0, energy: lowBand, ampFrac: 0.135, tap: 0 },
      { baseYFrac: 0.73, cycles: 1.6, speed: 0.84, phaseOffset: 2.1, energy: midBand, ampFrac: 0.118, tap: 1 },
      { baseYFrac: 0.64, cycles: 1.15, speed: 0.66, phaseOffset: 4.2, energy: highBand, ampFrac: 0.102, tap: 2 },
    ];

    for (let layer = 0; layer < layerConfigs.length; layer++) {
      const cfg = layerConfigs[layer];
      const pts: Point2D[] = [];
      const layerCascade = Math.max(0, this.ringCascade[cfg.tap]);
      const baseY = h * (cfg.baseYFrac - layerCascade * 0.075);
      const swellAmp =
        h *
        (cfg.ampFrac + this.smoothBass * 0.11 + cfg.energy * 0.11 + layerCascade * 0.085);

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        // Pure continuous cosine/sine traveling wave integrated with wavePhase — accelerates smoothly on beats
        const phase = frac * Math.PI * 2 * cfg.cycles - this.wavePhase * cfg.speed + cfg.phaseOffset;
        const primaryWave = Math.sin(phase);
        const roundedBody = Math.sin(phase * 0.5 + 0.6) * 0.35;
        const y = baseY - (primaryWave * 0.72 + roundedBody * 0.28) * swellAmp;
        pts.push({
          x: frac * w,
          y,
        });
      }

      // Lush outer molten flame aura
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${layer === 0 ? emberHue : baseHue}, 100%, ${layer === 2 ? 60 : 50}%, ${0.24 + layerCascade * 0.18})`;
      ctx.lineWidth = Math.max(15, minDim * (0.056 - layer * 0.008)) + layerCascade * 5;
      ctx.stroke();

      // Smooth incandescent inner flame ribbon
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle =
        layer === 0
          ? `hsla(${hotHue}, 100%, 86%, ${0.58 + layerCascade * 0.34})`
          : `hsla(${hotHue}, 100%, 72%, ${0.4 + layerCascade * 0.26})`;
      ctx.lineWidth = (layer === 0 ? 2.5 : 1.75) + layerCascade * 0.9;
      ctx.stroke();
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

    if (this.feedbackCanvas.width !== w || this.feedbackCanvas.height !== h) {
      this.feedbackCanvas.width = w;
      this.feedbackCanvas.height = h;
    }
    const fb = this.feedbackCtx;
    if (fb) {
      fb.clearRect(0, 0, w, h);
      fb.drawImage(ctx.canvas, 0, 0, w, h);
    }

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Smooth upward polar curtain shimmer surging with mids & fading cleanly into deep night sky
    if (fb && !reducedMotion) {
      const driftX = Math.sin(this.flowTime * 0.55) * (2.4 + this.smoothMid * 2.2);
      const liftY = 3.0 + this.smoothMid * 4.5 + spring * 3.0;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.76;
      ctx.translate(cx + driftX, cy - liftY);
      ctx.scale(1.008 + this.smoothBass * 0.014, 1.026 + this.smoothMid * 0.022 + spring * 0.014);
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
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.74, reducedMotion, cx, cy, 0.5);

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
   * Plenoptic: Starlight (Clean Centered Cosmic Warp Flight & Soft Nebula Glow)
   */
  private renderPlenoptic(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    _sens: number,
    reducedMotion: boolean,
  ): void {
    ctx.fillStyle = `rgba(0, 1, 6, ${0.26 - Math.min(0.05, this.beatPunch * 0.04)})`;
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const spring = this.breathPulse;
    const speed = reducedMotion
      ? 0.0025
      : 0.0065 +
        this.smoothBass * 0.024 +
        this.beatPunch * 0.022 +
        Math.max(0, spring) * 0.018 +
        frame.beat * 0.009;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // Centered luminous cosmic nebula focal glow breathing elastically with the beat
    const coreR = minDim * (0.23 + this.smoothBass * 0.11 + this.smoothMid * 0.065 + spring * 0.055);
    const ng = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    ng.addColorStop(0, `hsla(${this.getHue(20)}, 94%, 74%, ${0.26 + this.smoothBass * 0.2 + Math.max(0, spring) * 0.12})`);
    ng.addColorStop(0.45, `hsla(${this.getHue(85)}, 88%, 48%, ${0.09 + this.smoothMid * 0.09})`);
    ng.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = ng;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    const swirlScale = 0.26 + (this.morphWeights[1] + this.morphWeights[3]) * 0.26 + this.smoothMid * 0.14;
    for (const s of this.stars) {
      const prevZ = s.z;
      s.z -= speed;
      if (s.z <= 0.035) {
        s.x = (Math.random() - 0.5) * 2.3;
        s.y = (Math.random() - 0.5) * 2.3;
        s.z = 1.0;
        continue;
      }

      const swirl = (1 - s.z) * swirlScale * s.curve + Math.sin(this.scenePhase * 0.5) * 0.14 * (1 - s.z);
      const cosS = Math.cos(swirl);
      const sinS = Math.sin(swirl);
      const rx = s.x * cosS - s.y * sinS;
      const ry = s.x * sinS + s.y * cosS;

      const sx = cx + (rx / s.z) * (w * 0.45);
      const sy = cy + (ry / s.z) * (h * 0.45);
      const px = cx + (s.x / prevZ) * (w * 0.45);
      const py = cy + (s.y / prevZ) * (h * 0.45);

      const outerFade = Math.max(0.08, 1 - Math.hypot(sx - cx, sy - cy) / (maxDim * 0.5));
      const alpha = Math.min(0.84, (1 - s.z) * 1.15) * outerFade;
      const hue = this.getHue(s.hueOffset + (1 - s.z) * 58);
      ctx.strokeStyle = `hsla(${hue}, 94%, 82%, ${alpha})`;
      ctx.lineWidth = Math.max(1.0, (1 - s.z) * (2.2 + this.smoothTreble * 1.5 + this.beatPunch * 0.9));
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(sx, sy);
      ctx.stroke();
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
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const vig = ctx.createRadialGradient(cx, cy, minDim * innerFrac, cx, cy, maxDim * 0.72);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(0.65, `rgba(0, 0, 0, ${(edgeOpacity * 0.42).toFixed(3)})`);
    vig.addColorStop(1, `rgba(0, 0, 0, ${edgeOpacity.toFixed(3)})`);
    ctx.fillStyle = vig;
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

        // Smooth depth gradient from back (-maxAbsY) through equator (0) to front (+maxAbsY)
        // so both halves match seamlessly in brightness at y = 0 with zero visible seam.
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
      rp.r += reducedMotion ? 1.0 : 2.5 + this.smoothBass * 4.8 + Math.max(0, spring) * 2.8 + this.beatPunch * 2.2;
      rp.alpha *= 0.954;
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
}
