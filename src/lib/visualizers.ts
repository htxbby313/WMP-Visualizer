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
 * Smooth low-pass smoothed waveform sampling so ribbons look fluid and silk-like
 * rather than jagged raw PCM noise.
 */
function sampleSmoothWave(timeData: Uint8Array, normPos: number): number {
  const len = timeData.length;
  const center = Math.floor(normPos * (len - 1));
  let acc = 0;
  let count = 0;
  for (let k = -3; k <= 3; k++) {
    const idx = Math.max(0, Math.min(len - 1, center + k));
    acc += (timeData[idx] - 128) / 128;
    count += 1;
  }
  return acc / count;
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

  // Evolving Choreography Engine: morphs movement style, symmetry, and focal sweep over time & drops
  private scenePhase = 0; // continuous morph clock
  private sceneStage = 0; // discrete 0..3 choreography pattern
  private sceneAge = 0; // frames in current stage
  private morphWeights: [number, number, number, number] = [1, 0, 0, 0];
  private focalX = 0; // normalized -1..1 wandering emitter focal point
  private focalY = 0;
  private symmetrySmooth = 4;
  private symmetryTarget = 4;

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

    // Detect sharp kick & snare transients for camera kicks, spin flips & spark bursts
    const beatJump = rawBeat - this.prevRawBeat;
    const midJump = rawMid - this.prevRawMid;
    this.prevRawBeat = rawBeat;
    this.prevRawMid = rawMid;

    if (beatJump > 0.18 && rawBeat > 0.42) {
      this.beatPunch = Math.min(1.3, Math.max(this.beatPunch, rawBeat * 1.1));
      this.zoomKick = Math.min(1.0, this.zoomKick + 0.55);
    } else {
      this.beatPunch *= 0.84;
      this.zoomKick *= 0.82;
    }

    if (midJump > 0.1 && rawMid > 0.3) {
      this.snarePunch = Math.min(1.2, Math.max(this.snarePunch, rawMid * 0.95 + midJump * 1.6));
    } else {
      this.snarePunch *= 0.85;
    }

    // Evolving Choreography Clock: transitions smoothly through 4 distinct movement stages
    this.sceneAge += 1;
    this.spinFlipCooldown = Math.max(0, this.spinFlipCooldown - 1);
    const heavyDrop = this.beatPunch > 0.78 && this.spinFlipCooldown === 0;
    if (!reducedMotion && heavyDrop && this.sceneAge > 160) {
      this.spinDirTarget *= -1;
      this.spinFlipCooldown = 140;
      if (this.colorSpec.mode === 'cycle') {
        this.hueClock = (this.hueClock + 42) % 360;
      }
    }

    const shouldAdvanceStage =
      !reducedMotion && (this.sceneAge > 480 || (this.sceneAge > 260 && this.beatPunch > 0.85));
    if (shouldAdvanceStage) {
      this.sceneStage = (this.sceneStage + 1) % 4;
      this.sceneAge = 0;
      const foldsChoices = [3, 5, 4, 6, 8];
      this.symmetryTarget = foldsChoices[(this.sceneStage + Math.floor(this.flowTime)) % foldsChoices.length];
      if (this.colorSpec.mode === 'cycle') {
        this.hueClock = (this.hueClock + 58) % 360;
      }
    }

    // Smooth crossfade weights for each of the 4 choreography stages
    for (let s = 0; s < 4; s++) {
      const target = s === this.sceneStage ? 1 : 0;
      this.morphWeights[s] += (target - this.morphWeights[s]) * 0.022;
    }
    this.symmetrySmooth += (this.symmetryTarget - this.symmetrySmooth) * 0.025;
    this.spinDir += (this.spinDirTarget - this.spinDir) * 0.045;

    // Wandering Lissajous focal point (moves smoothly across canvas during wandering scenes, centers on drop scenes)
    const wanderGain = reducedMotion
      ? 0.06
      : 0.12 + this.morphWeights[1] * 0.42 + this.morphWeights[3] * 0.28 + this.smoothMid * 0.1;
    const targetFocalX =
      Math.sin(this.flowTime * 0.62) * Math.cos(this.flowTime * 0.27) * wanderGain;
    const targetFocalY =
      Math.sin(this.flowTime * 0.48 + 1.1) * Math.cos(this.flowTime * 0.34) * wanderGain * 0.82;
    this.focalX += (targetFocalX - this.focalX) * 0.055;
    this.focalY += (targetFocalY - this.focalY) * 0.055;

    // Expressive non-linear swirl momentum & flow clock
    const targetSwirl = reducedMotion
      ? 0.0025
      : this.spinDir *
        (0.009 +
          Math.sin(this.flowTime * 0.55) * 0.011 +
          this.smoothBass * 0.026 +
          this.beatPunch * 0.022);
    this.swirlVelocity = this.swirlVelocity * 0.88 + targetSwirl * 0.12;
    this.swirlAngle += this.swirlVelocity;
    this.flowTime += reducedMotion
      ? 0.004
      : 0.014 + this.smoothBass * 0.024 + this.smoothMid * 0.012 + this.beatPunch * 0.014;
    this.scenePhase += reducedMotion ? 0.003 : 0.01 + this.smoothMid * 0.014;
    this.hueClock =
      (this.hueClock + (reducedMotion ? 0.04 : 0.22 + this.smoothMid * 0.58 + this.beatPunch * 0.65)) % 360;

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
  }

  /**
   * Alchemy: Random (Authentic Classic WMP Alchemy — Evolving Morphing Silk & Plasma)
   * Continuously morphs between 4 classic Alchemy behaviors:
   *  - Stage 0: Blooming symmetrical silk tendrils radiating outward
   *  - Stage 1: Swooping off-center Lissajous double-emitter painting sweeping glowing ribbons
   *  - Stage 2: Imploding vortex suction (zoom < 1) with spinning geometric rose curves
   *  - Stage 3: Mirrored butterfly kaleidoscope with dramatic counter-twisting arms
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

    // Off-center wandering focal origin makes trails whip & curve dramatically across the screen
    const ox = cx + this.focalX * w * 0.34;
    const oy = cy + this.focalY * h * 0.3;

    // Feedback warp morphs between outward bloom, swirling pull-in implosion, and sweeping drift
    const implode = this.morphWeights[2];
    const sweep = this.morphWeights[1];
    const baseZoom =
      implode > 0.45
        ? 0.986 - this.smoothBass * 0.016 - this.zoomKick * 0.012
        : 1.016 + this.smoothBass * 0.032 + this.zoomKick * 0.024;
    const rot =
      this.spinDir * (0.011 + this.smoothMid * 0.018 + this.beatPunch * 0.016) * (0.4 + 0.6 * Math.sin(this.flowTime * 0.45)) +
      (implode * 0.022 - sweep * 0.008) * this.spinDir;
    const driftX = Math.sin(this.flowTime * 0.85) * (2.2 + sweep * 4.5);
    const driftY = Math.cos(this.flowTime * 0.68) * (2.2 + sweep * 3.8);

    this.applyLiquidFeedback(ctx, w, h, baseZoom, rot, driftX, driftY, 0.925, reducedMotion, ox, oy);

    // Beat-triggered luminous silk sparks
    if (!reducedMotion && this.beatPunch > 0.72) {
      this.spawnSparkBurst(ox, oy, 7, this.getHue(28), minDim * 0.014, 'orbital');
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const baseHue = this.getHue(0);
    const secHue = this.getHue(62);
    const tertHue = this.getHue(135);

    // Dynamic symmetry folds evolve smoothly (3 -> 5 -> 4 -> 6)
    const petals = Math.max(2, Math.round(this.symmetrySmooth));
    const emitterX = cx + this.focalX * w * (0.14 + sweep * 0.36);
    const emitterY = cy + this.focalY * h * (0.12 + sweep * 0.34);

    ctx.save();
    ctx.translate(emitterX, emitterY);

    for (let p = 0; p < petals; p++) {
      const baseRot = (p / petals) * Math.PI * 2 + this.swirlAngle * 0.82;
      for (const mirror of [-1, 1]) {
        const pts: Point2D[] = [];
        const samples = 26;
        for (let i = 0; i <= samples; i++) {
          const t = i / samples;
          const wave = sampleSmoothWave(frame.timeData, (t * 0.65 + p * 0.07) % 0.96) * sens;
          const freq = (frame.freqData[Math.floor(t * 78) + 2] / 255) * sens;

          // Stage-driven curl morphing: gentle S-tendril -> tight whipping spiral -> geometric rose
          const curlFreq = 3.2 + this.morphWeights[2] * 4.5 + this.morphWeights[3] * 2.8;
          const curlAmp = 0.55 + this.smoothMid * 0.62 + this.morphWeights[1] * 0.45 + this.snarePunch * 0.35;
          const curl =
            Math.sin(t * curlFreq - this.flowTime * (1.5 + this.morphWeights[2] * 0.8) + p) * curlAmp +
            Math.cos(t * 2.6 + this.flowTime * 0.95) * 0.34;
          const angle = baseRot + mirror * (t * (1.85 + this.morphWeights[2] * 1.4) + curl);

          // Rose petal harmonic modulation during stage 2 & 3
          const roseMod =
            1 +
            (this.morphWeights[2] + this.morphWeights[3] * 0.6) *
              0.32 *
              Math.sin(t * Math.PI * 3 + this.flowTime * 2.1);
          const radius =
            (minDim * (0.03 + Math.pow(t, 0.88) * (0.36 + this.smoothBass * 0.2 + this.beatPunch * 0.09)) * roseMod) +
            wave * minDim * 0.14 * Math.sin(t * Math.PI) +
            freq * minDim * 0.085;

          pts.push({
            x: Math.cos(angle) * radius,
            y: Math.sin(angle) * radius,
          });
        }

        const end = pts[pts.length - 1];
        const washGrad = ctx.createLinearGradient(0, 0, end.x, end.y);
        washGrad.addColorStop(0, `hsla(${baseHue}, 98%, 64%, ${0.16 + this.smoothBass * 0.1})`);
        washGrad.addColorStop(0.5, `hsla(${secHue}, 94%, 56%, ${0.12 + this.smoothMid * 0.08})`);
        washGrad.addColorStop(1, `hsla(${tertHue}, 92%, 52%, 0.0)`);

        // Pass 1: Wide glowing liquid ribbon mist
        traceSmoothSpline(ctx, pts, false);
        ctx.strokeStyle = washGrad;
        ctx.lineWidth = 12 + this.smoothBass * 22 + this.beatPunch * 8;
        ctx.stroke();

        // Pass 2: Razor-crisp iridescent silk filament core
        const coreGrad = ctx.createLinearGradient(0, 0, end.x, end.y);
        coreGrad.addColorStop(0, `hsla(${(baseHue + 22) % 360}, 100%, 82%, 0.72)`);
        coreGrad.addColorStop(0.55, `hsla(${secHue}, 98%, 70%, 0.48)`);
        coreGrad.addColorStop(1, `hsla(${tertHue}, 96%, 62%, 0.04)`);

        traceSmoothSpline(ctx, pts, false);
        ctx.strokeStyle = coreGrad;
        ctx.lineWidth = 1.6 + this.smoothBass * 2.4 + this.snarePunch * 1.1;
        ctx.stroke();
      }
    }

    // Swooping twin Lissajous comet orbs painting bright trails during Stage 1 & 3
    if (sweep + this.morphWeights[3] > 0.18) {
      const orbAlpha = Math.min(1, sweep + this.morphWeights[3]);
      for (let k = 0; k < 2; k++) {
        const phase = this.flowTime * (1.85 + k * 0.45) + k * Math.PI;
        const lx = Math.sin(phase * 1.5) * minDim * (0.28 + this.smoothBass * 0.14);
        const ly = Math.cos(phase * 2.0 + 0.6) * minDim * (0.22 + this.smoothMid * 0.14);
        const r = minDim * (0.032 + this.beatPunch * 0.045);
        const og = ctx.createRadialGradient(lx, ly, 0, lx, ly, r * 2.2);
        og.addColorStop(0, `hsla(${this.getHue(k * 95 + 30)}, 100%, 88%, ${0.65 * orbAlpha})`);
        og.addColorStop(0.45, `hsla(${this.getHue(k * 95)}, 98%, 58%, ${0.28 * orbAlpha})`);
        og.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = og;
        ctx.beginPath();
        ctx.arc(lx, ly, r * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Breathing luminous alchemy core
    const coreR = minDim * (0.065 + this.smoothBass * 0.11 + this.beatPunch * 0.06);
    const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 2.3);
    coreGrad.addColorStop(0, `hsla(${(baseHue + 28) % 360}, 100%, 86%, ${0.26 + this.smoothBass * 0.34})`);
    coreGrad.addColorStop(0.42, `hsla(${secHue}, 95%, 56%, ${0.14 + this.smoothMid * 0.18})`);
    coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 2.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
    ctx.restore();

    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
  }

  /**
   * MilkDrop: Particle Vortex (Dynamic Multi-Attractor Fluid Curl & Beat Shockwaves)
   * Alternates between outward spiral currents, twin binary vortex attractors, and inward vortex pull.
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
    const ox = cx + this.focalX * w * 0.24;
    const oy = cy + this.focalY * h * 0.22;

    const pullIn = this.morphWeights[2] > 0.5;
    const zoom = pullIn
      ? 0.985 - this.smoothBass * 0.018
      : 1.02 + this.smoothBass * 0.036 + this.zoomKick * 0.024;
    const swirl =
      this.spinDir * (0.016 + this.smoothMid * 0.024 + this.beatPunch * 0.018) *
      (0.55 + 0.45 * Math.cos(this.flowTime * 0.42));
    this.applyLiquidFeedback(ctx, w, h, zoom, swirl, 0, 0, 0.905, reducedMotion, ox, oy);

    if (!reducedMotion && this.beatPunch > 0.72) {
      this.spawnSparkBurst(ox, oy, 9, this.getHue(48), minDim * 0.016, 'orbital');
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const speedMult = reducedMotion ? 0.25 : 1.05 + this.smoothBass * 2.4 + this.beatPunch * 1.9;
    const twinMode = this.morphWeights[1] + this.morphWeights[3];
    const ax1 = Math.cos(this.flowTime * 0.95) * 0.26 * twinMode;
    const ay1 = Math.sin(this.flowTime * 1.15) * 0.22 * twinMode;

    for (let i = 0; i < this.vortexParticles.length; i++) {
      const p = this.vortexParticles[i];
      p.ppx = p.px;
      p.ppy = p.py;
      p.px = p.x;
      p.py = p.y;

      // Binary twin-vortex curl field when in stages 1 & 3; central spiral otherwise
      const useSecond = i % 2 === 1 && twinMode > 0.25;
      const dx = p.x - (useSecond ? -ax1 : ax1);
      const dy = p.y - (useSecond ? -ay1 : ay1);
      const r = Math.sqrt(dx * dx + dy * dy) + 0.002;
      const theta = Math.atan2(dy, dx);

      const curlWave =
        Math.sin(p.x * 5.2 + this.flowTime * 1.55) * Math.cos(p.y * 5.2 - this.flowTime * 1.15) * (1.2 + this.snarePunch * 0.8);
      const dir = (useSecond ? -1 : 1) * this.spinDir;
      const tangentX = -Math.sin(theta + curlWave * 0.5) * dir;
      const tangentY = Math.cos(theta + curlWave * 0.5) * dir;
      const radialSign = pullIn ? -0.45 : 0.34;
      const radialPull = radialSign + Math.sin(r * 7 - this.flowTime * 2.4) * 0.22 + this.smoothBass * 0.42;

      const vx = (tangentX * 0.9 + (dx / r) * radialPull) * p.speed * speedMult;
      const vy = (tangentY * 0.9 + (dy / r) * radialPull) * p.speed * speedMult;

      p.x += vx;
      p.y += vy;
      p.life += 1;

      if (Math.hypot(p.x, p.y) > 0.9 || (pullIn && r < 0.025) || p.life > p.maxLife) {
        this.vortexParticles[i] = this.spawnFlowParticle(pullIn);
        continue;
      }

      const bin = (i * 2 + 2) % 160;
      const energy = (frame.freqData[bin] / 255) * sens;
      const lifeEnv = Math.sin((p.life / p.maxLife) * Math.PI);
      const hue = this.getHue(p.hueOffset + r * 165 + (useSecond ? 70 : 0));

      const x0 = ox + p.ppx * minDim;
      const y0 = oy + p.ppy * minDim;
      const x1 = ox + p.px * minDim;
      const y1 = oy + p.py * minDim;
      const x2 = ox + p.x * minDim;
      const y2 = oy + p.y * minDim;

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(x1, y1, x2, y2);
      ctx.strokeStyle = `hsla(${hue}, 98%, 70%, ${Math.min(0.95, lifeEnv * (0.42 + energy * 0.7))})`;
      ctx.lineWidth = p.size * (0.75 + energy * 1.05 + this.beatPunch * 0.35);
      ctx.stroke();
    }

    // Morphing harmonic audio ring around the wandering vortex core
    const ringPts: Point2D[] = [];
    const ringR = minDim * (0.1 + this.smoothBass * 0.095 + this.beatPunch * 0.045);
    const lobes = Math.max(2, Math.round(this.symmetrySmooth));
    const steps = 44;
    for (let i = 0; i < steps; i++) {
      const frac = i / steps;
      const ang = frac * Math.PI * 2 - this.swirlAngle * 1.6;
      const wave = sampleSmoothWave(frame.timeData, frac) * sens;
      const wobble = Math.sin(ang * lobes + this.flowTime * 2.6) * (10 + this.smoothMid * 28);
      const rad = ringR + wobble + wave * minDim * 0.13;
      ringPts.push({ x: ox + Math.cos(ang) * rad, y: oy + Math.sin(ang) * rad });
    }

    traceSmoothSpline(ctx, ringPts, true);
    ctx.strokeStyle = `hsla(${this.getHue(35)}, 100%, 70%, ${0.26 + this.beatPunch * 0.22})`;
    ctx.lineWidth = 10 + this.smoothBass * 14;
    ctx.stroke();

    traceSmoothSpline(ctx, ringPts, true);
    ctx.strokeStyle = `hsla(${this.getHue(55)}, 100%, 84%, 0.9)`;
    ctx.lineWidth = 2.1 + this.beatPunch * 2.2;
    ctx.stroke();

    ctx.restore();
    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
  }

  /**
   * MilkDrop: Starfield Tunnel (Rollercoaster Hyper-Warp Wormhole)
   * Dramatic banking curves, morphing tunnel cross-section lobes (3 <-> 5 <-> 6 <-> oval),
   * hyper-speed surges on bass drops, and luminous streaking comets.
   */
  private renderStarfieldTunnel(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    ctx.fillStyle = `rgba(0, 1, 7, ${0.19 - Math.min(0.08, this.beatPunch * 0.06)})`;
    ctx.fillRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.5;
    const fov = Math.min(w, h) * (0.56 + this.zoomKick * 0.08);
    const speed = reducedMotion
      ? 0.003
      : 0.011 + this.smoothBass * 0.034 + this.beatPunch * 0.026;

    // Dramatic banking rollercoaster tunnel path
    const bankAmpX = w * (0.24 + this.morphWeights[1] * 0.14 + this.smoothMid * 0.08);
    const bankAmpY = h * (0.2 + this.morphWeights[3] * 0.14 + this.smoothBass * 0.06);
    const lobeCount = Math.max(3, Math.round(this.symmetrySmooth));

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const ringCount = 16;
    const ringPoints = 28;
    for (let r = ringCount - 1; r >= 0; r--) {
      const z = ((r / ringCount - (this.flowTime * 0.36) % 1) + 1) % 1;
      const depth = Math.max(0.045, z);
      const radius = (0.24 / depth) * fov * 0.48;
      if (radius > Math.max(w, h) * 1.45) continue;

      const curvePhase = this.flowTime * 0.85 + depth * 3.8;
      const swayX = (Math.sin(curvePhase) + Math.cos(curvePhase * 0.55) * 0.45) * (1 - depth) * bankAmpX;
      const swayY = (Math.cos(curvePhase * 0.82) + Math.sin(curvePhase * 0.48) * 0.4) * (1 - depth) * bankAmpY;
      const rx = cx + swayX;
      const ry = cy + swayY;

      const bin = Math.min(180, Math.floor((1 - depth) * 110) + 4);
      const bump = (frame.freqData[bin] / 255) * sens;
      const hue = this.getHue(depth * 195 + this.sceneStage * 30);
      const alpha = Math.min(0.88, (1 - depth) * (0.85 + this.beatPunch * 0.25));

      const pts: Point2D[] = [];
      for (let s = 0; s < ringPoints; s++) {
        const frac = s / ringPoints;
        const ang = frac * Math.PI * 2 + this.swirlAngle * 0.65 + depth * (1.8 * this.spinDir);
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.75 + depth * 0.2) % 0.95) * sens;
        const organicWave =
          Math.sin(ang * lobeCount + this.flowTime * 1.9 + depth * 4.5) * radius * (0.09 + bump * 0.16) +
          Math.cos(ang * (lobeCount + 2) - this.flowTime * 1.35) * radius * 0.055 +
          wave * radius * 0.08;
        const pr = radius + organicWave;
        pts.push({ x: rx + Math.cos(ang) * pr, y: ry + Math.sin(ang) * pr });
      }

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 96%, 60%, ${alpha * 0.28})`;
      ctx.lineWidth = Math.max(3, (1 - depth) * (12 + this.beatPunch * 6));
      ctx.stroke();

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(hue + 22) % 360}, 98%, 76%, ${alpha})`;
      ctx.lineWidth = Math.max(1.1, (1 - depth) * (2.4 + this.smoothBass * 2.2));
      ctx.stroke();
    }

    for (const s of this.tunnelStars) {
      const prevZ = s.z;
      s.z -= speed;
      if (s.z <= 0.03) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 0.22 + Math.random() * 1.1;
        s.x = Math.cos(ang) * rad;
        s.y = Math.sin(ang) * rad;
        s.z = 1.0;
        continue;
      }

      const midZ = (prevZ + s.z) * 0.5;
      const pNow = this.flowTime * 0.85 + s.z * 3.8;
      const pPrev = this.flowTime * 0.85 + prevZ * 3.8;
      const swayNowX = (Math.sin(pNow) + Math.cos(pNow * 0.55) * 0.45) * (1 - s.z) * bankAmpX;
      const swayNowY = (Math.cos(pNow * 0.82) + Math.sin(pNow * 0.48) * 0.4) * (1 - s.z) * bankAmpY;
      const swayPrevX = (Math.sin(pPrev) + Math.cos(pPrev * 0.55) * 0.45) * (1 - prevZ) * bankAmpX;
      const swayPrevY = (Math.cos(pPrev * 0.82) + Math.sin(pPrev * 0.48) * 0.4) * (1 - prevZ) * bankAmpY;

      const bend = (1 - s.z) * 0.48 * s.curve * this.spinDir;
      const cosB = Math.cos(bend);
      const sinB = Math.sin(bend);
      const rx = s.x * cosB - s.y * sinB;
      const ry = s.x * sinB + s.y * cosB;

      const sx = cx + swayNowX + (rx / s.z) * fov * 0.56;
      const sy = cy + swayNowY + (ry / s.z) * fov * 0.56;
      const px = cx + swayPrevX + (s.x / prevZ) * fov * 0.56;
      const py = cy + swayPrevY + (s.y / prevZ) * fov * 0.56;
      const mx = (sx + px) * 0.5 + Math.sin(this.flowTime * 1.3 + s.curve * 4) * (1 - midZ) * 14;
      const my = (sy + py) * 0.5 + Math.cos(this.flowTime * 1.3 + s.curve * 4) * (1 - midZ) * 14;

      const alpha = Math.min(0.98, (1 - s.z) * 1.35);
      const hue = this.getHue(s.hueOffset + (1 - s.z) * 60);
      ctx.strokeStyle = `hsla(${hue}, 95%, 80%, ${alpha})`;
      ctx.lineWidth = Math.max(1.1, (1 - s.z) * (2.8 + this.smoothTreble * 2.1 + this.beatPunch * 1.2));
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(mx, my, sx, sy);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Geiss: Liquid Plasma Shader (Swirling Lava Lamp & Dual Morphing Acoustic Filaments)
   * Rotating vortex plasma warp + orbiting glowing plasma blobs + horizontal/Lissajous morphing wave.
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
      const t = this.flowTime * (reducedMotion ? 0.35 : 1.25);
      const bassSwell = 0.9 + this.smoothBass * 1.55 + this.beatPunch * 0.45;
      const hueRad = (this.hueClock * Math.PI) / 180;
      const rotAng = this.swirlAngle * 0.25;
      const cosR = Math.cos(rotAng);
      const sinR = Math.sin(rotAng);
      const blob1X = Math.sin(t * 0.65) * 1.65;
      const blob1Y = Math.cos(t * 0.52) * 1.15;
      const blob2X = Math.cos(t * 0.58 + 2.1) * 1.75;
      const blob2Y = Math.sin(t * 0.72 + 1.2) * 1.2;

      let idx = 0;
      for (let y = 0; y < ph; y++) {
        const ny0 = (y / ph - 0.5) * 3.8;
        for (let x = 0; x < pw; x++) {
          const nx0 = (x / pw - 0.5) * 5.4;
          const nx = nx0 * cosR - ny0 * sinR;
          const ny = nx0 * sinR + ny0 * cosR;

          const wx = nx + Math.sin(ny * 1.5 + t * 1.05) * 1.05 + Math.cos((nx - ny) * 0.85 - t * 0.75) * 0.62;
          const wy = ny + Math.cos(nx * 1.35 - t * 0.95) * 1.05 + Math.sin((nx + ny) * 0.8 + t * 0.82) * 0.62;

          const r = Math.sqrt(wx * wx + wy * wy);
          const d1 = Math.sqrt((nx - blob1X) * (nx - blob1X) + (ny - blob1Y) * (ny - blob1Y)) + 0.35;
          const d2 = Math.sqrt((nx - blob2X) * (nx - blob2X) + (ny - blob2Y) * (ny - blob2Y)) + 0.35;
          const meta = Math.min(1.4, (0.55 / d1 + 0.55 / d2) * (0.7 + this.smoothBass * 0.55));

          const v =
            (Math.sin(wx * 1.15 + Math.cos(wy * 1.25 + t)) +
              Math.cos(wy * 1.2 - Math.sin(wx * 1.1 - t * 0.9)) +
              Math.sin(r * (1.75 * bassSwell) - t * 1.65 * this.spinDir)) /
              3 +
            meta * 0.42;

          const glow = Math.pow(Math.max(0, Math.min(1.2, (v + 0.85) * 0.52)), 1.55) * (0.46 + this.smoothBass * 0.52 + this.beatPunch * 0.22);

          if (this.colorSpec.mode === 'cycle') {
            data[idx++] = Math.min(255, Math.floor((0.5 + 0.5 * Math.sin(v * 3.2 + hueRad)) * 225 * glow));
            data[idx++] = Math.min(255, Math.floor((0.5 + 0.5 * Math.sin(v * 3.2 + hueRad + 2.094)) * 225 * glow));
            data[idx++] = Math.min(255, Math.floor((0.5 + 0.5 * Math.sin(v * 3.2 + hueRad + 4.188)) * 245 * glow));
          } else {
            const localHue = this.colorSpec.baseHue + v * this.colorSpec.spread * 1.65;
            const [cr, cg, cb] = hslToRgb(localHue, 0.94, Math.min(0.58, glow * 0.5));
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

      const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.12, w / 2, h / 2, Math.max(w, h) * 0.7);
      vig.addColorStop(0, 'rgba(0,0,0,0.08)');
      vig.addColorStop(1, 'rgba(0,0,0,0.85)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Morphing Geiss acoustic ribbon (glides between sweeping horizon wave & Lissajous orbital loop)
    const loopBlend = this.morphWeights[1] + this.morphWeights[3];
    const minDim = Math.min(w, h);
    const steps = 48;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let layer = 0; layer < 2; layer++) {
      const pts: Point2D[] = [];
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const sample = sampleSmoothWave(frame.timeData, (frac * 0.72 + layer * 0.14) % 0.96) * sens;
        const env = Math.sin(frac * Math.PI);

        const linX = frac * w;
        const linY =
          h * 0.5 +
          Math.sin(frac * Math.PI * (2 + layer) + this.flowTime * (1.5 - layer * 0.4)) * h * 0.09 * env +
          sample * h * (0.28 - layer * 0.06) * env;

        const ang = frac * Math.PI * 2 + this.swirlAngle * (layer === 0 ? 0.55 : -0.45);
        const rad = minDim * (0.22 + layer * 0.07 + this.smoothBass * 0.09) + sample * minDim * 0.14;
        const orbX = w * 0.5 + Math.cos(ang * (1 + layer * 0.5)) * rad * 1.25;
        const orbY = h * 0.5 + Math.sin(ang * (2 - layer * 0.5) + this.flowTime * 0.6) * rad * 0.85;

        pts.push({
          x: linX * (1 - loopBlend) + orbX * loopBlend,
          y: linY * (1 - loopBlend) + orbY * loopBlend,
        });
      }

      const ribbonHue =
        this.colorSpec.mode === 'cycle' ? (this.hueClock + 145 + layer * 55) % 360 : this.getHue(16 + layer * 28);
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${ribbonHue}, 100%, 74%, ${layer === 0 ? 0.28 : 0.18})`;
      ctx.lineWidth = layer === 0 ? 12 + this.beatPunch * 6 : 7;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(ribbonHue + 20) % 360}, 100%, 88%, ${layer === 0 ? 0.9 : 0.58})`;
      ctx.lineWidth = layer === 0 ? 2.2 : 1.35;
      ctx.stroke();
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
    const ox = cx + this.focalX * w * 0.18;
    const oy = cy + this.focalY * h * 0.16;

    const implode = this.morphWeights[2] > 0.5;
    const zoom = implode
      ? 0.986 - this.smoothBass * 0.015
      : 1.018 + this.smoothBass * 0.032 + this.zoomKick * 0.022;
    const rot = this.spinDir * (-0.01 + Math.sin(this.flowTime * 0.5) * 0.018 + this.snarePunch * 0.014);
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.915, reducedMotion, ox, oy);

    const maxR = minDim * (0.42 + this.beatPunch * 0.07);
    const folds = Math.max(5, Math.round(this.symmetrySmooth) + 2);

    if (!reducedMotion && this.beatPunch > 0.78) {
      this.spawnSparkBurst(ox, oy, 8, this.getHue(40), minDim * 0.014, 'radial');
    }

    ctx.save();
    ctx.translate(ox, oy);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let f = 0; f < folds; f++) {
      ctx.save();
      ctx.rotate((f / folds) * Math.PI * 2 + this.swirlAngle * 0.68);
      if (f % 2 === 1) ctx.scale(1, -1);

      const pts: Point2D[] = [];
      const segs = 20;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const freq = (frame.freqData[Math.floor(t * 90) + 3] / 255) * sens;
        const wave = sampleSmoothWave(frame.timeData, t * 0.65) * sens;
        const twistFreq = 2.0 + this.morphWeights[1] * 2.2 + this.morphWeights[3] * 1.6;
        const bend =
          Math.sin(t * Math.PI * twistFreq - this.flowTime * 1.75) * (20 + this.smoothMid * 56) +
          wave * minDim * 0.09;
        const px = t * maxR * (0.64 + this.smoothBass * 0.44);
        const py = bend * Math.sin(t * Math.PI) + freq * 52 * Math.sin(t * Math.PI);
        pts.push({ x: px, y: py });
      }

      const hue = this.getHue(f * 26 + this.sceneStage * 35);

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${hue}, 96%, 60%, ${0.18 + this.smoothBass * 0.12})`;
      ctx.lineWidth = 10 + this.smoothBass * 12 + this.beatPunch * 5;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 100%, 78%, 0.72)`;
      ctx.lineWidth = 1.7 + this.smoothBass * 1.6;
      ctx.stroke();
      ctx.restore();
    }

    // Inner counter-spinning geometric star core
    const starPts: Point2D[] = [];
    const starVerts = folds * 2;
    for (let i = 0; i < starVerts; i++) {
      const ang = (i / starVerts) * Math.PI * 2 - this.swirlAngle * 1.35;
      const r =
        i % 2 === 0
          ? minDim * (0.14 + this.smoothBass * 0.08 + this.beatPunch * 0.05)
          : minDim * (0.055 + this.smoothTreble * 0.04);
      starPts.push({ x: Math.cos(ang) * r, y: Math.sin(ang) * r });
    }
    traceSmoothSpline(ctx, starPts, true);
    ctx.strokeStyle = `hsla(${this.getHue(90)}, 100%, 84%, ${0.5 + this.beatPunch * 0.35})`;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.restore();
    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
  }

  /**
   * Battery: Harmonic Rings (Authentic Classic WMP Battery — Morphing Geometric Wireframes & Shockwave Rings)
   * Evolves smoothly between nested liquid rings, 3D tilting spirograph orbits, and radial star polygons.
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
    const ox = cx + this.focalX * w * 0.2;
    const oy = cy + this.focalY * h * 0.18;

    const implode = this.morphWeights[2] > 0.55;
    const zoom = implode
      ? 0.985 - this.smoothBass * 0.014
      : 1.014 + this.smoothBass * 0.024 + this.zoomKick * 0.02;
    const rot = this.spinDir * (0.009 + this.smoothMid * 0.015) * Math.sin(this.flowTime * 0.48 + 0.5);
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.91, reducedMotion, ox, oy);

    if (!reducedMotion && this.beatPunch > 0.72) {
      this.spawnSparkBurst(ox, oy, 8, this.getHue(35), minDim * 0.015, 'radial');
    }

    ctx.save();
    ctx.translate(ox, oy);
    ctx.globalCompositeOperation = 'lighter';

    const spiroBlend = this.morphWeights[1] + this.morphWeights[3] * 0.7;
    const layers = 5;
    for (let l = 0; l < layers; l++) {
      const baseR = minDim * (0.095 + l * 0.072) + this.smoothBass * minDim * 0.068 + this.beatPunch * minDim * 0.03;
      const hue = this.getHue(l * 42 + this.sceneStage * 28);
      const pts: Point2D[] = [];
      const steps = 40;
      const tiltX = 1 - spiroBlend * 0.45 * Math.abs(Math.sin(this.flowTime * 0.7 + l * 0.8));
      const tiltY = 1 - spiroBlend * 0.35 * Math.abs(Math.cos(this.flowTime * 0.6 + l * 0.6));
      const layerRot = this.swirlAngle * (l % 2 === 0 ? 0.65 : -0.55) + l * 0.55;
      const cosL = Math.cos(layerRot);
      const sinL = Math.sin(layerRot);

      for (let i = 0; i < steps; i++) {
        const frac = i / steps;
        const theta = frac * Math.PI * 2;
        const bin = Math.floor(frac * 84) + l * 9;
        const mag = (frame.freqData[bin % frame.freqData.length] / 255) * sens;
        const wave = sampleSmoothWave(frame.timeData, (frac + l * 0.11) % 0.96) * sens;
        const harmonic = Math.max(2, Math.round(this.symmetrySmooth)) + (l % 3);
        const organic =
          Math.sin(theta * harmonic + this.flowTime * 1.65) * (14 + this.smoothMid * 38) +
          Math.cos(theta * (harmonic + 2) - this.flowTime * 1.15) * (10 + this.smoothBass * 30);

        const r = baseR + organic + mag * minDim * 0.11 + wave * minDim * 0.045;
        const lx = Math.cos(theta) * r * tiltX;
        const ly = Math.sin(theta) * r * tiltY;
        pts.push({
          x: lx * cosL - ly * sinL,
          y: lx * sinL + ly * cosL,
        });
      }

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 95%, 58%, ${0.16 + this.smoothBass * 0.16})`;
      ctx.lineWidth = 10 + this.smoothBass * 12;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 100%, 76%, ${0.56 + this.smoothBass * 0.36})`;
      ctx.lineWidth = 1.8 + (l === 0 ? this.beatPunch * 2.2 : 0.3);
      ctx.stroke();
    }

    ctx.restore();
    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
  }

  /**
   * Bars and Waves: Classic WMP Spectrum Bars + Floating Peak Caps + Live Oscilloscope Sky Wave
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
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#000000');
    bgGrad.addColorStop(0.68, `hsla(${baseHue}, 55%, 5%, 1)`);
    bgGrad.addColorStop(1, `hsla(${baseHue}, 60%, 9%, 1)`);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle beat-pulsing ambient horizon glow behind bars
    const glowGrad = ctx.createRadialGradient(w * 0.5, h * 0.72, 10, w * 0.5, h * 0.72, w * 0.55);
    glowGrad.addColorStop(0, `hsla(${baseHue}, 95%, 55%, ${0.14 + this.smoothBass * 0.22 + this.beatPunch * 0.14})`);
    glowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glowGrad;
    ctx.fillRect(0, 0, w, h);

    // Live floating WMP oscilloscope wave gliding across the upper sky
    const wavePts: Point2D[] = [];
    const waveSteps = 64;
    const waveCenterY = h * 0.23;
    for (let i = 0; i <= waveSteps; i++) {
      const frac = i / waveSteps;
      const sample = sampleSmoothWave(frame.timeData, frac * 0.85) * sens;
      const env = Math.sin(frac * Math.PI);
      wavePts.push({
        x: frac * w,
        y: waveCenterY + sample * h * 0.15 * (0.35 + 0.65 * env),
      });
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    traceSmoothSpline(ctx, wavePts, false);
    ctx.strokeStyle = `${palette[1]}44`;
    ctx.lineWidth = 8 + this.beatPunch * 5;
    ctx.stroke();
    traceSmoothSpline(ctx, wavePts, false);
    ctx.strokeStyle = palette[3];
    ctx.lineWidth = 1.9;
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
      // Fast-attack / silky-fall bar physics so beats snap cleanly
      this.smoothBars[i] = raw > this.smoothBars[i] ? this.smoothBars[i] * 0.42 + raw * 0.58 : this.smoothBars[i] * 0.82 + raw * 0.18;
      const val = this.smoothBars[i];

      const x = padX + i * (barW + gap);
      if (val >= this.peaks[i]) {
        if (val - this.peaks[i] > 0.22 && val > 0.65 && Math.random() < 0.45) {
          this.spawnSparkBurst(x + barW * 0.5, horizonY - val * maxBarH, 2, this.getHue(i * 3), 3.6, 'fountain');
        }
        this.peaks[i] = val;
        this.peakVel[i] = 0;
      } else {
        this.peakVel[i] += 0.0011;
        this.peaks[i] = Math.max(0, this.peaks[i] - this.peakVel[i]);
      }

      const barH = Math.max(3, val * maxBarH);
      const peakY = horizonY - this.peaks[i] * maxBarH - 6;
      crestPts.push({ x: x + barW * 0.5, y: peakY });

      const barHue = this.colorSpec.mode === 'cycle' ? (this.hueClock + (i / bars) * 95) % 360 : this.getHue((i / bars) * 35);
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

    this.updateAndDrawSparks(ctx, w, h, false);
  }

  /**
   * Bars and Waves: Scope (Authentic Morphing Phosphor CRT Oscilloscope — Horizontal / 3D Lissajous / Polar)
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

    // Subtle phosphor zoom-persistence smear reminiscent of classic WMP Scope
    const zoom = 1.008 + this.smoothBass * 0.018 + this.zoomKick * 0.012;
    const rot = this.spinDir * (this.morphWeights[1] + this.morphWeights[2]) * 0.009;
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.87, false);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // Morph weights: Stage 0 = Stereo Horizon Waves, Stage 1/3 = 3D Lissajous Knot, Stage 2 = Polar Orbital Scope
    const wHoriz = this.morphWeights[0];
    const wLissajous = this.morphWeights[1] + this.morphWeights[3];
    const wPolar = this.morphWeights[2];

    const ribbons = 3;
    const steps = 64;

    for (let r = 0; r < ribbons; r++) {
      const pts: Point2D[] = [];
      const amp = h * (0.34 - r * 0.055) * sens;
      const phaseOffset = r * 0.14;
      const knotA = 2 + (r % 2);
      const knotB = 3 + ((r + this.sceneStage) % 2);

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const sample1 = sampleSmoothWave(frame.timeData, (frac * 0.65 + phaseOffset) % 0.96);
        const sample2 = sampleSmoothWave(frame.timeData, (frac * 0.65 + phaseOffset + 0.25) % 0.96);
        const taper = Math.sin(frac * Math.PI);

        // 1. Classic horizontal scope
        const hx = frac * w;
        const hy =
          cy +
          Math.sin(frac * Math.PI * (2 + r) + this.flowTime * (1.4 - r * 0.28)) * h * 0.065 * taper +
          sample1 * amp * (0.28 + 0.72 * taper);

        // 2. Classic 3D CRT Lissajous harmonic knot
        const tAng = frac * Math.PI * 2 + this.swirlAngle * (r === 0 ? 0.6 : -0.45);
        const lRad = minDim * (0.3 - r * 0.045 + this.smoothBass * 0.09);
        const lx = cx + Math.sin(tAng * knotA + this.flowTime * 0.9) * lRad * 1.15 + sample1 * minDim * 0.16 * sens;
        const ly = cy + Math.cos(tAng * knotB - this.flowTime * 0.75) * lRad * 0.88 + sample2 * minDim * 0.16 * sens;

        // 3. Polar orbital oscilloscope ring
        const pAng = frac * Math.PI * 2 + this.swirlAngle * (r % 2 === 0 ? 0.5 : -0.4);
        const pRad = minDim * (0.2 + r * 0.075 + this.smoothBass * 0.07) + sample1 * minDim * 0.14 * sens;
        const px = cx + Math.cos(pAng) * pRad;
        const py = cy + Math.sin(pAng) * pRad;

        pts.push({
          x: hx * wHoriz + lx * wLissajous + px * wPolar,
          y: hy * wHoriz + ly * wLissajous + py * wPolar,
        });
      }

      const hue = this.getHue(r * 48);
      const strokeMain = this.colorSpec.mode === 'cycle' ? `hsl(${hue}, 98%, 66%)` : palette[r % palette.length];
      const strokeGlow = this.colorSpec.mode === 'cycle' ? `hsla(${hue}, 96%, 56%, 0.28)` : `${palette[r % palette.length]}40`;

      traceSmoothSpline(ctx, pts, wPolar > 0.6);
      ctx.strokeStyle = strokeGlow;
      ctx.lineWidth = r === 0 ? 14 + this.beatPunch * 8 : 8;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, wPolar > 0.6);
      ctx.strokeStyle = strokeMain;
      ctx.lineWidth = r === 0 ? 2.4 + this.beatPunch * 1.1 : 1.45;
      ctx.globalAlpha = r === 0 ? 0.96 : 0.62;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  /**
   * Water (Iconic Windows Media Player XP: Ambience Water)
   * Pure black pool with drifting bioluminescent orbs, multi-point raindrop splash ripples
   * colliding across the surface, wandering luminous center orb, and twin rippling horizon waves.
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
    const dyn = Math.min(1.5, 0.35 + this.smoothBass * 0.82 + this.beatPunch * 0.55);

    const orbX = cx + this.focalX * w * 0.24;
    const orbY = cy + this.focalY * h * 0.2;

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (216 + Math.sin(this.flowTime * 0.32) * 26 + 360) % 360
        : this.colorSpec.baseHue;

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

    if (fb && !reducedMotion) {
      ctx.save();
      ctx.globalAlpha = 0.885;
      ctx.imageSmoothingEnabled = true;
      const zoomX = 1.018 + this.smoothBass * 0.028 + this.zoomKick * 0.015;
      const zoomY = 1.022 + this.smoothMid * 0.03 + this.zoomKick * 0.012;
      const driftX = Math.sin(this.flowTime * 0.8) * 1.8;
      const driftY = Math.cos(this.flowTime * 0.92) * 1.6;
      const microRot = Math.sin(this.flowTime * 0.35) * 0.005 * this.spinDir;
      ctx.translate(orbX + driftX, orbY + driftY);
      ctx.rotate(microRot);
      ctx.scale(zoomX, zoomY);
      ctx.drawImage(this.feedbackCanvas, -orbX, -orbY, w, h);
      ctx.restore();
    }

    // Drifting bioluminescent underwater caustics orbs (authentic WMP Ambience glow)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 6; i++) {
      const o = this.orbs[i];
      const ox = cx + Math.sin(this.flowTime * o.freqX * 1.4 + o.phaseX) * w * 0.34;
      const oy = cy + Math.cos(this.flowTime * o.freqY * 1.4 + o.phaseY) * h * 0.28;
      const r = minDim * (0.08 + (i % 3) * 0.045) * (0.85 + this.smoothMid * 0.45);
      const og = ctx.createRadialGradient(ox, oy, 0, ox, oy, r);
      const oh = (baseHue + o.hueOffset * 0.35 + 360) % 360;
      og.addColorStop(0, `hsla(${oh}, 95%, 54%, ${0.09 + this.smoothBass * 0.08})`);
      og.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = og;
      ctx.beginPath();
      ctx.arc(ox, oy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Multi-point raindrop ripples: center drop on bass kicks + off-center colliding splashes on snares
    if (!reducedMotion && (this.beatPunch > 0.55 || this.snarePunch > 0.58 || this.ripples.length < 2) && this.ripples.length < 11) {
      const offCenter = this.snarePunch > this.beatPunch;
      const rxOff = offCenter ? (Math.random() - 0.5) * w * 0.56 : (orbX - cx) + (Math.random() - 0.5) * minDim * 0.08;
      const ryOff = offCenter ? (Math.random() - 0.5) * h * 0.44 : (orbY - cy) + (Math.random() - 0.5) * minDim * 0.08;
      this.ripples.push({
        r: minDim * (offCenter ? 0.035 : 0.11),
        alpha: offCenter ? 0.85 : 0.78,
        hue: (baseHue + (offCenter ? -16 : 6) + 360) % 360,
        cxOff: rxOff,
        cyOff: ryOff,
        wobbleSeed: Math.random() * Math.PI * 2,
      });
      if (this.beatPunch > 0.78) {
        this.spawnSparkBurst(cx + rxOff, cy + ryOff, 6, (baseHue - 14 + 360) % 360, minDim * 0.011, 'radial');
      }
    }

    // 1. Expanding colliding dark-refractive water splash rings
    ctx.save();
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += 2.2 + this.smoothBass * 5.4 + this.beatPunch * 2.8;
      rp.alpha *= 0.964;
      if (rp.alpha < 0.02 || rp.r > maxDim * 0.62) {
        this.ripples.splice(i, 1);
        continue;
      }

      const segs = 36;
      const pts: Point2D[] = [];
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const bin = frame.freqData[(s * 3 + 6) % 120] / 255;
        const lobe =
          Math.sin(ang * 9 + rp.wobbleSeed + this.flowTime * 1.5) * (rp.r * 0.085) +
          Math.cos(ang * 5 - this.flowTime * 1.1) * (rp.r * 0.055) +
          bin * minDim * 0.038 * sens;
        pts.push({
          x: cx + rp.cxOff + Math.cos(ang) * (rp.r + lobe),
          y: cy + rp.cyOff + Math.sin(ang) * (rp.r + lobe),
        });
      }

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(rp.hue + 10) % 360}, 95%, 8%, ${rp.alpha * 0.85})`;
      ctx.lineWidth = Math.max(5, minDim * 0.024);
      ctx.stroke();

      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(rp.hue - 10 + 360) % 360}, 98%, 68%, ${rp.alpha * 0.62})`;
      ctx.lineWidth = 2.0;
      ctx.stroke();
    }

    // 2. Scalloped liquid splash crown orbiting the wandering water orb
    const orbR = minDim * (0.15 + this.smoothBass * 0.075 + this.beatPunch * 0.04);
    const crownSegs = 48;
    const crownPts: Point2D[] = [];
    for (let i = 0; i < crownSegs; i++) {
      const ang = (i / crownSegs) * Math.PI * 2 + this.swirlAngle * 0.28;
      const freq = (frame.freqData[(i * 2 + 4) % 100] / 255) * sens;
      const wave = sampleSmoothWave(frame.timeData, i / crownSegs);
      const scallop =
        Math.sin(ang * 10 + this.flowTime * 1.8) * minDim * 0.024 +
        Math.cos(ang * 6 - this.flowTime * 1.15) * minDim * 0.018 +
        freq * minDim * 0.058 +
        wave * minDim * 0.03;
      const rr = orbR * 1.08 + scallop;
      crownPts.push({
        x: orbX + Math.cos(ang) * rr,
        y: orbY + Math.sin(ang) * rr,
      });
    }

    traceSmoothSpline(ctx, crownPts, true);
    ctx.strokeStyle = `hsla(${(baseHue + 8) % 360}, 95%, 7%, 0.88)`;
    ctx.lineWidth = Math.max(10, minDim * 0.042);
    ctx.stroke();

    traceSmoothSpline(ctx, crownPts, true);
    ctx.strokeStyle = `hsla(${(baseHue - 10 + 360) % 360}, 100%, 72%, ${0.42 + dyn * 0.3})`;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();

    // 3. Luminous center orb + twin shimmering water-surface horizon waves
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const sunGrad = ctx.createRadialGradient(orbX, orbY, 0, orbX, orbY, orbR * 1.2);
    sunGrad.addColorStop(0, `hsla(${(baseHue - 14 + 360) % 360}, 70%, 90%, ${0.56 + dyn * 0.3})`);
    sunGrad.addColorStop(0.42, `hsla(${(baseHue - 6 + 360) % 360}, 96%, 62%, ${0.4 + dyn * 0.24})`);
    sunGrad.addColorStop(0.78, `hsla(${baseHue}, 95%, 42%, ${0.14 + dyn * 0.1})`);
    sunGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbR * 1.2, 0, Math.PI * 2);
    ctx.fill();

    const steps = 68;
    for (let layer = 0; layer < 2; layer++) {
      const beamPts: Point2D[] = [];
      const amp = h * (0.055 + this.smoothMid * 0.12 + this.smoothBass * 0.06 - layer * 0.02) * sens;
      const yBase = orbY + (layer === 0 ? 0 : Math.sin(this.flowTime * 1.1) * h * 0.04);
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const sample = sampleSmoothWave(frame.timeData, (frac * 0.84 + layer * 0.12) % 0.96);
        const swell = Math.sin(frac * Math.PI * (2 + layer) + this.flowTime * (1.6 - layer * 0.45)) * h * 0.025;
        beamPts.push({
          x: frac * w,
          y: yBase + swell + sample * amp,
        });
      }

      traceSmoothSpline(ctx, beamPts, false);
      ctx.strokeStyle = `hsla(${(baseHue - layer * 18 + 360) % 360}, 96%, 56%, ${0.15 + dyn * 0.12})`;
      ctx.lineWidth = Math.max(12, minDim * (0.048 - layer * 0.015));
      ctx.lineCap = 'round';
      ctx.stroke();

      traceSmoothSpline(ctx, beamPts, false);
      ctx.strokeStyle = `rgba(225, 245, 255, ${(layer === 0 ? 0.56 : 0.34) + dyn * 0.3})`;
      ctx.lineWidth = layer === 0 ? 1.8 : 1.1;
      ctx.stroke();
    }

    ctx.restore();
    this.updateAndDrawSparks(ctx, w, h, reducedMotion);

    const vig = ctx.createRadialGradient(cx, cy, minDim * 0.28, cx, cy, maxDim * 0.72);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  /**
   * Starburst (Iconic Windows Media Player 11 Radial Supernova Starburst)
   * Explosive beat-kicking radial rays, dual counter-tilting 3D orbital waveform rings,
   * twisting electric core ribbons, sudden spin reversals, and supernova spark bursts.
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
    const dyn = Math.min(1.5, 0.34 + this.smoothBass * 0.82 + this.beatPunch * 0.62);

    const ox = cx + this.focalX * w * 0.16;
    const oy = cy + this.focalY * h * 0.14;

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (344 + Math.sin(this.flowTime * 0.35) * 32 + this.sceneStage * 18 + 360) % 360
        : this.colorSpec.baseHue;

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

    if (fb && !reducedMotion) {
      const zoom = 1.044 + this.smoothBass * 0.045 + this.zoomKick * 0.042;
      const microRot = this.spinDir * (0.006 + this.beatPunch * 0.012) * Math.sin(this.flowTime * 0.65);

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.87;
      ctx.translate(ox, oy);
      ctx.rotate(microRot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(this.feedbackCanvas, -ox, -oy, w, h);
      ctx.restore();
    }

    if (!reducedMotion && this.beatPunch > 0.72) {
      this.spawnSparkBurst(ox, oy, 11, (baseHue + 18) % 360, minDim * 0.022, 'radial');
    }

    const moodGrad = ctx.createRadialGradient(ox, oy, minDim * 0.02, ox, oy, maxDim * 0.56);
    moodGrad.addColorStop(0, `hsla(${baseHue}, 94%, 46%, ${0.16 + dyn * 0.18})`);
    moodGrad.addColorStop(0.45, `hsla(${baseHue}, 88%, 24%, ${0.08 + dyn * 0.1})`);
    moodGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = moodGrad;
    ctx.fillRect(0, 0, w, h);

    // 1. Velvet dark inner petal shadow ring
    ctx.save();
    const petalCount = 34;
    const innerPts: Point2D[] = [];
    for (let i = 0; i < petalCount; i++) {
      const ang = (i / petalCount) * Math.PI * 2 + this.swirlAngle * 0.25;
      const bin = (frame.freqData[(i * 3 + 2) % 120] / 255) * sens;
      const jagged =
        Math.sin(ang * 11 + this.flowTime * 1.6) * minDim * 0.054 +
        Math.cos(ang * 7 - this.flowTime * 1.2) * minDim * 0.04;
      const rr = minDim * (0.2 + this.smoothBass * 0.08 + this.beatPunch * 0.04) + jagged + bin * minDim * 0.075;
      innerPts.push({
        x: ox + Math.cos(ang) * rr,
        y: oy + Math.sin(ang) * rr,
      });
    }

    traceSmoothSpline(ctx, innerPts, true);
    ctx.strokeStyle = `hsla(${(baseHue + 356) % 360}, 95%, 10%, 0.78)`;
    ctx.lineWidth = Math.max(18, minDim * 0.085);
    ctx.stroke();

    // Dynamic supernova radial burst rays shooting outward
    ctx.globalCompositeOperation = 'lighter';
    const rayCount = 32;
    for (let r = 0; r < rayCount; r++) {
      const ang =
        (r / rayCount) * Math.PI * 2 +
        this.swirlAngle * 0.35 +
        Math.sin(this.flowTime * 0.65 + r) * 0.12;
      const energy = (frame.freqData[(r * 4 + 3) % 140] / 255) * sens;
      const innerR = minDim * (0.03 + energy * 0.03);
      const outerR = minDim * (0.18 + energy * 0.52 + this.smoothBass * 0.22 + this.beatPunch * 0.18);

      const rayGrad = ctx.createLinearGradient(
        ox + Math.cos(ang) * innerR,
        oy + Math.sin(ang) * innerR,
        ox + Math.cos(ang) * outerR,
        oy + Math.sin(ang) * outerR,
      );
      rayGrad.addColorStop(0, `hsla(${(baseHue + 20) % 360}, 98%, 82%, ${0.18 + energy * 0.34})`);
      rayGrad.addColorStop(0.45, `hsla(${baseHue}, 92%, 52%, ${0.12 + energy * 0.26})`);
      rayGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.strokeStyle = rayGrad;
      ctx.lineWidth = 2.5 + energy * 12 + this.beatPunch * 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ox + Math.cos(ang) * innerR, oy + Math.sin(ang) * innerR);
      ctx.lineTo(ox + Math.cos(ang) * outerR, oy + Math.sin(ang) * outerR);
      ctx.stroke();
    }

    // 2. Incandescent supernova center flare
    const coreR = minDim * (0.11 + this.smoothBass * 0.095 + this.beatPunch * 0.075);
    const coreGrad = ctx.createRadialGradient(ox, oy, 0, ox, oy, coreR);
    coreGrad.addColorStop(0, `rgba(255, 244, 248, ${0.46 + dyn * 0.38})`);
    coreGrad.addColorStop(0.42, `hsla(${baseHue}, 96%, 64%, ${0.3 + dyn * 0.28})`);
    coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(ox, oy, coreR, 0, Math.PI * 2);
    ctx.fill();

    // 3. Dual 3D-tumbling orbital waveform rings (classic WMP11 gyroscopic motion)
    const orbitSegs = 68;
    for (let ring = 0; ring < 2; ring++) {
      const orbitPts: Point2D[] = [];
      const tilt = (ring === 0 ? 1 : -1) * (this.swirlAngle * 0.42 + Math.sin(this.flowTime * 0.48 + ring) * 0.45);
      const cosT = Math.cos(tilt);
      const sinT = Math.sin(tilt);
      const flip3D = Math.cos(this.flowTime * (0.72 + ring * 0.31) + ring * 1.4);
      const rxBase = minDim * (0.2 + Math.abs(flip3D) * 0.16 + this.smoothMid * 0.08);
      const ryBase = minDim * (0.36 + this.smoothBass * 0.09 + this.beatPunch * 0.04);

      for (let i = 0; i < orbitSegs; i++) {
        const frac = i / orbitSegs;
        const ang = frac * Math.PI * 2;
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.92 + ring * 0.2) % 0.98);
        const jitter =
          wave * minDim * 0.068 * sens +
          Math.sin(ang * (5 + ring * 2) + this.flowTime * 2.0) * minDim * 0.018;
        const lx = Math.cos(ang) * (rxBase + jitter);
        const ly = Math.sin(ang) * (ryBase + jitter);
        orbitPts.push({
          x: ox + lx * cosT - ly * sinT,
          y: oy + lx * sinT + ly * cosT,
        });
      }

      const rHue = (baseHue + ring * 34) % 360;
      traceSmoothSpline(ctx, orbitPts, true);
      ctx.strokeStyle = `hsla(${rHue}, 96%, 62%, ${(ring === 0 ? 0.26 : 0.18) + dyn * 0.2})`;
      ctx.lineWidth = ring === 0 ? 7 : 5;
      ctx.stroke();

      traceSmoothSpline(ctx, orbitPts, true);
      ctx.strokeStyle = `rgba(255, 238, 244, ${(ring === 0 ? 0.62 : 0.42) + dyn * 0.3})`;
      ctx.lineWidth = ring === 0 ? 1.8 : 1.25;
      ctx.stroke();
    }

    // 4. Twisting rotating acoustic double-ribbon cutting across the core
    const ribbonCount = 2;
    const ribbonSteps = 46;
    const ribTilt = this.swirlAngle * 0.28 + Math.sin(this.flowTime * 0.45) * 0.55;
    const cosR = Math.cos(ribTilt);
    const sinR = Math.sin(ribTilt);
    for (let r = 0; r < ribbonCount; r++) {
      const rPts: Point2D[] = [];
      const phase = r * Math.PI * 0.85 + this.flowTime * (1.7 + r * 0.35);
      const spanH = minDim * 0.88;

      for (let i = 0; i <= ribbonSteps; i++) {
        const frac = i / ribbonSteps;
        const yOff = (frac - 0.5) * spanH;
        const env = Math.sin(frac * Math.PI);
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.72 + r * 0.18) % 0.96);
        const twist =
          Math.sin(frac * Math.PI * (4.5 + r * 1.5) + phase) * minDim * 0.12 * env +
          wave * minDim * (0.21 + this.smoothTreble * 0.14) * sens * (0.3 + 0.7 * env);
        rPts.push({
          x: ox + twist * cosR - yOff * sinR,
          y: oy + twist * sinR + yOff * cosR,
        });
      }

      traceSmoothSpline(ctx, rPts, false);
      ctx.strokeStyle = `hsla(${baseHue}, 98%, 62%, ${0.28 + dyn * 0.22})`;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.stroke();

      traceSmoothSpline(ctx, rPts, false);
      ctx.strokeStyle = `rgba(255, 244, 248, ${0.65 + dyn * 0.32})`;
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }

    ctx.restore();
    this.updateAndDrawSparks(ctx, w, h, reducedMotion);

    const vig = ctx.createRadialGradient(cx, cy, minDim * 0.26, cx, cy, maxDim * 0.74);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.58)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  /**
   * Firestorm (Classic WMP Molten Flame, Swirling Thermal Updrafts & Crackling Ember Sparks)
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
    const dyn = Math.min(1.5, 0.34 + this.smoothBass * 0.84 + this.beatPunch * 0.55);

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (16 + Math.sin(this.flowTime * 0.38) * 18 + 360) % 360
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

    // Dynamic whipping wind gusts & rising thermal convection smear
    const windGust = Math.sin(this.flowTime * 0.95) * 4.2 + Math.cos(this.flowTime * 2.1) * 2.4 * this.smoothMid;
    if (fb && !reducedMotion) {
      const lift = 4.2 + this.smoothBass * 9.5 + this.beatPunch * 6.5;
      const tilt = windGust * 0.0018;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.875;
      ctx.translate(cx + windGust, h * 0.62 - lift);
      ctx.rotate(tilt);
      ctx.scale(1.016 + this.smoothBass * 0.022, 1.036 + this.smoothMid * 0.032 + this.zoomKick * 0.018);
      ctx.drawImage(this.feedbackCanvas, -cx, -h * 0.62, w, h);
      ctx.restore();
    }

    // Launch rising glowing embers across the flame bed on beats and snares
    if (!reducedMotion && (this.beatPunch > 0.52 || this.snarePunch > 0.55 || Math.random() < 0.25)) {
      const burstCount = this.beatPunch > 0.72 ? 6 : 2;
      const spawnX = w * (0.15 + Math.random() * 0.7);
      this.spawnSparkBurst(spawnX, h * 0.86, burstCount, hotHue, minDim * 0.012, 'rising');
    }

    // Dark convective smoke vortex pockets carving roaring flame silhouettes
    ctx.save();
    for (let k = 0; k < 3; k++) {
      const smokePts: Point2D[] = [];
      const steps = 28;
      const baseY = h * (0.62 - k * 0.16);
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const n =
          Math.sin(frac * Math.PI * (3 + k) + this.flowTime * (1.45 + k * 0.42)) * h * 0.058;
        smokePts.push({
          x: frac * w,
          y: baseY + n,
        });
      }
      traceSmoothSpline(ctx, smokePts, false);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.36)';
      ctx.lineWidth = Math.max(18, minDim * 0.085);
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const coreGrad = ctx.createRadialGradient(
      cx + windGust * 14,
      h * 0.94,
      0,
      cx,
      h * 0.88,
      Math.max(w, h) * 0.52,
    );
    coreGrad.addColorStop(0, `hsla(${baseHue}, 98%, 52%, ${0.24 + dyn * 0.24})`);
    coreGrad.addColorStop(0.5, `hsla(${emberHue}, 95%, 28%, ${0.12 + dyn * 0.12})`);
    coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = coreGrad;
    ctx.fillRect(0, 0, w, h);

    // 3 roaring acoustic flame ribbons + wandering plasma flame-whirl plumes
    const steps = 58;
    for (let layer = 0; layer < 3; layer++) {
      const pts: Point2D[] = [];
      const baseY = h * (0.82 - layer * 0.085);
      const waveAmp = h * (0.16 + this.smoothBass * 0.28 + this.beatPunch * 0.14 - layer * 0.025) * sens;

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const bin = (frame.freqData[Math.floor(frac * 96) + layer * 10] / 255) * sens;
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.78 + layer * 0.09) % 0.96);
        const tongue = Math.abs(Math.sin(frac * Math.PI * (3.5 + layer * 1.2) + this.flowTime * (2.1 - layer * 0.28)));
        const taper = 0.22 + 0.78 * Math.sin(frac * Math.PI);
        pts.push({
          x: frac * w + Math.sin(this.flowTime * 1.4 + frac * 6) * 8,
          y: baseY - (bin * waveAmp * 1.3 + tongue * h * 0.095 * taper) + wave * h * 0.075 * sens,
        });
      }

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${layer === 0 ? emberHue : baseHue}, 100%, ${layer === 2 ? 64 : 50}%, ${0.18 + dyn * 0.16})`;
      ctx.lineWidth = Math.max(14, minDim * (0.055 - layer * 0.01));
      ctx.stroke();

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle =
        layer === 0
          ? `hsla(${hotHue}, 100%, 82%, ${0.52 + dyn * 0.38})`
          : `hsla(${hotHue}, 100%, 68%, ${0.34 + dyn * 0.26})`;
      ctx.lineWidth = layer === 0 ? 2.2 : 1.45;
      ctx.stroke();
    }

    ctx.restore();
    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
  }

  /**
   * Aurora (Classic WMP Northern Lights — Sweeping 3D Diagonal Polar Curtains & Ionized Shimmer Rays)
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
    const dyn = Math.min(1.45, 0.34 + this.smoothMid * 0.78 + this.smoothBass * 0.5 + this.beatPunch * 0.35);

    const primaryHue =
      this.colorSpec.mode === 'cycle'
        ? (156 + Math.sin(this.flowTime * 0.28) * 34 + 360) % 360
        : this.colorSpec.baseHue;
    const secondaryHue =
      this.colorSpec.mode === 'cycle'
        ? (272 + Math.cos(this.flowTime * 0.24) * 38 + 360) % 360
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

    // Sweeping polar curtain smear shifting direction smoothly across stages
    if (fb && !reducedMotion) {
      const driftX = Math.sin(this.flowTime * 0.58) * 3.2;
      const liftY = 2.4 + this.smoothMid * 4.2 + this.beatPunch * 2.2;
      const tilt = Math.sin(this.flowTime * 0.3) * 0.006 * this.spinDir;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.895;
      ctx.translate(cx + driftX, cy - liftY);
      ctx.rotate(tilt);
      ctx.scale(1.01 + this.smoothBass * 0.016, 1.026 + this.smoothMid * 0.022);
      ctx.drawImage(this.feedbackCanvas, -cx, -cy, w, h);
      ctx.restore();
    }

    // Subtle twinkling polar starfield in upper sky
    ctx.save();
    for (let i = 0; i < 36; i++) {
      const s = this.stars[i];
      const sx = ((s.x * 0.5 + 0.5) * w + this.flowTime * 4 * (i % 3 + 1)) % w;
      const sy = ((s.y * 0.5 + 0.5) * h * 0.72 + h) % (h * 0.72);
      const twinkle = 0.25 + 0.75 * Math.abs(Math.sin(this.flowTime * 2.2 + i * 1.7));
      ctx.fillStyle = `rgba(215, 240, 255, ${(twinkle * (0.28 + this.smoothTreble * 0.45)).toFixed(3)})`;
      ctx.fillRect(sx, sy, 1.6, 1.6);
    }
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const curtains = 4;
    const steps = 52;
    const diagonalSlope = Math.sin(this.flowTime * 0.35) * h * 0.16;

    for (let c = 0; c < curtains; c++) {
      const hue = c % 2 === 0 ? primaryHue : secondaryHue;
      const baseY = h * (0.34 + c * 0.135);
      const pts: Point2D[] = [];
      const phase = this.flowTime * (0.85 - c * 0.12) * this.spinDir + c * 1.6;

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.7 + c * 0.14) % 0.95);
        const freq = (frame.freqData[(i * 2 + c * 14) % 140] / 255) * sens;
        const billow =
          Math.sin(frac * Math.PI * (2.4 + c * 0.55) + phase) * h * 0.145 +
          Math.cos(frac * Math.PI * 4.2 - phase * 0.8) * h * 0.06;
        const diag = (frac - 0.5) * diagonalSlope * (c % 2 === 0 ? 1 : -0.7);
        pts.push({
          x: frac * w,
          y: baseY + diag + billow + wave * h * 0.115 * sens - freq * h * 0.085,
        });
      }

      // Shimmering vertical ionized curtain pillars rising from the aurora ribbon
      const rayStep = 4;
      for (let i = 2; i < pts.length - 2; i += rayStep) {
        const p = pts[i];
        const bin = (frame.freqData[(i * 3 + c * 12) % 150] / 255) * sens;
        const rayH = h * (0.14 + bin * 0.24 + this.smoothMid * 0.12);
        const rg = ctx.createLinearGradient(p.x, p.y, p.x + Math.sin(this.flowTime + i) * 14, p.y - rayH);
        rg.addColorStop(0, `hsla(${hue}, 100%, 66%, ${0.12 + bin * 0.2})`);
        rg.addColorStop(0.55, `hsla(${secondaryHue}, 95%, 54%, ${0.05 + bin * 0.08})`);
        rg.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.strokeStyle = rg;
        ctx.lineWidth = Math.max(4, w / 52);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + Math.sin(this.flowTime * 0.8 + i) * 14, p.y - rayH);
        ctx.stroke();
      }

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${hue}, 96%, 56%, ${0.16 + dyn * 0.16})`;
      ctx.lineWidth = Math.max(10, minDim * 0.036);
      ctx.stroke();

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(hue + 14) % 360}, 100%, 80%, ${c === 0 ? 0.56 + dyn * 0.32 : 0.36 + dyn * 0.24})`;
      ctx.lineWidth = c === 0 ? 2.0 : 1.35;
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Solar Eclipse (Classic WMP Dark Eclipse Disk, Looping Magnetic Prominence Arches & CME Sparks)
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
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.5, 0.34 + this.smoothBass * 0.82 + this.beatPunch * 0.58);

    const ox = cx + this.focalX * w * 0.1;
    const oy = cy + this.focalY * h * 0.08;

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (28 + Math.sin(this.flowTime * 0.28) * 20 + 360) % 360
        : this.colorSpec.baseHue;
    const flareHue = (baseHue + 20) % 360;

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

    if (fb && !reducedMotion) {
      const zoom = 1.038 + this.smoothBass * 0.038 + this.zoomKick * 0.032;
      const rot = this.spinDir * (0.005 + this.snarePunch * 0.009) * Math.sin(this.flowTime * 0.45);

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.87;
      ctx.translate(ox, oy);
      ctx.rotate(rot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(this.feedbackCanvas, -ox, -oy, w, h);
      ctx.restore();
    }

    const eclipseR = minDim * (0.19 + this.smoothBass * 0.028 + this.beatPunch * 0.018);

    // Coronal mass ejection sparks bursting off the solar rim on heavy beats
    if (!reducedMotion && this.beatPunch > 0.72) {
      const ejectAng = this.flowTime * 1.4;
      this.spawnSparkBurst(
        ox + Math.cos(ejectAng) * eclipseR,
        oy + Math.sin(ejectAng) * eclipseR,
        9,
        flareHue,
        minDim * 0.017,
        'orbital',
      );
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1. Looping magnetic solar prominence arches curving out and back into the rim
    const archCount = 5;
    for (let a = 0; a < archCount; a++) {
      const aStart = (a / archCount) * Math.PI * 2 + this.swirlAngle * 0.35;
      const span = 0.42 + this.smoothMid * 0.25;
      const aEnd = aStart + span;
      const aMid = (aStart + aEnd) * 0.5;
      const bin = (frame.freqData[a * 16 + 4] / 255) * sens;
      const archH = eclipseR + minDim * (0.09 + bin * 0.22 + this.smoothBass * 0.12);

      ctx.beginPath();
      ctx.moveTo(ox + Math.cos(aStart) * eclipseR * 0.96, oy + Math.sin(aStart) * eclipseR * 0.96);
      ctx.quadraticCurveTo(
        ox + Math.cos(aMid) * archH,
        oy + Math.sin(aMid) * archH,
        ox + Math.cos(aEnd) * eclipseR * 0.96,
        oy + Math.sin(aEnd) * eclipseR * 0.96,
      );
      ctx.strokeStyle = `hsla(${baseHue}, 100%, 56%, ${0.22 + bin * 0.35})`;
      ctx.lineWidth = 4 + bin * 8;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.strokeStyle = `hsla(${flareHue}, 100%, 84%, ${0.42 + bin * 0.38})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // 2. Dynamic coronal plasma rays erupting outward
    const rays = 38;
    for (let i = 0; i < rays; i++) {
      const ang = (i / rays) * Math.PI * 2 + this.swirlAngle * 0.24;
      const bin = (frame.freqData[(i * 3 + 2) % 140] / 255) * sens;
      const len = minDim * (0.1 + bin * 0.44 + this.smoothBass * 0.16 + this.beatPunch * 0.14);
      const sx = ox + Math.cos(ang) * (eclipseR * 0.94);
      const sy = oy + Math.sin(ang) * (eclipseR * 0.94);
      const ex = ox + Math.cos(ang + Math.sin(this.flowTime * 1.2 + i) * 0.12) * (eclipseR + len);
      const ey = oy + Math.sin(ang + Math.sin(this.flowTime * 1.2 + i) * 0.12) * (eclipseR + len);

      const g = ctx.createLinearGradient(sx, sy, ex, ey);
      g.addColorStop(0, `hsla(${flareHue}, 100%, 80%, ${0.24 + bin * 0.4})`);
      g.addColorStop(0.45, `hsla(${baseHue}, 98%, 50%, ${0.14 + bin * 0.26})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.strokeStyle = g;
      ctx.lineWidth = 2.4 + bin * 11;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }

    // 3. Blazing acoustic coronal wave ring
    const segs = 72;
    const coronaPts: Point2D[] = [];
    for (let i = 0; i < segs; i++) {
      const frac = i / segs;
      const ang = frac * Math.PI * 2;
      const wave = sampleSmoothWave(frame.timeData, frac * 0.92);
      const freq = (frame.freqData[(i * 2) % 128] / 255) * sens;
      const prominence =
        Math.max(0, Math.sin(ang * 4 + this.flowTime * 1.2)) * minDim * 0.065 * (0.35 + this.smoothMid) +
        freq * minDim * 0.075 +
        wave * minDim * 0.042;
      const r = eclipseR * 1.02 + Math.max(0, prominence);
      coronaPts.push({
        x: ox + Math.cos(ang) * r,
        y: oy + Math.sin(ang) * r,
      });
    }

    traceSmoothSpline(ctx, coronaPts, true);
    ctx.strokeStyle = `hsla(${baseHue}, 100%, 54%, ${0.34 + dyn * 0.26})`;
    ctx.lineWidth = Math.max(8, minDim * 0.03);
    ctx.stroke();

    traceSmoothSpline(ctx, coronaPts, true);
    ctx.strokeStyle = `rgba(255, 246, 226, ${0.62 + dyn * 0.34})`;
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Twin orbiting diamond-ring solar flares
    for (let d = 0; d < 2; d++) {
      const diamondAng = this.flowTime * (d === 0 ? 0.55 : -0.38) + d * Math.PI * 0.85 - Math.PI * 0.28;
      const dx = ox + Math.cos(diamondAng) * eclipseR;
      const dy = oy + Math.sin(diamondAng) * eclipseR;
      const flareR = minDim * ((d === 0 ? 0.08 : 0.055) + this.smoothTreble * 0.1 + this.beatPunch * 0.09);
      const diamondGrad = ctx.createRadialGradient(dx, dy, 0, dx, dy, flareR);
      diamondGrad.addColorStop(0, `rgba(255, 252, 242, ${0.7 + this.beatPunch * 0.28})`);
      diamondGrad.addColorStop(0.35, `hsla(${flareHue}, 100%, 68%, 0.48)`);
      diamondGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = diamondGrad;
      ctx.beginPath();
      ctx.arc(dx, dy, flareR, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    this.updateAndDrawSparks(ctx, w, h, reducedMotion);

    // Pitch-black velvet eclipse core disk
    ctx.save();
    const diskGrad = ctx.createRadialGradient(ox, oy, eclipseR * 0.72, ox, oy, eclipseR);
    diskGrad.addColorStop(0, '#000000');
    diskGrad.addColorStop(0.9, '#020205');
    diskGrad.addColorStop(1, `hsla(${baseHue}, 95%, 18%, 0.95)`);
    ctx.fillStyle = diskGrad;
    ctx.beginPath();
    ctx.arc(ox, oy, eclipseR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const vig = ctx.createRadialGradient(cx, cy, minDim * 0.3, cx, cy, maxDim * 0.74);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.52)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  /**
   * Kaleidoscope (Classic WMP Stained-Glass Morphing Prism — Dynamic Folds & Breathe In/Out Warp)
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
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.5, 0.34 + this.smoothBass * 0.8 + this.beatPunch * 0.54);

    const ox = cx + this.focalX * w * 0.14;
    const oy = cy + this.focalY * h * 0.12;

    if (this.feedbackCanvas.width !== w || this.feedbackCanvas.height !== h) {
      this.feedbackCanvas.width = w;
      this.feedbackCanvas.height = h;
    }
    const fb = this.feedbackCtx;
    if (fb) {
      fb.clearRect(0, 0, w, h);
      fb.drawImage(ctx.canvas, 0, 0, w, h);
    }

    const baseHue = this.getHue(0);

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Alternates between hypnotic outward bloom & inward prism collapse across stages
    if (fb && !reducedMotion) {
      const collapse = this.morphWeights[2] > 0.5;
      const zoom = collapse
        ? 0.982 - this.smoothBass * 0.016
        : 1.024 + this.smoothBass * 0.034 + this.zoomKick * 0.022;
      const rot = this.spinDir * (0.014 + this.smoothMid * 0.016) * Math.sin(this.flowTime * 0.42 + 0.6);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.89;
      ctx.translate(ox, oy);
      ctx.rotate(rot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(this.feedbackCanvas, -ox, -oy, w, h);
      ctx.restore();
    }

    // Morphing symmetry folds (6 <-> 8 <-> 10)
    const folds = Math.max(6, Math.round(this.symmetrySmooth) + 2);
    const segs = 26;
    const petalPts: Point2D[] = [];
    for (let i = 0; i <= segs; i++) {
      const frac = i / segs;
      const wave = sampleSmoothWave(frame.timeData, frac * 0.78);
      const freq = (frame.freqData[(i * 3 + 4) % 120] / 255) * sens;
      const r = minDim * (0.04 + frac * (0.36 + this.smoothBass * 0.18 + this.beatPunch * 0.07));
      const ang =
        Math.sin(frac * Math.PI * (1.8 + this.morphWeights[1] * 1.4) + this.flowTime * 1.35) * 0.52 +
        wave * 0.38 * sens +
        freq * 0.16;
      petalPts.push({
        x: Math.cos(ang) * r,
        y: Math.sin(ang) * r,
      });
    }

    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(this.swirlAngle * 0.55);

    for (let f = 0; f < folds; f++) {
      const sliceAng = (f / folds) * Math.PI * 2;
      const hue = this.getHue(f * 32 + this.sceneStage * 40);

      for (const mirror of [1, -1]) {
        ctx.save();
        ctx.rotate(sliceAng);
        ctx.scale(1, mirror);

        traceSmoothSpline(ctx, petalPts, false);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.lineWidth = Math.max(12, minDim * 0.036);
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.globalCompositeOperation = 'lighter';
        traceSmoothSpline(ctx, petalPts, false);
        ctx.strokeStyle = `hsla(${hue}, 96%, 54%, ${0.24 + dyn * 0.22})`;
        ctx.lineWidth = Math.max(6, minDim * 0.02);
        ctx.stroke();

        traceSmoothSpline(ctx, petalPts, false);
        ctx.strokeStyle = `hsla(${(hue + 24) % 360}, 98%, 86%, ${0.46 + dyn * 0.34})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.restore();
      }
    }

    // Counter-rotating inner crystal jewel ring
    ctx.globalCompositeOperation = 'lighter';
    ctx.rotate(-this.swirlAngle * 1.25);
    const gemR = minDim * (0.095 + this.smoothBass * 0.065 + this.beatPunch * 0.035);
    const gemGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, gemR);
    gemGrad.addColorStop(0, `hsla(${baseHue}, 85%, 88%, ${0.52 + dyn * 0.3})`);
    gemGrad.addColorStop(0.5, `hsla(${(baseHue + 45) % 360}, 96%, 54%, ${0.28 + dyn * 0.2})`);
    gemGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gemGrad;
    ctx.beginPath();
    ctx.arc(0, 0, gemR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    const vig = ctx.createRadialGradient(cx, cy, minDim * 0.28, cx, cy, maxDim * 0.74);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  /**
   * Plenoptic: Starlight (Banking Cosmic Warp Flight, Drifting Nebula Clouds & Comet Bursts)
   */
  private renderPlenoptic(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    _sens: number,
    reducedMotion: boolean,
  ): void {
    ctx.fillStyle = `rgba(0, 2, 10, ${0.18 - Math.min(0.06, this.beatPunch * 0.05)})`;
    ctx.fillRect(0, 0, w, h);

    // Banking cosmic vanishing point swooping through deep space
    const cx = w * 0.5 + this.focalX * w * 0.38;
    const cy = h * 0.5 + this.focalY * h * 0.32;
    const minDim = Math.min(w, h);
    const speed = reducedMotion
      ? 0.0025
      : 0.006 + this.smoothBass * 0.024 + this.beatPunch * 0.02 + frame.beat * 0.01;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // Drifting cosmic nebula mist blooms around the vanishing point
    for (let n = 0; n < 3; n++) {
      const ang = this.flowTime * (0.28 + n * 0.14) * this.spinDir + n * 2.1;
      const nx = cx + Math.cos(ang) * minDim * 0.22;
      const ny = cy + Math.sin(ang * 1.2) * minDim * 0.18;
      const nr = minDim * (0.26 + this.smoothMid * 0.16);
      const ng = ctx.createRadialGradient(nx, ny, 0, nx, ny, nr);
      ng.addColorStop(0, `hsla(${this.getHue(n * 72)}, 90%, 54%, ${0.07 + this.smoothBass * 0.08})`);
      ng.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = ng;
      ctx.beginPath();
      ctx.arc(nx, ny, nr, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!reducedMotion && this.beatPunch > 0.78) {
      this.spawnSparkBurst(cx, cy, 7, this.getHue(45), minDim * 0.018, 'radial');
    }

    for (const s of this.stars) {
      const prevZ = s.z;
      s.z -= speed;
      if (s.z <= 0.03) {
        s.x = (Math.random() - 0.5) * 2.3;
        s.y = (Math.random() - 0.5) * 2.3;
        s.z = 1.0;
        continue;
      }

      const swirl =
        (1 - s.z) * 0.58 * s.curve * this.spinDir + Math.sin(this.flowTime * 0.65) * 0.24;
      const cosS = Math.cos(swirl);
      const sinS = Math.sin(swirl);
      const rx = s.x * cosS - s.y * sinS;
      const ry = s.x * sinS + s.y * cosS;

      const sx = cx + (rx / s.z) * (w * 0.45);
      const sy = cy + (ry / s.z) * (h * 0.45);
      const px = cx + (s.x / prevZ) * (w * 0.45);
      const py = cy + (s.y / prevZ) * (h * 0.45);
      const mx = (sx + px) * 0.5 + (sy - py) * 0.3 * s.curve;
      const my = (sy + py) * 0.5 - (sx - px) * 0.3 * s.curve;

      const alpha = Math.min(0.98, (1 - s.z) * 1.35);
      const hue = this.getHue(s.hueOffset + (1 - s.z) * 55);
      ctx.strokeStyle = `hsla(${hue}, 94%, 80%, ${alpha})`;
      ctx.lineWidth = Math.max(1.2, (1 - s.z) * (2.6 + this.smoothTreble * 2.2 + this.beatPunch * 1.2));
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(mx, my, sx, sy);
      ctx.stroke();
    }

    ctx.restore();
    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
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
   * Electric Nebula (Swirling Deep-Space Plasma Clouds, Branched Lightning & Audio Arcs)
   * Uses smalltiled_electric_nebula + smoky displacement clouds layered over pure black.
   */
  private renderElectricNebula(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5 + this.focalX * w * 0.16;
    const cy = h * 0.5 + this.focalY * h * 0.14;
    const minDim = Math.min(w, h);
    const dyn = Math.min(1.45, 0.34 + this.smoothBass * 0.8 + this.beatPunch * 0.58);
    const pullPhase = this.morphWeights[2] * 0.85;

    const nebulaImg = textureBank.getImage('electricNebula');
    const smokeImg = textureBank.getImage('smokeCloud');

    const fbZoom =
      (pullPhase > 0.45
        ? 0.985 - this.smoothBass * 0.018
        : 1.018 + this.smoothBass * 0.028) +
      this.zoomKick * 0.032;

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      (Math.sin(this.flowTime * 0.42) * 0.014 + this.snarePunch * 0.012) * this.spinDir,
      Math.cos(this.flowTime * 0.48) * 1.4,
      Math.sin(this.flowTime * 0.41) * 1.2,
      0.85,
      reducedMotion,
      cx,
      cy,
    );

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (255 + Math.sin(this.flowTime * 0.32) * 58 + this.hueClock * 0.25 + 360) % 360
        : this.colorSpec.baseHue;

    // Dual counter-rotating seamless nebula sheets with beat-driven surge
    if (nebulaImg) {
      const drift1 = this.flowTime * 38 * this.spinDir;
      const drift2 = -this.flowTime * 29 * this.spinDir;
      const scale1 = (minDim / 220) * (0.94 + this.smoothBass * 0.24 + this.beatPunch * 0.12);
      const scale2 = (minDim / 180) * (1.16 - this.smoothMid * 0.16 + this.snarePunch * 0.1);

      this.drawTiledTexture(
        ctx,
        nebulaImg,
        w,
        h,
        drift1,
        Math.sin(this.flowTime * 0.45) * 95,
        scale1,
        this.swirlAngle * 0.24 * this.spinDir,
        0.32 + dyn * 0.22,
        'screen',
      );
      this.drawTiledTexture(
        ctx,
        nebulaImg,
        w,
        h,
        Math.cos(this.flowTime * 0.38) * 85,
        drift2,
        scale2,
        -this.swirlAngle * 0.19 * this.spinDir + 0.8,
        0.22 + dyn * 0.18,
        'lighter',
      );
    }

    if (smokeImg) {
      this.drawTiledTexture(
        ctx,
        smokeImg,
        w,
        h,
        -this.flowTime * 20 * this.spinDir,
        this.flowTime * 24,
        (minDim / 320) * (1.0 + this.smoothMid * 0.26),
        this.swirlAngle * 0.11 * this.spinDir,
        0.13 + this.smoothMid * 0.12,
        'screen',
      );
    }

    // Color-picker tinting when user locks a specific color
    if (this.colorSpec.mode === 'fixed') {
      ctx.save();
      ctx.globalCompositeOperation = 'color';
      ctx.fillStyle = `hsla(${baseHue}, 90%, 48%, 0.78)`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Crackling curved electrical plasma ribbons + beat/snare lightning bolts
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const arcCount = 3 + (this.morphWeights[1] > 0.45 ? 1 : 0);
    const steps = 48;
    for (let a = 0; a < arcCount; a++) {
      const pts: Point2D[] = [];
      const angleBase =
        this.swirlAngle * (a % 2 === 0 ? 0.38 : -0.29) * this.spinDir +
        (a * Math.PI) / arcCount;
      const cosA = Math.cos(angleBase);
      const sinA = Math.sin(angleBase);
      const span = minDim * (0.48 + this.smoothBass * 0.16 + this.beatPunch * 0.08);

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const along = (frac - 0.5) * span * 2;
        const env = Math.sin(frac * Math.PI);
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.8 + a * 0.17) % 0.96);
        const freq = (frame.freqData[(i * 2 + a * 18) % 140] / 255) * sens;
        const crackle =
          (this.snarePunch > 0.25 || this.beatPunch > 0.45) && !reducedMotion
            ? Math.sin(i * 17.3 + this.flowTime * 42 + a * 9) * minDim * 0.036 * Math.max(this.snarePunch, this.beatPunch)
            : 0;
        const bend =
          (wave * minDim * 0.2 * sens +
            Math.sin(frac * Math.PI * 4 + this.flowTime * 2.6 + a) * minDim * 0.052 +
            crackle) *
          env *
          (0.65 + freq * 0.75);
        pts.push({
          x: cx + cosA * along - sinA * bend,
          y: cy + sinA * along + cosA * bend,
        });
      }

      const arcHue = (baseHue + a * 28) % 360;
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${arcHue}, 95%, 56%, ${0.14 + dyn * 0.17})`;
      ctx.lineWidth = 6.5 + this.smoothBass * 7 + this.beatPunch * 4;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(arcHue + 18) % 360}, 100%, 84%, ${0.4 + dyn * 0.32})`;
      ctx.lineWidth = 1.6 + this.snarePunch * 1.1;
      ctx.stroke();
    }

    // Sudden branched lightning strikes across the nebula on snare / heavy beat drops
    if (!reducedMotion && (this.snarePunch > 0.48 || this.beatPunch > 0.65)) {
      const boltIntensity = Math.max(this.snarePunch, this.beatPunch);
      const bolts = this.beatPunch > 0.72 ? 2 : 1;
      for (let b = 0; b < bolts; b++) {
        const boltAngle = this.flowTime * 7.3 + b * 2.7 + this.swirlAngle;
        let bx = cx;
        let by = cy;
        const segs = 10;
        const segLen = (minDim * (0.44 + boltIntensity * 0.18)) / segs;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        for (let s = 1; s <= segs; s++) {
          const jitter = (Math.sin(s * 13.7 + this.flowTime * 60 + b * 5) * 0.58) * segLen;
          bx += Math.cos(boltAngle) * segLen - Math.sin(boltAngle) * jitter;
          by += Math.sin(boltAngle) * segLen + Math.cos(boltAngle) * jitter;
          ctx.lineTo(bx, by);
        }
        ctx.strokeStyle = `hsla(${(baseHue + 35) % 360}, 100%, 72%, ${boltIntensity * 0.32})`;
        ctx.lineWidth = 6.5;
        ctx.stroke();
        ctx.strokeStyle = `hsla(${(baseHue + 45) % 360}, 100%, 92%, ${boltIntensity * 0.78})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
      if (this.beatPunch > 0.74) {
        this.spawnSparkBurst(cx, cy, 8, (baseHue + 28) % 360, minDim * 0.016, 'orbital');
      }
    }
    ctx.restore();

    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
    this.drawDarkVignette(ctx, w, h, 0.22, 0.72);
  }

  /**
   * Planet Earth (Real-Time 3D Spinning Globe in Deep Space)
   * Combines day Earth, night city lights, drifting clouds, Milky Way starfield,
   * atmospheric rim glow, dual counter-tilting 3D frequency rings, and deep-space comets.
   */
  private renderPlanetEarth(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    // Gentle orbital camera sway so the globe floats dynamically in deep space
    const cx = w * 0.5 + this.focalX * w * 0.09;
    const cy = h * 0.5 + this.focalY * h * 0.08;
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

    // Pure pitch-black deep space + slowly drifting Milky Way panorama
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    if (starsImg) {
      this.drawTiledTexture(
        ctx,
        starsImg,
        w,
        h,
        -this.flowTime * 13 * this.spinDir - this.focalX * 42,
        Math.sin(this.flowTime * 0.16) * 22 - this.focalY * 32,
        Math.max(w / Math.max(1, starsImg.naturalWidth), h / Math.max(1, starsImg.naturalHeight)) * (1.16 + this.beatPunch * 0.03),
        Math.sin(this.flowTime * 0.09) * 0.06,
        0.55 + this.smoothTreble * 0.24,
        'screen',
      );
    }

    // Launch occasional deep-space shooting comet sparks on snare/beat peaks
    if (!reducedMotion && (this.snarePunch > 0.66 || this.beatPunch > 0.8)) {
      const edgeAngle = this.flowTime * 2.3 + this.swirlAngle;
      const sx = cx + Math.cos(edgeAngle) * minDim * 0.42;
      const sy = cy + Math.sin(edgeAngle) * minDim * 0.36;
      this.spawnSparkBurst(sx, sy, 4, auroraHue, minDim * 0.015, 'orbital');
    }

    const globeRadius =
      minDim * (0.28 + this.smoothBass * 0.024 + this.beatPunch * 0.018);
    const ringSegs = 96;

    // Primary equatorial orbit ring + secondary morphing polar aurora orbit ring
    const ringSpecs = [
      {
        tiltX: 0.3 + Math.sin(this.flowTime * 0.38) * 0.12 + this.morphWeights[1] * 0.16,
        roll: -0.28 + Math.cos(this.flowTime * 0.31) * 0.14 * this.spinDir,
        radius: globeRadius * (1.42 + this.smoothMid * 0.09 + this.beatPunch * 0.05),
        hue: rimHue,
        freqOffset: 0,
        alphaScale: 1.0,
      },
      {
        tiltX: 0.24 + Math.cos(this.flowTime * 0.44) * 0.14 + this.morphWeights[3] * 0.18,
        roll: 0.62 + Math.sin(this.flowTime * 0.27) * 0.22 * this.spinDir,
        radius: globeRadius * (1.6 + this.smoothTreble * 0.1 + this.snarePunch * 0.06),
        hue: auroraHue,
        freqOffset: 36,
        alphaScale: 0.55 + (this.morphWeights[1] + this.morphWeights[3]) * 0.45,
      },
    ];

    const buildOrbitRing = (
      spec: (typeof ringSpecs)[number],
      half: 'back' | 'front',
    ) => {
      const pts: Point2D[] = [];
      const startI = half === 'back' ? ringSegs / 2 : 0;
      const endI = half === 'back' ? ringSegs : ringSegs / 2;
      const cosRoll = Math.cos(spec.roll);
      const sinRoll = Math.sin(spec.roll);

      for (let i = startI; i <= endI; i++) {
        const theta = (i / ringSegs) * Math.PI * 2 + this.swirlAngle * 0.12 * this.spinDir;
        const bin = (frame.freqData[(i * 2 + spec.freqOffset) % 128] / 255) * sens;
        const wave = sampleSmoothWave(frame.timeData, (i / ringSegs) % 0.98);
        const r =
          spec.radius +
          bin * minDim * 0.062 +
          wave * minDim * 0.028 * sens;
        const x3 = Math.cos(theta) * r;
        const y3 = Math.sin(theta) * r * spec.tiltX;
        pts.push({
          x: cx + x3 * cosRoll - y3 * sinRoll,
          y: cy + x3 * sinRoll + y3 * cosRoll,
        });
      }
      return pts;
    };

    // Draw back halves of 3D orbiting frequency rings BEHIND Earth
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const spec of ringSpecs) {
      const backPts = buildOrbitRing(spec, 'back');
      traceSmoothSpline(ctx, backPts, false);
      ctx.strokeStyle = `hsla(${spec.hue}, 92%, 52%, ${(0.14 + dyn * 0.14) * spec.alphaScale})`;
      ctx.lineWidth = 7;
      ctx.stroke();
      traceSmoothSpline(ctx, backPts, false);
      ctx.strokeStyle = `hsla(${(spec.hue + 18) % 360}, 95%, 74%, ${(0.28 + dyn * 0.22) * spec.alphaScale})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();

    // Soft atmospheric outer glow + beat shockwave halo behind the globe
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const haloGrad = ctx.createRadialGradient(
      cx - globeRadius * 0.12,
      cy - globeRadius * 0.08,
      globeRadius * 0.86,
      cx,
      cy,
      globeRadius * (1.38 + this.beatPunch * 0.12),
    );
    haloGrad.addColorStop(0, `hsla(${rimHue}, 95%, 58%, ${0.26 + dyn * 0.22})`);
    haloGrad.addColorStop(0.45, `hsla(${rimHue}, 92%, 44%, ${0.11 + dyn * 0.09})`);
    haloGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius * (1.38 + this.beatPunch * 0.12), 0, Math.PI * 2);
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

      const spinU = ((reducedMotion ? 0.12 : this.flowTime * 0.056) % 1 + 1) % 1;
      const cloudSpinU = ((spinU * 1.38 + 0.25) % 1 + 1) % 1;
      const cityBoost = 1.05 + this.smoothTreble * 1.0 + this.beatPunch * 0.72;
      const rimIntensity = 0.42 + dyn * 0.36;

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
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const spec of ringSpecs) {
      const frontPts = buildOrbitRing(spec, 'front');
      traceSmoothSpline(ctx, frontPts, false);
      ctx.strokeStyle = `hsla(${spec.hue}, 95%, 56%, ${(0.22 + dyn * 0.22) * spec.alphaScale})`;
      ctx.lineWidth = 8.5;
      ctx.stroke();
      traceSmoothSpline(ctx, frontPts, false);
      ctx.strokeStyle = `hsla(${(spec.hue + 20) % 360}, 100%, 84%, ${(0.52 + dyn * 0.34) * spec.alphaScale})`;
      ctx.lineWidth = 1.9;
      ctx.stroke();
    }
    ctx.restore();

    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
    this.drawDarkVignette(ctx, w, h, 0.34, 0.56);
  }

  /**
   * Fractal Spiral (Breathing Nautilus Spiral Feedback Tunnel on Pitch Black)
   * Alternates outward bloom & inward vortex suction with counter-spiraling acoustic arms.
   */
  private renderFractalSpiral(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5 + this.focalX * w * 0.15;
    const cy = h * 0.5 + this.focalY * h * 0.13;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.45, 0.3 + this.smoothBass * 0.8 + this.beatPunch * 0.55);

    const spiralImg = textureBank.getImage('fractalSpiral');
    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (162 + Math.sin(this.flowTime * 0.3) * 48 + this.hueClock * 0.25 + 360) % 360
        : this.colorSpec.baseHue;

    // Alternate outward tunnel surge and inward gravitational suction across choreography stages
    const implodeFactor = this.morphWeights[1] + this.morphWeights[3] * 0.7;
    const zoomDir = implodeFactor > 0.55 ? -1 : 1;
    const fbZoom =
      1 +
      zoomDir * (0.022 + this.smoothBass * 0.032 + this.zoomKick * 0.028);

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      (Math.sin(this.flowTime * 0.5) * 0.02 + this.smoothMid * 0.012 + this.snarePunch * 0.014) *
        this.spinDir,
      Math.cos(this.flowTime * 0.44) * 1.1,
      Math.sin(this.flowTime * 0.39) * 1.1,
      0.86,
      reducedMotion,
      cx,
      cy,
    );

    if (spiralImg) {
      const drawSize =
        maxDim * (0.94 + this.smoothBass * 0.18 + this.beatPunch * 0.11);
      const aspect = spiralImg.naturalWidth / Math.max(1, spiralImg.naturalHeight);
      const dw = drawSize * aspect;
      const dh = drawSize;

      // Primary spiral layer
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.swirlAngle * 0.4 * this.spinDir);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.32 + dyn * 0.22;
      ctx.drawImage(spiralImg, -dw * 0.5, -dh * 0.5, dw, dh);
      ctx.restore();

      // Mirrored counter-spinning harmonic layer
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-this.swirlAngle * 0.28 * this.spinDir + Math.PI * 0.5);
      ctx.scale(-0.76 - this.smoothMid * 0.14, 0.76 + this.smoothMid * 0.14);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.2 + dyn * 0.16;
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

    // Dual counter-spiraling logarithmic acoustic waveform arms
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const arms = this.morphWeights[2] > 0.45 ? 3 : 2;
    const total = 72;
    for (let arm = 0; arm < arms; arm++) {
      const pts: Point2D[] = [];
      const armOffset = (arm / arms) * Math.PI * 2;
      const armDir = arm % 2 === 0 ? 1 : -1;
      for (let i = 0; i <= total; i++) {
        const frac = i / total;
        const ang =
          frac * Math.PI * (5.5 + this.morphWeights[0] * 1.5) * armDir +
          this.swirlAngle * 0.65 * this.spinDir +
          armOffset;
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.85 + arm * 0.13) % 0.96);
        const freq = (frame.freqData[(i * 2 + arm * 20) % 128] / 255) * sens;
        const r =
          frac * minDim * (0.36 + this.smoothBass * 0.1 + this.beatPunch * 0.04) +
          wave * minDim * 0.036 * sens +
          freq * minDim * 0.025;
        pts.push({
          x: cx + Math.cos(ang) * r,
          y: cy + Math.sin(ang) * r,
        });
      }
      const armHue = (baseHue + arm * 36) % 360;
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${armHue}, 95%, 64%, ${0.2 + dyn * 0.2})`;
      ctx.lineWidth = 4.8 + this.beatPunch * 2.5;
      ctx.stroke();
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(armHue + 22) % 360}, 100%, 86%, ${0.44 + dyn * 0.28})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();

    if (!reducedMotion && this.beatPunch > 0.74) {
      this.spawnSparkBurst(cx, cy, 7, (baseHue + 28) % 360, minDim * 0.015, 'radial');
    }

    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
    this.drawDarkVignette(ctx, w, h, 0.2, 0.74);
  }

  /**
   * Liquid Chrome (Morphing Glossy Mercury Ripples, Colliding Shockwaves & Metallic Bubbles)
   * Blends seamless liquid-chrome ripples + metallic cells with moody color tinting.
   */
  private renderLiquidChrome(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5 + this.focalX * w * 0.18;
    const cy = h * 0.5 + this.focalY * h * 0.15;
    const minDim = Math.min(w, h);
    const dyn = Math.min(1.42, 0.3 + this.smoothBass * 0.8 + this.beatPunch * 0.54);

    const chromeImg = textureBank.getImage('liquidChrome');
    const cellsImg = textureBank.getImage('chromeCells');

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (228 + Math.sin(this.flowTime * 0.32) * 68 + this.hueClock * 0.2 + 360) % 360
        : this.colorSpec.baseHue;

    const fbZoom =
      (this.morphWeights[2] > 0.5 ? 0.988 : 1.016 + this.smoothBass * 0.026) +
      this.zoomKick * 0.025;

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      (Math.sin(this.flowTime * 0.38) * 0.011 + this.snarePunch * 0.01) * this.spinDir,
      Math.sin(this.flowTime * 0.54) * 1.5,
      Math.cos(this.flowTime * 0.45) * 1.3,
      0.85,
      reducedMotion,
      cx,
      cy,
    );

    if (chromeImg) {
      const s1 =
        (minDim / 360) *
        (1.04 + Math.sin(this.flowTime * 0.48) * 0.16 + this.smoothBass * 0.24 + this.beatPunch * 0.1);
      this.drawTiledTexture(
        ctx,
        chromeImg,
        w,
        h,
        this.flowTime * 32 * this.spinDir,
        Math.sin(this.flowTime * 0.38) * 78,
        s1,
        this.swirlAngle * 0.16 * this.spinDir,
        0.34 + dyn * 0.18,
        'screen',
      );
    }

    if (cellsImg) {
      const s2 = (minDim / 230) * (1.0 + this.smoothMid * 0.22 + this.snarePunch * 0.12);
      this.drawTiledTexture(
        ctx,
        cellsImg,
        w,
        h,
        -this.flowTime * 25 * this.spinDir,
        this.flowTime * 22,
        s2,
        -this.swirlAngle * 0.2 * this.spinDir,
        0.26 + dyn * 0.2,
        'lighten',
      );
    }

    // Moody liquid metallic tinting centered on the wandering focal point
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const tintGrad = ctx.createRadialGradient(
      cx,
      cy,
      minDim * 0.04,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.68,
    );
    tintGrad.addColorStop(0, `hsla(${(baseHue + this.beatPunch * 24) % 360}, 78%, 66%, 0.92)`);
    tintGrad.addColorStop(0.52, `hsla(${(baseHue + 32) % 360}, 84%, 36%, 0.94)`);
    tintGrad.addColorStop(1, 'rgba(2, 4, 10, 0.98)');
    ctx.fillStyle = tintGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // Expanding mercury shockwave rings triggered on BOTH kicks (focal) and snares (off-center collisions)
    if (this.beatPunch > 0.52 && this.ripples.length < 9) {
      this.ripples.push({
        r: minDim * 0.05,
        alpha: 0.64,
        hue: baseHue,
        cxOff: cx - w * 0.5,
        cyOff: cy - h * 0.5,
        wobbleSeed: Math.random() * Math.PI * 2,
      });
    }
    if (this.snarePunch > 0.5 && this.ripples.length < 9) {
      this.ripples.push({
        r: minDim * 0.03,
        alpha: 0.58,
        hue: (baseHue + 44) % 360,
        cxOff: (Math.random() - 0.5) * w * 0.42,
        cyOff: (Math.random() - 0.5) * h * 0.36,
        wobbleSeed: Math.random() * Math.PI * 2,
      });
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += reducedMotion ? 1.0 : 2.9 + this.smoothBass * 5.6 + this.beatPunch * 3.0;
      rp.alpha *= 0.95;
      if (rp.alpha < 0.02 || rp.r > Math.max(w, h) * 0.72) {
        this.ripples.splice(i, 1);
        continue;
      }

      const ringPts: Point2D[] = [];
      const segs = 56;
      const lobes = Math.round(this.symmetrySmooth);
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const bin = (frame.freqData[(s * 2) % 120] / 255) * sens;
        const wob =
          Math.sin(ang * lobes + this.flowTime * 2.4 + rp.wobbleSeed) * 8 + bin * 16;
        ringPts.push({
          x: w * 0.5 + rp.cxOff + Math.cos(ang) * (rp.r + wob),
          y: h * 0.5 + rp.cyOff + Math.sin(ang) * (rp.r + wob),
        });
      }
      traceSmoothSpline(ctx, ringPts, true);
      ctx.strokeStyle = `hsla(${rp.hue}, 92%, 76%, ${rp.alpha * 0.65})`;
      ctx.lineWidth = 2.4 + this.beatPunch * 1.4;
      ctx.stroke();
    }

    // Specular orbiting mercury crest around focal center
    const crestPts: Point2D[] = [];
    const crestSegs = 48;
    const crestR = minDim * (0.14 + this.smoothBass * 0.06 + this.beatPunch * 0.04);
    for (let i = 0; i < crestSegs; i++) {
      const a = (i / crestSegs) * Math.PI * 2 + this.swirlAngle * 0.5 * this.spinDir;
      const wv = sampleSmoothWave(frame.timeData, (i / crestSegs) % 0.96);
      const rr = crestR + wv * minDim * 0.042 * sens;
      crestPts.push({
        x: cx + Math.cos(a) * rr,
        y: cy + Math.sin(a) * rr,
      });
    }
    traceSmoothSpline(ctx, crestPts, true);
    ctx.strokeStyle = `hsla(${(baseHue + 20) % 360}, 90%, 84%, ${0.28 + dyn * 0.24})`;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    if (!reducedMotion && this.beatPunch > 0.78) {
      this.spawnSparkBurst(cx, cy, 6, (baseHue + 24) % 360, minDim * 0.014, 'orbital');
    }

    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
    this.drawDarkVignette(ctx, w, h, 0.22, 0.7);
  }

  /**
   * Optical Vortex (Classic MilkDrop Spinning Warp Grid & Morphing Concentric Pulse Rings)
   * Alternates explode/implode feedback tunnels with multi-lobe harmonic vortex rings.
   */
  private renderOpticalVortex(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5 + this.focalX * w * 0.14;
    const cy = h * 0.5 + this.focalY * h * 0.12;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.42, 0.28 + this.smoothBass * 0.78 + this.beatPunch * 0.54);

    const warpImg = textureBank.getImage('opticalWarp');
    const ringsImg = textureBank.getImage('colorRings');

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (this.hueClock + 20) % 360
        : this.colorSpec.baseHue;

    // Classic MilkDrop explode / implode feedback alternation driven by morph stages
    const invertZoom = this.morphWeights[2] > 0.48;
    const fbZoom =
      (invertZoom
        ? 0.976 - this.smoothBass * 0.024
        : 1.026 + this.smoothBass * 0.038) +
      this.zoomKick * (invertZoom ? -0.026 : 0.034);

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      (Math.sin(this.flowTime * 0.62) * 0.026 + this.snarePunch * 0.018) * this.spinDir,
      Math.cos(this.flowTime * 0.5) * 0.9,
      Math.sin(this.flowTime * 0.46) * 0.9,
      0.84,
      reducedMotion,
      cx,
      cy,
    );

    if (warpImg) {
      const size =
        maxDim *
        (1.06 + Math.sin(this.flowTime * 0.75) * 0.1 + this.smoothBass * 0.16 + this.beatPunch * 0.09);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.swirlAngle * 0.48 * this.spinDir);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.22 + dyn * 0.16;
      ctx.drawImage(warpImg, -size * 0.5, -size * 0.5, size, size);
      ctx.restore();
    }

    // Colorize the B&W optical grid through concentric color rings or custom color glow
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    if (this.colorSpec.mode === 'cycle' && ringsImg) {
      const ringSize = maxDim * (1.06 + this.smoothMid * 0.26 + this.beatPunch * 0.1);
      ctx.translate(cx, cy);
      ctx.rotate(-this.swirlAngle * 0.4 * this.spinDir);
      ctx.globalAlpha = 0.92;
      ctx.drawImage(ringsImg, -ringSize * 0.5, -ringSize * 0.5, ringSize, ringSize);
    } else {
      const colGrad = ctx.createRadialGradient(cx, cy, minDim * 0.03, w * 0.5, h * 0.5, maxDim * 0.65);
      colGrad.addColorStop(0, `hsla(${(baseHue + 24) % 360}, 95%, 64%, 0.95)`);
      colGrad.addColorStop(0.5, `hsla(${baseHue}, 92%, 44%, 0.96)`);
      colGrad.addColorStop(1, 'rgba(3, 5, 12, 0.98)');
      ctx.fillStyle = colGrad;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    // Dual counter-rotating multi-lobe harmonic vortex rings
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const segs = 72;
    const lobes = Math.max(3, Math.round(this.symmetrySmooth));
    for (let layer = 0; layer < 2; layer++) {
      const pts: Point2D[] = [];
      const baseR =
        minDim *
        (layer === 0
          ? 0.22 + this.smoothBass * 0.09 + this.beatPunch * 0.04
          : 0.11 + this.smoothMid * 0.06 + this.snarePunch * 0.035);
      const dir = layer === 0 ? 1 : -1;
      const lobeDepth =
        minDim * (0.018 + (this.morphWeights[1] + this.morphWeights[3]) * 0.038);

      for (let i = 0; i < segs; i++) {
        const ang = (i / segs) * Math.PI * 2 + this.swirlAngle * 0.52 * dir * this.spinDir;
        const bin = (frame.freqData[(i * 2 + layer * 24) % 128] / 255) * sens;
        const wave = sampleSmoothWave(frame.timeData, (i / segs) % 0.97);
        const harmonic = Math.sin((i / segs) * Math.PI * 2 * lobes + this.flowTime * 2.2 * dir) * lobeDepth;
        const r = baseR + harmonic + bin * minDim * 0.095 + wave * minDim * 0.042 * sens;
        pts.push({
          x: cx + Math.cos(ang) * r,
          y: cy + Math.sin(ang) * r,
        });
      }
      const hue = (baseHue + layer * 42) % 360;
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 95%, 58%, ${0.2 + dyn * 0.2})`;
      ctx.lineWidth = layer === 0 ? 6.5 + this.beatPunch * 3 : 4.5;
      ctx.stroke();
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 100%, 84%, ${0.46 + dyn * 0.3})`;
      ctx.lineWidth = layer === 0 ? 1.7 : 1.3;
      ctx.stroke();
    }
    ctx.restore();

    if (!reducedMotion && this.beatPunch > 0.72) {
      this.spawnSparkBurst(cx, cy, 8, (baseHue + 26) % 360, minDim * 0.017, 'radial');
    }

    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
    this.drawDarkVignette(ctx, w, h, 0.18, 0.76);
  }

  /**
   * Escher Cubes (Infinite Isometric 3D Cube Hall Zooming & Morphing to the Beat)
   * Tiles PEcubesBW & PEpyramid1 with wandering jewel spotlighting and morphing 3D polygon tunnels.
   */
  private renderEscherCubes(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w * 0.5 + this.focalX * w * 0.16;
    const cy = h * 0.5 + this.focalY * h * 0.14;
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
      (pullIn ? 0.982 : 1.022 + this.smoothBass * 0.032) +
      this.zoomKick * (pullIn ? -0.02 : 0.03);

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      fbZoom,
      (Math.sin(this.flowTime * 0.35) * 0.012 + this.snarePunch * 0.012) * this.spinDir,
      Math.sin(this.flowTime * 0.5) * 1.4,
      Math.cos(this.flowTime * 0.42) * 1.4,
      0.84,
      reducedMotion,
      cx,
      cy,
    );

    // Infinite zooming isometric cube lattice that reverses travel direction across stages
    if (cubesImg) {
      const rawPhase = (this.flowTime * 0.22) % 0.8;
      const zoomCycle = pullIn ? 1.5 - rawPhase : 0.72 + rawPhase;
      const scale = (minDim / 240) * (zoomCycle + this.smoothBass * 0.2 + this.beatPunch * 0.1);
      this.drawTiledTexture(
        ctx,
        cubesImg,
        w,
        h,
        this.flowTime * 26 * this.spinDir,
        this.flowTime * 16,
        scale,
        Math.sin(this.flowTime * 0.28) * 0.28 * this.spinDir,
        0.26 + dyn * 0.16,
        'screen',
      );
    }

    if (pyramidImg) {
      const scale2 = (minDim / 280) * (1.18 + this.smoothMid * 0.18 + this.snarePunch * 0.1);
      this.drawTiledTexture(
        ctx,
        pyramidImg,
        w,
        h,
        -this.flowTime * 18 * this.spinDir,
        -this.flowTime * 22,
        scale2,
        -Math.sin(this.flowTime * 0.26) * 0.22 * this.spinDir,
        0.16 + this.smoothMid * 0.13,
        'lighten',
      );
    }

    // Deep atmospheric jewel spotlight chasing the wandering focal point
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const spotGrad = ctx.createRadialGradient(
      cx,
      cy,
      minDim * 0.04,
      w * 0.5,
      h * 0.5,
      maxDim * 0.64,
    );
    spotGrad.addColorStop(0, `hsla(${(baseHue + 18) % 360}, 90%, 66%, 0.94)`);
    spotGrad.addColorStop(0.45, `hsla(${baseHue}, 88%, 34%, 0.96)`);
    spotGrad.addColorStop(1, 'rgba(2, 3, 8, 0.99)');
    ctx.fillStyle = spotGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // Morphing nested 3D isometric geometric tunnel (triangles <-> hexagons <-> octagons) + wireframe spokes
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    const sides =
      this.morphWeights[1] > 0.52
        ? 3
        : this.morphWeights[2] > 0.52
          ? 8
          : 6;
    const ringCount = 4;
    const ringVerts: Point2D[][] = [];

    for (let ring = 0; ring < ringCount; ring++) {
      const bin = (frame.freqData[ring * 12 + 4] / 255) * sens;
      const r =
        minDim *
        (0.11 +
          ring * 0.105 +
          this.smoothBass * 0.055 +
          this.beatPunch * 0.035 +
          bin * 0.048);
      const rot =
        this.swirlAngle * (ring % 2 === 0 ? 0.28 : -0.22) * this.spinDir +
        (ring * Math.PI) / sides;
      const hue = (baseHue + ring * 26) % 360;
      const verts: Point2D[] = [];

      ctx.beginPath();
      for (let side = 0; side <= sides; side++) {
        const ang = rot + (side / sides) * Math.PI * 2;
        const px = cx + Math.cos(ang) * r;
        const py = cy + Math.sin(ang) * r;
        if (side < sides) verts.push({ x: px, y: py });
        if (side === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ringVerts.push(verts);

      ctx.strokeStyle = `hsla(${hue}, 94%, 56%, ${0.14 + dyn * 0.15})`;
      ctx.lineWidth = 6.5 + this.beatPunch * 2.5;
      ctx.stroke();

      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 100%, 84%, ${0.38 + dyn * 0.3})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Perspective wireframe struts connecting consecutive rings into a 3D Escher corridor
    ctx.strokeStyle = `hsla(${(baseHue + 34) % 360}, 95%, 72%, ${0.14 + this.smoothTreble * 0.22 + this.snarePunch * 0.2})`;
    ctx.lineWidth = 1.1;
    for (let ring = 0; ring < ringCount - 1; ring++) {
      const inner = ringVerts[ring];
      const outer = ringVerts[ring + 1];
      for (let s = 0; s < sides; s++) {
        ctx.beginPath();
        ctx.moveTo(inner[s].x, inner[s].y);
        ctx.lineTo(outer[s].x, outer[s].y);
        ctx.stroke();
      }
    }
    ctx.restore();

    if (!reducedMotion && this.beatPunch > 0.76) {
      this.spawnSparkBurst(cx, cy, 6, (baseHue + 22) % 360, minDim * 0.015, 'radial');
    }

    this.updateAndDrawSparks(ctx, w, h, reducedMotion);
    this.drawDarkVignette(ctx, w, h, 0.2, 0.78);
  }
}
