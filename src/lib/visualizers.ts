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
  for (let k = -4; k <= 4; k++) {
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

  private peaks: number[] = new Array(40).fill(0);
  private peakVel: number[] = new Array(40).fill(0);
  private smoothBars: number[] = new Array(40).fill(0);
  private orbs: AmbienceOrb[] = [];
  private ripples: Ripple[] = [];
  private stars: FluidStar[] = [];
  private tunnelStars: FluidStar[] = [];
  private vortexParticles: VortexParticle[] = [];

  // Organic damped momentum & breathing phase state (avoids linear clockwork motion)
  private flowTime = 0;
  private swirlAngle = 0;
  private swirlVelocity = 0.008;
  private hueClock = 198;
  private colorSpec: VisualizerColorSpec = {
    mode: 'cycle',
    baseHue: 198,
    spread: 60,
    palette: ['#38bdf8', '#818cf8', '#22d3ee', '#c084fc'],
  };
  private smoothBass = 0;
  private smoothMid = 0;
  private smoothTreble = 0;
  private smoothBeat = 0;

  private getHue(offset = 0): number {
    if (this.colorSpec.mode === 'cycle') {
      return (((this.hueClock + offset) % 360) + 360) % 360;
    }
    const wave = Math.sin(this.flowTime * 0.45 + offset * 0.035);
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

    for (let i = 0; i < 150; i++) {
      this.stars.push({
        x: (Math.random() - 0.5) * 2.2,
        y: (Math.random() - 0.5) * 2.2,
        z: Math.random() * 0.95 + 0.05,
        curve: (Math.random() - 0.5) * 0.9,
        hueOffset: Math.random() * 90 - 45,
      });
    }

    for (let i = 0; i < 220; i++) {
      const ang = Math.random() * Math.PI * 2;
      const rad = 0.26 + Math.random() * 1.05;
      this.tunnelStars.push({
        x: Math.cos(ang) * rad,
        y: Math.sin(ang) * rad,
        z: Math.random() * 0.96 + 0.04,
        curve: (Math.random() - 0.5) * 1.2,
        hueOffset: Math.random() * 120 - 60,
      });
    }

    for (let i = 0; i < 220; i++) {
      this.vortexParticles.push(this.spawnFlowParticle(true));
    }
  }

  private spawnFlowParticle(spread: boolean): VortexParticle {
    const ang = Math.random() * Math.PI * 2;
    const rad = spread ? 0.05 + Math.random() * 0.58 : 0.03 + Math.random() * 0.14;
    const x = Math.cos(ang) * rad;
    const y = Math.sin(ang) * rad;
    return {
      x,
      y,
      px: x,
      py: y,
      ppx: x,
      ppy: y,
      speed: 0.004 + Math.random() * 0.006,
      size: 1.8 + Math.random() * 3.0,
      hueOffset: Math.random() * 120 - 60,
      life: spread ? Math.random() * 100 : 0,
      maxLife: 110 + Math.random() * 120,
    };
  }

  public reset(): void {
    if (this.feedbackCtx) {
      this.feedbackCtx.clearRect(0, 0, this.feedbackCanvas.width, this.feedbackCanvas.height);
    }
    this.peaks.fill(0);
    this.peakVel.fill(0);
    this.smoothBars.fill(0);
    this.ripples = [];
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

    // Smooth liquid inertia envelopes
    this.smoothBass = this.smoothBass * 0.88 + frame.bass * sens * 0.12;
    this.smoothMid = this.smoothMid * 0.89 + frame.mid * sens * 0.11;
    this.smoothTreble = this.smoothTreble * 0.88 + frame.treble * sens * 0.12;
    this.smoothBeat = this.smoothBeat * 0.85 + frame.beat * sens * 0.15;

    // Breathing non-linear flow clock & damped swirl momentum
    const targetSwirl = reducedMotion
      ? 0.002
      : 0.006 + Math.sin(this.flowTime * 0.45) * 0.009 + this.smoothBass * 0.016;
    this.swirlVelocity = this.swirlVelocity * 0.92 + targetSwirl * 0.08;
    this.swirlAngle += this.swirlVelocity;
    this.flowTime += reducedMotion ? 0.004 : 0.012 + this.smoothBass * 0.016 + this.smoothMid * 0.008;
    this.hueClock = (this.hueClock + (reducedMotion ? 0.03 : 0.16 + this.smoothMid * 0.42)) % 360;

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
      ctx.translate(w / 2 + driftX, h / 2 + driftY);
      ctx.rotate(rot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(this.feedbackCanvas, -w / 2, -h / 2, w, h);
    }
    ctx.restore();
  }

  /**
   * Alchemy: Random (Signature Fluid Ink & Silk Aurora)
   * Wide translucent liquid smoke ribbons + luminous curved Bezier silk filaments + organic drifting feedback.
   */
  private renderAlchemy(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    // Organic breathing drift instead of rigid linear zoom
    const driftX = Math.sin(this.flowTime * 0.65) * 1.4;
    const driftY = Math.cos(this.flowTime * 0.52) * 1.4;
    const zoom = 1.012 + this.smoothBass * 0.022 + Math.sin(this.flowTime * 0.8) * 0.004;
    const rot = Math.sin(this.flowTime * 0.42) * 0.011 + Math.cos(this.flowTime * 0.23) * 0.005;
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, driftX, driftY, 0.905, reducedMotion);

    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);
    const petals = 3; // 3-fold mirrored = 6 organic curling tendrils

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const baseHue = this.getHue(0);
    const secHue = this.getHue(54);

    for (let p = 0; p < petals; p++) {
      const baseRot = (p / petals) * Math.PI * 2 + this.swirlAngle * 0.65;
      for (const mirror of [-1, 1]) {
        const pts: Point2D[] = [];
        const samples = 24;
        for (let i = 0; i <= samples; i++) {
          const t = i / samples;
          const wave = sampleSmoothWave(frame.timeData, t * 0.55) * sens;
          const freq = (frame.freqData[Math.floor(t * 70) + 2] / 255) * sens;

          // Domain-warped organic spiral curve (fluid S-curl rather than linear ray)
          const curl =
            Math.sin(t * 4.2 - this.flowTime * 1.35 + p) * (0.52 + this.smoothMid * 0.45) +
            Math.cos(t * 2.5 + this.flowTime * 0.8) * 0.28;
          const angle = baseRot + mirror * (t * 2.1 + curl);
          const radius =
            minDim * (0.04 + Math.pow(t, 0.92) * (0.35 + this.smoothBass * 0.14)) +
            wave * minDim * 0.11 * Math.sin(t * Math.PI) +
            freq * minDim * 0.06;

          pts.push({
            x: Math.cos(angle) * radius,
            y: Math.sin(angle) * radius,
          });
        }

        const end = pts[pts.length - 1];
        const washGrad = ctx.createLinearGradient(0, 0, end.x, end.y);
        washGrad.addColorStop(0, `hsla(${baseHue}, 95%, 64%, 0.16)`);
        washGrad.addColorStop(0.55, `hsla(${secHue}, 90%, 58%, 0.11)`);
        washGrad.addColorStop(1, `hsla(${(secHue + 45) % 360}, 90%, 52%, 0.0)`);

        // Pass 1: Soft wide liquid mist body
        traceSmoothSpline(ctx, pts, false);
        ctx.strokeStyle = washGrad;
        ctx.lineWidth = 14 + this.smoothBass * 18;
        ctx.stroke();

        // Pass 2: Crisp glowing silk filament core
        const coreGrad = ctx.createLinearGradient(0, 0, end.x, end.y);
        coreGrad.addColorStop(0, `hsla(${(baseHue + 18) % 360}, 100%, 78%, 0.58)`);
        coreGrad.addColorStop(0.6, `hsla(${secHue}, 95%, 68%, 0.34)`);
        coreGrad.addColorStop(1, `hsla(${(secHue + 50) % 360}, 95%, 60%, 0.02)`);

        traceSmoothSpline(ctx, pts, false);
        ctx.strokeStyle = coreGrad;
        ctx.lineWidth = 1.8 + this.smoothBass * 2.2;
        ctx.stroke();
      }
    }

    // Soft breathing watercolor core glow
    const coreR = minDim * (0.07 + this.smoothBass * 0.11);
    const coreGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 2.4);
    coreGrad.addColorStop(0, `hsla(${(baseHue + 24) % 360}, 100%, 82%, ${0.22 + this.smoothBass * 0.3})`);
    coreGrad.addColorStop(0.45, `hsla(${baseHue}, 92%, 56%, ${0.12 + this.smoothMid * 0.16})`);
    coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * MilkDrop: Particle Vortex (Fluid Curl-Field Streamlines)
   * Particles surf an organic swirling curl-noise fluid field leaving smooth Bezier curved trails.
   */
  private renderMilkdropVortex(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const zoom = 1.018 + this.smoothBass * 0.03 + this.smoothBeat * 0.016;
    const swirl = 0.015 * Math.cos(this.flowTime * 0.35) + 0.014 + this.smoothMid * 0.016;
    this.applyLiquidFeedback(ctx, w, h, zoom, swirl, 0, 0, 0.88, reducedMotion);

    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const speedMult = reducedMotion ? 0.25 : 0.85 + this.smoothBass * 2.1 + this.smoothBeat * 1.4;

    // Advect particles through an organic curl + spiral flow field (curved eddies, zero straight rays)
    for (let i = 0; i < this.vortexParticles.length; i++) {
      const p = this.vortexParticles[i];
      p.ppx = p.px;
      p.ppy = p.py;
      p.px = p.x;
      p.py = p.y;

      const r = Math.sqrt(p.x * p.x + p.y * p.y) + 0.001;
      const theta = Math.atan2(p.y, p.x);

      // Curl turbulence blends smooth swirling eddies with gentle outward spiral flow
      const curlWave =
        Math.sin(p.x * 4.5 + this.flowTime * 1.2) * Math.cos(p.y * 4.5 - this.flowTime * 0.9) * 1.15;
      const tangentX = -Math.sin(theta + curlWave * 0.45);
      const tangentY = Math.cos(theta + curlWave * 0.45);
      const radialPull = 0.28 + Math.sin(r * 6 - this.flowTime * 2) * 0.18 + this.smoothBass * 0.35;

      const vx = (tangentX * 0.88 + (p.x / r) * radialPull) * p.speed * speedMult;
      const vy = (tangentY * 0.88 + (p.y / r) * radialPull) * p.speed * speedMult;

      p.x += vx;
      p.y += vy;
      p.life += 1;

      if (r > 0.86 || p.life > p.maxLife) {
        this.vortexParticles[i] = this.spawnFlowParticle(false);
        continue;
      }

      const bin = (i * 2 + 2) % 160;
      const energy = (frame.freqData[bin] / 255) * sens;
      const lifeEnv = Math.sin((p.life / p.maxLife) * Math.PI);
      const hue = this.getHue(p.hueOffset + r * 140);

      // Smooth 3-point curved particle ribbon
      const x0 = cx + p.ppx * minDim;
      const y0 = cy + p.ppy * minDim;
      const x1 = cx + p.px * minDim;
      const y1 = cy + p.py * minDim;
      const x2 = cx + p.x * minDim;
      const y2 = cy + p.y * minDim;

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(x1, y1, x2, y2);
      ctx.strokeStyle = `hsla(${hue}, 96%, 68%, ${Math.min(0.92, lifeEnv * (0.4 + energy * 0.65))})`;
      ctx.lineWidth = p.size * (0.75 + energy * 0.9);
      ctx.stroke();
    }

    // Smooth Bezier organic liquid core loop
    const ringPts: Point2D[] = [];
    const ringR = minDim * (0.1 + this.smoothBass * 0.075);
    const steps = 40;
    for (let i = 0; i < steps; i++) {
      const frac = i / steps;
      const ang = frac * Math.PI * 2 - this.swirlAngle * 1.4;
      const wave = sampleSmoothWave(frame.timeData, frac) * sens;
      const wobble = Math.sin(ang * 3 + this.flowTime * 2.2) * (8 + this.smoothMid * 22);
      const rad = ringR + wobble + wave * minDim * 0.11;
      ringPts.push({ x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad });
    }

    traceSmoothSpline(ctx, ringPts, true);
    ctx.strokeStyle = `hsla(${this.getHue(35)}, 100%, 72%, 0.25)`;
    ctx.lineWidth = 10 + this.smoothBass * 10;
    ctx.stroke();

    traceSmoothSpline(ctx, ringPts, true);
    ctx.strokeStyle = `hsla(${this.getHue(45)}, 100%, 80%, 0.85)`;
    ctx.lineWidth = 2.0 + this.smoothBeat * 1.8;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * MilkDrop: Starfield Tunnel (Fluid Organic Wormhole)
   * Smooth Bezier liquid-light wormhole membranes + gracefully curved comet trails.
   */
  private renderStarfieldTunnel(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    ctx.fillStyle = 'rgba(0, 1, 6, 0.22)';
    ctx.fillRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    const fov = Math.min(w, h) * 0.56;
    const speed = reducedMotion ? 0.003 : 0.0085 + this.smoothBass * 0.026 + this.smoothBeat * 0.015;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // 1. Organic Bezier fluid wormhole rings (curved liquid membranes, zero hard corners)
    const ringCount = 14;
    const ringPoints = 24;
    for (let r = ringCount - 1; r >= 0; r--) {
      const z = ((r / ringCount - (this.flowTime * 0.28) % 1) + 1) % 1;
      const depth = Math.max(0.055, z);
      const radius = (0.24 / depth) * fov * 0.46;
      if (radius > Math.max(w, h) * 1.4) continue;

      const swayX = Math.sin(this.flowTime * 0.68 + depth * 3.4) * (1 - depth) * w * 0.19;
      const swayY = Math.cos(this.flowTime * 0.52 + depth * 2.9) * (1 - depth) * h * 0.15;
      const rx = cx + swayX;
      const ry = cy + swayY;

      const bin = Math.min(180, Math.floor((1 - depth) * 110) + 4);
      const bump = (frame.freqData[bin] / 255) * sens;
      const hue = this.getHue(depth * 155);
      const alpha = Math.min(0.8, (1 - depth) * 0.85);

      const pts: Point2D[] = [];
      for (let s = 0; s < ringPoints; s++) {
        const frac = s / ringPoints;
        const ang = frac * Math.PI * 2 + this.swirlAngle * 0.45 + depth * 1.4;
        const organicWave =
          Math.sin(ang * 3 + this.flowTime * 1.5 + depth * 4) * radius * (0.07 + bump * 0.12) +
          Math.cos(ang * 5 - this.flowTime * 1.1) * radius * 0.04;
        const pr = radius + organicWave;
        pts.push({ x: rx + Math.cos(ang) * pr, y: ry + Math.sin(ang) * pr });
      }

      // Soft outer aurora glow
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 95%, 60%, ${alpha * 0.26})`;
      ctx.lineWidth = Math.max(3, (1 - depth) * 11);
      ctx.stroke();

      // Inner glowing silk edge
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 96%, 72%, ${alpha})`;
      ctx.lineWidth = Math.max(1, (1 - depth) * (2.2 + this.smoothBass * 1.8));
      ctx.stroke();
    }

    // 2. Gracefully curved starlight comet streaks bending along the wormhole
    for (const s of this.tunnelStars) {
      const prevZ = s.z;
      s.z -= speed;
      if (s.z <= 0.03) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 0.26 + Math.random() * 1.05;
        s.x = Math.cos(ang) * rad;
        s.y = Math.sin(ang) * rad;
        s.z = 1.0;
        continue;
      }

      const midZ = (prevZ + s.z) * 0.5;
      const swayNowX = Math.sin(this.flowTime * 0.68 + s.z * 3.4) * (1 - s.z) * w * 0.19;
      const swayNowY = Math.cos(this.flowTime * 0.52 + s.z * 2.9) * (1 - s.z) * h * 0.15;
      const swayPrevX = Math.sin(this.flowTime * 0.68 + prevZ * 3.4) * (1 - prevZ) * w * 0.19;
      const swayPrevY = Math.cos(this.flowTime * 0.52 + prevZ * 2.9) * (1 - prevZ) * h * 0.15;

      // Gentle rotational arc curvature on each star trail
      const bend = (1 - s.z) * 0.35 * s.curve;
      const cosB = Math.cos(bend);
      const sinB = Math.sin(bend);
      const rx = s.x * cosB - s.y * sinB;
      const ry = s.x * sinB + s.y * cosB;

      const sx = cx + swayNowX + (rx / s.z) * fov * 0.55;
      const sy = cy + swayNowY + (ry / s.z) * fov * 0.55;
      const px = cx + swayPrevX + (s.x / prevZ) * fov * 0.55;
      const py = cy + swayPrevY + (s.y / prevZ) * fov * 0.55;
      const mx = (sx + px) * 0.5 + Math.sin(this.flowTime + s.curve * 4) * (1 - midZ) * 10;
      const my = (sy + py) * 0.5 + Math.cos(this.flowTime + s.curve * 4) * (1 - midZ) * 10;

      const alpha = Math.min(0.95, (1 - s.z) * 1.25);
      const hue = this.getHue(s.hueOffset);
      ctx.strokeStyle = `hsla(${hue}, 92%, 78%, ${alpha})`;
      ctx.lineWidth = Math.max(1, (1 - s.z) * (2.6 + this.smoothTreble * 1.6));
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(mx, my, sx, sy);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Geiss: Liquid Plasma Shader (Domain-Warped Organic Fluid Clouds)
   * Two-stage domain-warped fluid plasma shader so colors swirl like marbled liquid oil,
   * paired with a smooth Bezier glowing silk ribbon.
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
      const bassSwell = 0.85 + this.smoothBass * 1.35;
      const hueRad = (this.hueClock * Math.PI) / 180;

      let idx = 0;
      for (let y = 0; y < ph; y++) {
        const ny = (y / ph - 0.5) * 3.6;
        for (let x = 0; x < pw; x++) {
          const nx = (x / pw - 0.5) * 5.2;

          // Stage 1 domain warp: bends coordinate space organically like fluid currents
          const wx = nx + Math.sin(ny * 1.4 + t * 0.9) * 0.95 + Math.cos((nx - ny) * 0.8 - t * 0.6) * 0.55;
          const wy = ny + Math.cos(nx * 1.25 - t * 0.85) * 0.95 + Math.sin((nx + ny) * 0.75 + t * 0.7) * 0.55;

          // Stage 2 warped liquid field
          const r = Math.sqrt(wx * wx + wy * wy);
          const v =
            (Math.sin(wx * 1.1 + Math.cos(wy * 1.2 + t)) +
              Math.cos(wy * 1.15 - Math.sin(wx * 1.05 - t * 0.8)) +
              Math.sin(r * (1.7 * bassSwell) - t * 1.45)) /
            3;

          const glow = Math.pow(Math.max(0, (v + 1) * 0.5), 1.65) * (0.42 + this.smoothBass * 0.48);

          if (this.colorSpec.mode === 'cycle') {
            data[idx++] = Math.min(255, Math.floor((0.5 + 0.5 * Math.sin(v * 3.0 + hueRad)) * 215 * glow));
            data[idx++] = Math.min(255, Math.floor((0.5 + 0.5 * Math.sin(v * 3.0 + hueRad + 2.094)) * 215 * glow));
            data[idx++] = Math.min(255, Math.floor((0.5 + 0.5 * Math.sin(v * 3.0 + hueRad + 4.188)) * 235 * glow));
          } else {
            const localHue = this.colorSpec.baseHue + v * this.colorSpec.spread * 1.5;
            const [r, g, b] = hslToRgb(localHue, 0.92, Math.min(0.56, glow * 0.48));
            data[idx++] = r;
            data[idx++] = g;
            data[idx++] = b;
          }
          data[idx++] = 255;
        }
      }

      pCtx.putImageData(img, 0, 0);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.plasmaCanvas, 0, 0, w, h);

      const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.1, w / 2, h / 2, Math.max(w, h) * 0.68);
      vig.addColorStop(0, 'rgba(0,0,0,0.12)');
      vig.addColorStop(1, 'rgba(0,0,0,0.88)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    // Smooth curved silk filament gliding across the liquid plasma
    const pts: Point2D[] = [];
    const steps = 42;
    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const sample = sampleSmoothWave(frame.timeData, frac * 0.65) * sens;
      const env = Math.sin(frac * Math.PI);
      const sway = Math.sin(frac * Math.PI * 2 + this.flowTime * 1.4) * h * 0.07 * env;
      pts.push({
        x: frac * w,
        y: h / 2 + sway + sample * h * 0.28 * env,
      });
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const ribbonHue = this.colorSpec.mode === 'cycle' ? (this.hueClock + 150) % 360 : this.getHue(16);
    traceSmoothSpline(ctx, pts, false);
    ctx.strokeStyle = `hsla(${ribbonHue}, 100%, 76%, 0.25)`;
    ctx.lineWidth = 12;
    ctx.stroke();

    traceSmoothSpline(ctx, pts, false);
    ctx.strokeStyle = `hsla(${ribbonHue}, 100%, 88%, 0.88)`;
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Winamp AVS: Superscope Mandala (Fluid Lotus Kaleidoscope)
   * Smooth Bezier-interpolated liquid petals with breathing organic symmetry.
   */
  private renderAvsFractal(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const zoom = 1.015 + this.smoothBass * 0.022;
    const rot = -0.008 + Math.sin(this.flowTime * 0.4) * 0.014;
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.91, reducedMotion);

    const cx = w / 2;
    const cy = h / 2;
    const maxR = Math.min(w, h) * 0.42;
    const folds = 8;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let f = 0; f < folds; f++) {
      ctx.save();
      ctx.rotate((f / folds) * Math.PI * 2 + this.swirlAngle * 0.5);
      if (f % 2 === 1) ctx.scale(1, -1);

      const pts: Point2D[] = [];
      const segs = 18;
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const freq = (frame.freqData[Math.floor(t * 90) + 3] / 255) * sens;
        const bend = Math.sin(t * Math.PI * 2.2 - this.flowTime * 1.4) * (18 + this.smoothMid * 48);
        const px = t * maxR * (0.62 + this.smoothBass * 0.42);
        const py = bend * Math.sin(t * Math.PI) + freq * 42 * Math.sin(t * Math.PI);
        pts.push({ x: px, y: py });
      }

      const hue = this.getHue(f * 22);

      // Soft petal wash
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${hue}, 95%, 60%, 0.16)`;
      ctx.lineWidth = 10 + this.smoothBass * 10;
      ctx.stroke();

      // Luminous silk vein
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${hue}, 98%, 74%, 0.65)`;
      ctx.lineWidth = 1.7 + this.smoothBass * 1.4;
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Battery: Harmonic Rings (Liquid Oil-on-Water Membranes)
   */
  private renderBattery(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const zoom = 1.008 + this.smoothBass * 0.012;
    const rot = Math.sin(this.flowTime * 0.32) * 0.006;
    this.applyLiquidFeedback(ctx, w, h, zoom, rot, 0, 0, 0.9, reducedMotion);

    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = 'lighter';

    const layers = 4;
    for (let l = 0; l < layers; l++) {
      const baseR = minDim * (0.12 + l * 0.082) + this.smoothBass * minDim * 0.055;
      const hue = this.getHue(l * 38);
      const pts: Point2D[] = [];
      const steps = 32;

      for (let i = 0; i < steps; i++) {
        const frac = i / steps;
        const theta = frac * Math.PI * 2 + this.swirlAngle * (l % 2 === 0 ? 0.5 : -0.4);
        const bin = Math.floor(frac * 80) + l * 8;
        const mag = (frame.freqData[bin % frame.freqData.length] / 255) * sens;
        const organic =
          Math.sin(theta * (2 + l) + this.flowTime * 1.3) * (12 + this.smoothMid * 34) +
          Math.cos(theta * (3 + l) - this.flowTime * 0.95) * (9 + this.smoothBass * 28);

        const r = baseR + organic + mag * minDim * 0.095;
        pts.push({ x: Math.cos(theta) * r, y: Math.sin(theta) * r });
      }

      // Soft translucent membrane wash
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 92%, 58%, ${0.15 + this.smoothBass * 0.14})`;
      ctx.lineWidth = 12 + this.smoothBass * 10;
      ctx.stroke();

      // Luminous liquid rim
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${hue}, 96%, 72%, ${0.52 + this.smoothBass * 0.35})`;
      ctx.lineWidth = 1.8 + (l === 0 ? this.smoothBass * 1.8 : 0);
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Bars and Waves: Ocean Mist (Liquid Aurora Crest + Soft Rounded Columns)
   */
  private renderBarsAndWaves(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    palette: [string, string, string, string],
    sens: number,
  ): void {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#000000');
    bgGrad.addColorStop(0.74, '#020814');
    bgGrad.addColorStop(1, '#040e1f');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    const bars = 36;
    const padX = Math.max(28, w * 0.075);
    const horizonY = h * 0.72;
    const maxBarH = h * 0.56;
    const usableW = w - padX * 2;
    const gap = Math.max(5, Math.floor(usableW * 0.011));
    const barW = Math.max(6, (usableW - gap * (bars - 1)) / bars);

    const crestPts: Point2D[] = [];

    for (let i = 0; i < bars; i++) {
      const startBin = Math.floor(Math.pow(i / bars, 1.75) * 320) + 1;
      const endBin = Math.max(startBin + 1, Math.floor(Math.pow((i + 1) / bars, 1.75) * 320) + 2);
      let sum = 0;
      for (let b = startBin; b < endBin && b < frame.freqData.length; b++) {
        sum += frame.freqData[b];
      }
      const raw = Math.min(1, (sum / Math.max(1, endBin - startBin) / 255) * sens * 1.15);
      // Smooth fluid rise and fall (no jittery snapping)
      this.smoothBars[i] = this.smoothBars[i] * 0.76 + raw * 0.24;
      const val = this.smoothBars[i];

      if (val >= this.peaks[i]) {
        this.peaks[i] = val;
        this.peakVel[i] = 0;
      } else {
        this.peakVel[i] += 0.00075;
        this.peaks[i] = Math.max(0, this.peaks[i] - this.peakVel[i]);
      }

      const x = padX + i * (barW + gap);
      const barH = Math.max(3, val * maxBarH);
      crestPts.push({ x: x + barW * 0.5, y: horizonY - this.peaks[i] * maxBarH - 8 });

      const grad = ctx.createLinearGradient(0, horizonY, 0, horizonY - maxBarH);
      grad.addColorStop(0, `${palette[0]}cc`);
      grad.addColorStop(0.55, `${palette[1]}dd`);
      grad.addColorStop(1, palette[3]);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(x, horizonY - barH, barW, barH, [barW * 0.45, barW * 0.45, 0, 0]);
      ctx.fill();

      // Soft liquid water reflection
      const reflH = Math.min(h - horizonY - 12, barH * 0.45);
      const reflGrad = ctx.createLinearGradient(0, horizonY + 3, 0, horizonY + 3 + reflH);
      reflGrad.addColorStop(0, `${palette[0]}42`);
      reflGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = reflGrad;
      ctx.fillRect(x, horizonY + 3, barW, reflH);
    }

    // Flowing silk wave crest gliding smoothly across the peaks
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    traceSmoothSpline(ctx, crestPts, false);
    ctx.strokeStyle = `${palette[2]}44`;
    ctx.lineWidth = 8;
    ctx.stroke();

    traceSmoothSpline(ctx, crestPts, false);
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.82)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Bars and Waves: Scope (Layered Liquid Silk Ribbons)
   */
  private renderScope(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    palette: [string, string, string, string],
    sens: number,
  ): void {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const ribbons = 3;
    const steps = 44;

    for (let r = 0; r < ribbons; r++) {
      const pts: Point2D[] = [];
      const amp = h * (0.31 - r * 0.055) * sens;
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const sample = sampleSmoothWave(frame.timeData, (frac * 0.55 + r * 0.11) % 0.95);
        const taper = Math.sin(frac * Math.PI);
        const drift =
          Math.sin(frac * Math.PI * (2 + r) + this.flowTime * (1.2 - r * 0.25)) * h * 0.055 * taper;
        pts.push({
          x: frac * w,
          y: h / 2 + drift + sample * amp * (0.25 + 0.75 * taper),
        });
      }

      // Soft translucent glow aura
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `${palette[r % palette.length]}38`;
      ctx.lineWidth = r === 0 ? 14 : 8;
      ctx.stroke();

      // Silky bright filament core
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = palette[r % palette.length];
      ctx.lineWidth = r === 0 ? 2.4 : 1.4;
      ctx.globalAlpha = r === 0 ? 0.94 : 0.52;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  /**
   * Water (Iconic Windows Media Player XP: Ambience Water)
   * Pure black void with deep electric sapphire liquid-smear wings, dark-contrasted scalloped
   * water splash crown pulsing dynamically with the bass, glowing luminous center orb, and crisp
   * horizontal acoustic wave beam.
   */
  private renderAmbience(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.35, 0.35 + this.smoothBass * 0.75 + this.smoothBeat * 0.45);

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (224 + Math.sin(this.flowTime * 0.25) * 14 + 360) % 360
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

    // Pure deep black background so the cobalt water glow pops with crisp WMP contrast
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    if (fb && !reducedMotion) {
      ctx.save();
      ctx.globalAlpha = 0.875;
      ctx.imageSmoothingEnabled = true;
      const zoomX = 1.02 + this.smoothBass * 0.024;
      const zoomY = 1.024 + this.smoothMid * 0.028;
      const driftX = Math.sin(this.flowTime * 0.7) * 1.1;
      const driftY = Math.cos(this.flowTime * 0.85) * 1.2;
      ctx.translate(cx + driftX, cy + driftY);
      ctx.scale(zoomX, zoomY);
      ctx.drawImage(this.feedbackCanvas, -cx, -cy, w, h);
      ctx.restore();
    }

    // Subtle deep midnight cobalt pool glow strictly around the center (edges stay dark black)
    const poolGrad = ctx.createRadialGradient(cx, cy, minDim * 0.04, cx, cy, maxDim * 0.56);
    poolGrad.addColorStop(0, `hsla(${baseHue}, 95%, 36%, ${0.26 + dyn * 0.16})`);
    poolGrad.addColorStop(0.5, `hsla(${(baseHue + 6) % 360}, 92%, 18%, ${0.14 + dyn * 0.08})`);
    poolGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = poolGrad;
    ctx.fillRect(0, 0, w, h);

    // Spawn dynamic dark-refractive water splash ripples on bass hits
    if (!reducedMotion && (frame.beat > 0.14 || this.ripples.length < 2) && this.ripples.length < 7) {
      this.ripples.push({
        r: minDim * (0.12 + Math.random() * 0.05),
        alpha: 0.74,
        hue: baseHue,
        cxOff: (Math.random() - 0.5) * minDim * 0.03,
        cyOff: (Math.random() - 0.5) * minDim * 0.03,
        wobbleSeed: Math.random() * Math.PI * 2,
      });
    }

    // 1. Expanding scalloped dark-refractive water splash rings
    ctx.save();
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += 1.6 + this.smoothBass * 4.2 + this.smoothBeat * 1.8;
      rp.alpha *= 0.968;
      if (rp.alpha < 0.02 || rp.r > maxDim * 0.56) {
        this.ripples.splice(i, 1);
        continue;
      }

      const segs = 36;
      const pts: Point2D[] = [];
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const bin = frame.freqData[(s * 3 + 6) % 120] / 255;
        const lobe =
          Math.sin(ang * 9 + rp.wobbleSeed + this.flowTime * 1.2) * (rp.r * 0.08) +
          Math.cos(ang * 5 - this.flowTime * 0.85) * (rp.r * 0.05) +
          bin * minDim * 0.03 * sens;
        pts.push({
          x: cx + rp.cxOff + Math.cos(ang) * (rp.r + lobe),
          y: cy + rp.cyOff + Math.sin(ang) * (rp.r + lobe),
        });
      }

      // Deep ink-blue trough shadow carving crisp 3D ripples
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(baseHue + 10) % 360}, 95%, 8%, ${rp.alpha * 0.85})`;
      ctx.lineWidth = Math.max(5, minDim * 0.024);
      ctx.stroke();

      // Luminous sapphire crest highlight
      traceSmoothSpline(ctx, pts, true);
      ctx.strokeStyle = `hsla(${(baseHue - 8 + 360) % 360}, 95%, 64%, ${rp.alpha * 0.52})`;
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    // 2. Signature dark-edged scalloped liquid splash crown hugging the center orb
    const orbR = minDim * (0.165 + this.smoothBass * 0.065 + this.smoothBeat * 0.025);
    const crownSegs = 48;
    const crownPts: Point2D[] = [];
    for (let i = 0; i < crownSegs; i++) {
      const ang = (i / crownSegs) * Math.PI * 2;
      const freq = (frame.freqData[(i * 2 + 4) % 100] / 255) * sens;
      const wave = sampleSmoothWave(frame.timeData, i / crownSegs);
      const scallop =
        Math.sin(ang * 12 + this.flowTime * 1.5) * minDim * 0.02 +
        Math.cos(ang * 7 - this.flowTime * 0.95) * minDim * 0.015 +
        freq * minDim * 0.048 +
        wave * minDim * 0.024;
      const rr = orbR * 1.08 + scallop;
      crownPts.push({
        x: cx + Math.cos(ang) * rr,
        y: cy + Math.sin(ang) * rr,
      });
    }

    traceSmoothSpline(ctx, crownPts, true);
    ctx.strokeStyle = `hsla(${(baseHue + 8) % 360}, 95%, 7%, 0.9)`;
    ctx.lineWidth = Math.max(10, minDim * 0.042);
    ctx.stroke();

    traceSmoothSpline(ctx, crownPts, true);
    ctx.strokeStyle = `hsla(${(baseHue - 8 + 360) % 360}, 100%, 70%, ${0.38 + dyn * 0.28})`;
    ctx.lineWidth = 2.0;
    ctx.stroke();
    ctx.restore();

    // 3. Controlled luminous center orb + dynamic horizontal acoustic wave beam
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const sunGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, orbR * 1.12);
    sunGrad.addColorStop(0, `hsla(${(baseHue - 12 + 360) % 360}, 65%, 88%, ${0.52 + dyn * 0.28})`);
    sunGrad.addColorStop(0.42, `hsla(${(baseHue - 6 + 360) % 360}, 95%, 60%, ${0.38 + dyn * 0.22})`);
    sunGrad.addColorStop(0.78, `hsla(${baseHue}, 95%, 42%, ${0.14 + dyn * 0.1})`);
    sunGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = sunGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, orbR * 1.12, 0, Math.PI * 2);
    ctx.fill();

    // Horizontal acoustic wave beam smearing into misty blue water wings
    const steps = 68;
    const beamPts: Point2D[] = [];
    const amp = h * (0.045 + this.smoothMid * 0.09 + this.smoothBass * 0.04) * sens;
    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const sample = sampleSmoothWave(frame.timeData, frac * 0.84);
      const swell = Math.sin(frac * Math.PI * 2 + this.flowTime * 1.35) * h * 0.015;
      beamPts.push({
        x: frac * w,
        y: cy + swell + sample * amp,
      });
    }

    traceSmoothSpline(ctx, beamPts, false);
    ctx.strokeStyle = `hsla(${baseHue}, 95%, 54%, ${0.16 + dyn * 0.12})`;
    ctx.lineWidth = Math.max(14, minDim * 0.052);
    ctx.lineCap = 'round';
    ctx.stroke();

    traceSmoothSpline(ctx, beamPts, false);
    ctx.strokeStyle = `hsla(${(baseHue - 10 + 360) % 360}, 96%, 72%, ${0.32 + dyn * 0.24})`;
    ctx.lineWidth = Math.max(4, minDim * 0.012);
    ctx.stroke();

    traceSmoothSpline(ctx, beamPts, false);
    ctx.strokeStyle = `rgba(225, 242, 255, ${0.52 + dyn * 0.34})`;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.restore();

    // Soft dark outer edge vignette to preserve crisp dark WMP framing
    const vig = ctx.createRadialGradient(cx, cy, minDim * 0.28, cx, cy, maxDim * 0.72);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  /**
   * Starburst (Iconic Windows Media Player 11 Radial Zoom-Blur Starburst)
   * Pure black void with dramatic crimson-ruby (or user-tinted) feathery radial burst streaks,
   * deep velvet dark inner contrast corona, crisp glowing orbital waveform loop, and twisting
   * electric white core ribbons that flare dynamically on every beat.
   */
  private renderStarburst(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.4, 0.3 + this.smoothBass * 0.78 + this.smoothBeat * 0.55);

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (346 + Math.sin(this.flowTime * 0.28) * 18 + 360) % 360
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

    // Pure black canvas base (prevents blinding whitewash!)
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Controlled single-pass high-velocity radial zoom blur -> dramatic streaks on dark black
    if (fb && !reducedMotion) {
      const zoom = 1.042 + this.smoothBass * 0.036 + this.smoothBeat * 0.022;
      const microRot = Math.sin(this.flowTime * 0.42) * 0.004;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.855;
      ctx.translate(cx, cy);
      ctx.rotate(microRot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(this.feedbackCanvas, -cx, -cy, w, h);
      ctx.restore();
    }

    // Deep moody ruby/tinted glow only in the mid-center
    const moodGrad = ctx.createRadialGradient(cx, cy, minDim * 0.02, cx, cy, maxDim * 0.52);
    moodGrad.addColorStop(0, `hsla(${baseHue}, 92%, 44%, ${0.14 + dyn * 0.16})`);
    moodGrad.addColorStop(0.45, `hsla(${baseHue}, 88%, 24%, ${0.08 + dyn * 0.1})`);
    moodGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = moodGrad;
    ctx.fillRect(0, 0, w, h);

    // 1. Deep velvet dark inner petal shadow ring (creates rich ruby-to-black depth)
    ctx.save();
    const petalCount = 34;
    const innerPts: Point2D[] = [];
    for (let i = 0; i < petalCount; i++) {
      const ang = (i / petalCount) * Math.PI * 2;
      const bin = (frame.freqData[(i * 3 + 2) % 120] / 255) * sens;
      const jagged =
        Math.sin(ang * 11 + this.flowTime * 1.2) * minDim * 0.048 +
        Math.cos(ang * 7 - this.flowTime * 0.9) * minDim * 0.035;
      const rr = minDim * (0.21 + this.smoothBass * 0.06) + jagged + bin * minDim * 0.065;
      innerPts.push({
        x: cx + Math.cos(ang) * rr,
        y: cy + Math.sin(ang) * rr,
      });
    }

    traceSmoothSpline(ctx, innerPts, true);
    ctx.strokeStyle = `hsla(${(baseHue + 356) % 360}, 95%, 10%, 0.78)`;
    ctx.lineWidth = Math.max(18, minDim * 0.085);
    ctx.stroke();

    // Dynamic radial burst rays shooting outward on music energy
    ctx.globalCompositeOperation = 'lighter';
    const rayCount = 28;
    for (let r = 0; r < rayCount; r++) {
      const ang = (r / rayCount) * Math.PI * 2 + Math.sin(this.flowTime * 0.4 + r) * 0.09;
      const energy = (frame.freqData[(r * 4 + 3) % 140] / 255) * sens;
      const innerR = minDim * (0.04 + energy * 0.03);
      const outerR = minDim * (0.18 + energy * 0.42 + this.smoothBass * 0.16);

      const rayGrad = ctx.createLinearGradient(
        cx + Math.cos(ang) * innerR,
        cy + Math.sin(ang) * innerR,
        cx + Math.cos(ang) * outerR,
        cy + Math.sin(ang) * outerR,
      );
      rayGrad.addColorStop(0, `hsla(${baseHue}, 95%, 76%, ${0.14 + energy * 0.28})`);
      rayGrad.addColorStop(0.45, `hsla(${baseHue}, 88%, 48%, ${0.1 + energy * 0.22})`);
      rayGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.strokeStyle = rayGrad;
      ctx.lineWidth = 2.5 + energy * 11;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * innerR, cy + Math.sin(ang) * innerR);
      ctx.lineTo(cx + Math.cos(ang) * outerR, cy + Math.sin(ang) * outerR);
      ctx.stroke();
    }

    // 2. Controlled incandescent center flare (blooms dynamically on beats)
    const coreR = minDim * (0.11 + this.smoothBass * 0.085 + this.smoothBeat * 0.04);
    const coreGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR);
    coreGrad.addColorStop(0, `rgba(255, 240, 245, ${0.42 + dyn * 0.36})`);
    coreGrad.addColorStop(0.42, `hsla(${baseHue}, 94%, 62%, ${0.28 + dyn * 0.26})`);
    coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    // 3. Signature glowing elliptical orbital waveform ring
    const orbitSegs = 68;
    const orbitPts: Point2D[] = [];
    const tilt = -0.14 + Math.sin(this.flowTime * 0.35) * 0.18;
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const rxBase = minDim * (0.24 + this.smoothMid * 0.06);
    const ryBase = minDim * (0.36 + this.smoothBass * 0.075);

    for (let i = 0; i < orbitSegs; i++) {
      const frac = i / orbitSegs;
      const ang = frac * Math.PI * 2;
      const wave = sampleSmoothWave(frame.timeData, frac * 0.92);
      const jitter =
        wave * minDim * 0.052 * sens +
        Math.sin(ang * 5 + this.flowTime * 1.65) * minDim * 0.014;
      const lx = Math.cos(ang) * (rxBase + jitter);
      const ly = Math.sin(ang) * (ryBase + jitter);
      orbitPts.push({
        x: cx + lx * cosT - ly * sinT,
        y: cy + lx * sinT + ly * cosT,
      });
    }

    traceSmoothSpline(ctx, orbitPts, true);
    ctx.strokeStyle = `hsla(${baseHue}, 95%, 60%, ${0.24 + dyn * 0.2})`;
    ctx.lineWidth = 6.5;
    ctx.stroke();

    traceSmoothSpline(ctx, orbitPts, true);
    ctx.strokeStyle = `rgba(255, 236, 242, ${0.58 + dyn * 0.32})`;
    ctx.lineWidth = 1.7;
    ctx.stroke();

    // 4. Tangled electric acoustic double-ribbon twisting across the core
    const ribbonCount = 2;
    const ribbonSteps = 46;
    for (let r = 0; r < ribbonCount; r++) {
      const rPts: Point2D[] = [];
      const phase = r * Math.PI * 0.85 + this.flowTime * (1.4 + r * 0.28);
      const spanH = minDim * 0.84;

      for (let i = 0; i <= ribbonSteps; i++) {
        const frac = i / ribbonSteps;
        const yOff = (frac - 0.5) * spanH;
        const env = Math.sin(frac * Math.PI);
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.72 + r * 0.18) % 0.96);
        const twist =
          Math.sin(frac * Math.PI * (4.5 + r * 1.5) + phase) * minDim * 0.1 * env +
          wave * minDim * (0.18 + this.smoothTreble * 0.12) * sens * (0.3 + 0.7 * env);
        const lx = twist;
        const ly = yOff;
        rPts.push({
          x: cx + lx * cosT - ly * sinT,
          y: cy + lx * sinT + ly * cosT,
        });
      }

      traceSmoothSpline(ctx, rPts, false);
      ctx.strokeStyle = `hsla(${baseHue}, 96%, 62%, ${0.26 + dyn * 0.2})`;
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.stroke();

      traceSmoothSpline(ctx, rPts, false);
      ctx.strokeStyle = `rgba(255, 242, 246, ${0.62 + dyn * 0.32})`;
      ctx.lineWidth = 1.65;
      ctx.stroke();
    }

    ctx.restore();

    // Soft dark outer vignette so edges melt gracefully into black
    const vig = ctx.createRadialGradient(cx, cy, minDim * 0.26, cx, cy, maxDim * 0.74);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.58)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  /**
   * Firestorm (Classic WMP Molten Flame & Rising Thermal Smear on Pitch Black)
   * Pure black void with rising crimson-amber-gold flame ribbons, dark smoky eddies,
   * and leaping sparks driven dynamically by bass and drums.
   */
  private renderFirestorm(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w / 2;
    const minDim = Math.min(w, h);
    const dyn = Math.min(1.4, 0.32 + this.smoothBass * 0.78 + this.smoothBeat * 0.45);

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (18 + Math.sin(this.flowTime * 0.32) * 14 + 360) % 360
        : this.colorSpec.baseHue;
    const hotHue = (baseHue + 26) % 360;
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

    // Pure black background
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Single-pass rising thermal convection smear (crisp dark contrast, zero whiteout)
    if (fb && !reducedMotion) {
      const lift = 3.4 + this.smoothBass * 7.5 + this.smoothBeat * 3.5;
      const swayX = Math.sin(this.flowTime * 1.45) * 2.4;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.86;
      ctx.translate(cx + swayX, h * 0.58 - lift);
      ctx.scale(1.014 + this.smoothBass * 0.016, 1.032 + this.smoothMid * 0.026);
      ctx.drawImage(this.feedbackCanvas, -cx, -h * 0.58, w, h);
      ctx.restore();
    }

    // Dark smoky contrast curl eddies carving rich silhouettes through the flames
    ctx.save();
    for (let k = 0; k < 3; k++) {
      const smokePts: Point2D[] = [];
      const steps = 28;
      const baseY = h * (0.6 - k * 0.15);
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const n =
          Math.sin(frac * Math.PI * (3 + k) + this.flowTime * (1.15 + k * 0.35)) * h * 0.048;
        smokePts.push({
          x: frac * w,
          y: baseY + n,
        });
      }
      traceSmoothSpline(ctx, smokePts, false);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.lineWidth = Math.max(18, minDim * 0.085);
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    // Subtle molten floor glow strictly along bottom edge
    const coreGrad = ctx.createRadialGradient(cx, h * 0.94, 0, cx, h * 0.9, Math.max(w, h) * 0.48);
    coreGrad.addColorStop(0, `hsla(${baseHue}, 98%, 48%, ${0.22 + dyn * 0.2})`);
    coreGrad.addColorStop(0.5, `hsla(${emberHue}, 95%, 26%, ${0.12 + dyn * 0.1})`);
    coreGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = coreGrad;
    ctx.fillRect(0, 0, w, h);

    // 3 dynamic acoustic flame ribbons leaping upward out of the dark floor
    const steps = 56;
    for (let layer = 0; layer < 3; layer++) {
      const pts: Point2D[] = [];
      const baseY = h * (0.8 - layer * 0.085);
      const waveAmp = h * (0.14 + this.smoothBass * 0.22 - layer * 0.025) * sens;

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const bin = (frame.freqData[Math.floor(frac * 96) + layer * 10] / 255) * sens;
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.78 + layer * 0.09) % 0.96);
        const tongue = Math.abs(Math.sin(frac * Math.PI * (3.5 + layer) + this.flowTime * (1.7 - layer * 0.25)));
        const taper = 0.2 + 0.8 * Math.sin(frac * Math.PI);
        pts.push({
          x: frac * w,
          y: baseY - (bin * waveAmp * 1.25 + tongue * h * 0.07 * taper) + wave * h * 0.065 * sens,
        });
      }

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${layer === 0 ? emberHue : baseHue}, 100%, ${layer === 2 ? 62 : 48}%, ${0.16 + dyn * 0.14})`;
      ctx.lineWidth = Math.max(14, minDim * (0.052 - layer * 0.01));
      ctx.stroke();

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle =
        layer === 0
          ? `hsla(${hotHue}, 100%, 78%, ${0.48 + dyn * 0.36})`
          : `hsla(${hotHue}, 100%, 66%, ${0.32 + dyn * 0.24})`;
      ctx.lineWidth = layer === 0 ? 2.1 : 1.4;
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Aurora (Classic WMP Northern Lights & Liquid Sky Curtains on Pitch Black)
   * Deep pitch-black polar sky with flowing emerald-teal & violet acoustic light curtains
   * undulating organically with gentle luminance and zero glare.
   */
  private renderAurora(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);
    const dyn = Math.min(1.35, 0.32 + this.smoothMid * 0.72 + this.smoothBass * 0.45);

    const primaryHue =
      this.colorSpec.mode === 'cycle'
        ? (162 + Math.sin(this.flowTime * 0.22) * 24 + 360) % 360
        : this.colorSpec.baseHue;
    const secondaryHue =
      this.colorSpec.mode === 'cycle'
        ? (268 + Math.cos(this.flowTime * 0.19) * 28 + 360) % 360
        : (this.colorSpec.baseHue + 34) % 360;

    if (this.feedbackCanvas.width !== w || this.feedbackCanvas.height !== h) {
      this.feedbackCanvas.width = w;
      this.feedbackCanvas.height = h;
    }
    const fb = this.feedbackCtx;
    if (fb) {
      fb.clearRect(0, 0, w, h);
      fb.drawImage(ctx.canvas, 0, 0, w, h);
    }

    // Pure pitch-black polar sky base
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Silky upward-billowing curtain smear
    if (fb && !reducedMotion) {
      const driftX = Math.sin(this.flowTime * 0.45) * 1.7;
      const liftY = 1.8 + this.smoothMid * 3.1;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.885;
      ctx.translate(cx + driftX, cy - liftY);
      ctx.scale(1.008 + this.smoothBass * 0.012, 1.022 + this.smoothMid * 0.018);
      ctx.drawImage(this.feedbackCanvas, -cx, -cy, w, h);
      ctx.restore();
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    const curtains = 4;
    const steps = 48;

    for (let c = 0; c < curtains; c++) {
      const hue = c % 2 === 0 ? primaryHue : secondaryHue;
      const baseY = h * (0.36 + c * 0.125);
      const pts: Point2D[] = [];
      const phase = this.flowTime * (0.62 - c * 0.09) + c * 1.45;

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.7 + c * 0.14) % 0.95);
        const freq = (frame.freqData[(i * 2 + c * 14) % 140] / 255) * sens;
        const billow =
          Math.sin(frac * Math.PI * (2.2 + c * 0.45) + phase) * h * 0.115 +
          Math.cos(frac * Math.PI * 3.8 - phase * 0.7) * h * 0.045;
        pts.push({
          x: frac * w,
          y: baseY + billow + wave * h * 0.095 * sens - freq * h * 0.068,
        });
      }

      // Moody vertical northern-lights veil
      const veilGrad = ctx.createLinearGradient(0, baseY + h * 0.08, 0, baseY - h * 0.34);
      veilGrad.addColorStop(0, `hsla(${hue}, 95%, 52%, 0)`);
      veilGrad.addColorStop(0.22, `hsla(${hue}, 92%, 48%, ${0.08 + dyn * 0.1})`);
      veilGrad.addColorStop(0.65, `hsla(${secondaryHue}, 88%, 44%, 0.045)`);
      veilGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) * 0.5;
        const my = (pts[i].y + pts[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.lineTo(w, baseY - h * 0.36);
      ctx.lineTo(0, baseY - h * 0.36);
      ctx.closePath();
      ctx.fillStyle = veilGrad;
      ctx.fill();

      // Soft glowing curtain base
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${hue}, 95%, 54%, ${0.14 + dyn * 0.14})`;
      ctx.lineWidth = Math.max(10, minDim * 0.034);
      ctx.stroke();

      // Crisp delicate silk edge
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${hue}, 100%, 78%, ${c === 0 ? 0.52 + dyn * 0.3 : 0.34 + dyn * 0.22})`;
      ctx.lineWidth = c === 0 ? 1.8 : 1.3;
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Solar Eclipse (Classic WMP Dark Eclipse Disk & Explosive Coronal Flare)
   * Pure pitch-black space with a razor-sharp dark eclipse disk surrounded by blazing
   * golden-amber (or custom-tinted) coronal arcs that erupt dynamically with the beat.
   */
  private renderEclipse(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.4, 0.32 + this.smoothBass * 0.78 + this.smoothBeat * 0.5);

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (32 + Math.sin(this.flowTime * 0.24) * 14 + 360) % 360
        : this.colorSpec.baseHue;
    const flareHue = (baseHue + 16) % 360;

    if (this.feedbackCanvas.width !== w || this.feedbackCanvas.height !== h) {
      this.feedbackCanvas.width = w;
      this.feedbackCanvas.height = h;
    }
    const fb = this.feedbackCtx;
    if (fb) {
      fb.clearRect(0, 0, w, h);
      fb.drawImage(ctx.canvas, 0, 0, w, h);
    }

    // Pure deep space black background
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Controlled single-pass coronal radial zoom smear
    if (fb && !reducedMotion) {
      const zoom = 1.036 + this.smoothBass * 0.032 + this.smoothBeat * 0.02;
      const rot = Math.sin(this.flowTime * 0.3) * 0.0045;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.86;
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(this.feedbackCanvas, -cx, -cy, w, h);
      ctx.restore();
    }

    const eclipseR = minDim * (0.195 + this.smoothBass * 0.025);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1. Dynamic coronal plasma rays erupting outward from the dark eclipse rim
    const rays = 36;
    for (let i = 0; i < rays; i++) {
      const ang = (i / rays) * Math.PI * 2 + this.flowTime * 0.14;
      const bin = (frame.freqData[(i * 3 + 2) % 140] / 255) * sens;
      const len = minDim * (0.1 + bin * 0.38 + this.smoothBass * 0.14);
      const sx = cx + Math.cos(ang) * (eclipseR * 0.94);
      const sy = cy + Math.sin(ang) * (eclipseR * 0.94);
      const ex = cx + Math.cos(ang + Math.sin(this.flowTime + i) * 0.09) * (eclipseR + len);
      const ey = cy + Math.sin(ang + Math.sin(this.flowTime + i) * 0.09) * (eclipseR + len);

      const g = ctx.createLinearGradient(sx, sy, ex, ey);
      g.addColorStop(0, `hsla(${flareHue}, 100%, 78%, ${0.22 + bin * 0.38})`);
      g.addColorStop(0.45, `hsla(${baseHue}, 98%, 48%, ${0.12 + bin * 0.24})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.strokeStyle = g;
      ctx.lineWidth = 2.4 + bin * 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
    }

    // 2. Blazing acoustic coronal wave ring hugging the eclipse edge
    const segs = 72;
    const coronaPts: Point2D[] = [];
    for (let i = 0; i < segs; i++) {
      const frac = i / segs;
      const ang = frac * Math.PI * 2;
      const wave = sampleSmoothWave(frame.timeData, frac * 0.92);
      const freq = (frame.freqData[(i * 2) % 128] / 255) * sens;
      const prominence =
        Math.max(0, Math.sin(ang * 4 + this.flowTime * 0.95)) * minDim * 0.055 * (0.35 + this.smoothMid) +
        freq * minDim * 0.068 +
        wave * minDim * 0.036;
      const r = eclipseR * 1.02 + Math.max(0, prominence);
      coronaPts.push({
        x: cx + Math.cos(ang) * r,
        y: cy + Math.sin(ang) * r,
      });
    }

    traceSmoothSpline(ctx, coronaPts, true);
    ctx.strokeStyle = `hsla(${baseHue}, 100%, 52%, ${0.32 + dyn * 0.24})`;
    ctx.lineWidth = Math.max(8, minDim * 0.028);
    ctx.stroke();

    traceSmoothSpline(ctx, coronaPts, true);
    ctx.strokeStyle = `rgba(255, 245, 224, ${0.58 + dyn * 0.34})`;
    ctx.lineWidth = 2.0;
    ctx.stroke();

    // Diamond-ring solar flare glinting dynamically on treble peaks
    const diamondAng = this.flowTime * 0.35 - Math.PI * 0.28;
    const dx = cx + Math.cos(diamondAng) * eclipseR;
    const dy = cy + Math.sin(diamondAng) * eclipseR;
    const flareR = minDim * (0.075 + this.smoothTreble * 0.095 + this.smoothBeat * 0.075);
    const diamondGrad = ctx.createRadialGradient(dx, dy, 0, dx, dy, flareR);
    diamondGrad.addColorStop(0, `rgba(255, 250, 238, ${0.65 + this.smoothBeat * 0.3})`);
    diamondGrad.addColorStop(0.35, `hsla(${flareHue}, 100%, 66%, 0.45)`);
    diamondGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = diamondGrad;
    ctx.beginPath();
    ctx.arc(dx, dy, flareR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // 3. Pitch-black velvet eclipse core disk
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

    // Soft outer space vignette
    const vig = ctx.createRadialGradient(cx, cy, minDim * 0.3, cx, cy, maxDim * 0.74);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.52)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  /**
   * Kaleidoscope (Classic WMP Stained-Glass Blooming Liquid Petals on Pitch Black)
   * Pure black void with jewel-toned 8-fold mirrored stained-glass fluid petals unfolding
   * dynamically from the center with crisp dark leading borders and glowing silk edges.
   */
  private renderKaleidoscope(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    sens: number,
    reducedMotion: boolean,
  ): void {
    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);
    const maxDim = Math.max(w, h);
    const dyn = Math.min(1.4, 0.32 + this.smoothBass * 0.75 + this.smoothBeat * 0.48);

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

    // Pure black background
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Hypnotic outward blooming + gently rotating feedback smear
    if (fb && !reducedMotion) {
      const zoom = 1.024 + this.smoothBass * 0.028;
      const rot = Math.sin(this.flowTime * 0.34) * 0.012;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 0.875;
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.scale(zoom, zoom);
      ctx.drawImage(this.feedbackCanvas, -cx, -cy, w, h);
      ctx.restore();
    }

    const folds = 8;
    const segs = 26;
    const petalPts: Point2D[] = [];
    for (let i = 0; i <= segs; i++) {
      const frac = i / segs;
      const wave = sampleSmoothWave(frame.timeData, frac * 0.75);
      const freq = (frame.freqData[(i * 3 + 4) % 120] / 255) * sens;
      const r = minDim * (0.04 + frac * (0.34 + this.smoothBass * 0.16));
      const ang =
        Math.sin(frac * Math.PI * 1.8 + this.flowTime * 0.95) * 0.44 +
        wave * 0.32 * sens +
        freq * 0.14;
      petalPts.push({
        x: Math.cos(ang) * r,
        y: Math.sin(ang) * r,
      });
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.swirlAngle * 0.45);

    for (let f = 0; f < folds; f++) {
      const sliceAng = (f / folds) * Math.PI * 2;
      const hue = this.getHue(f * 26);

      for (const mirror of [1, -1]) {
        ctx.save();
        ctx.rotate(sliceAng);
        ctx.scale(1, mirror);

        // Deep black stained-glass leading shadow behind each petal
        traceSmoothSpline(ctx, petalPts, false);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.lineWidth = Math.max(12, minDim * 0.036);
        ctx.lineCap = 'round';
        ctx.stroke();

        // Rich jewel-toned translucent petal glow
        ctx.globalCompositeOperation = 'lighter';
        traceSmoothSpline(ctx, petalPts, false);
        ctx.strokeStyle = `hsla(${hue}, 95%, 52%, ${0.22 + dyn * 0.2})`;
        ctx.lineWidth = Math.max(6, minDim * 0.018);
        ctx.stroke();

        // Crisp crystalline highlight edge
        traceSmoothSpline(ctx, petalPts, false);
        ctx.strokeStyle = `hsla(${hue}, 95%, 84%, ${0.42 + dyn * 0.32})`;
        ctx.lineWidth = 1.4;
        ctx.stroke();

        ctx.restore();
      }
    }

    // Controlled jewel gem core
    ctx.globalCompositeOperation = 'lighter';
    const gemR = minDim * (0.085 + this.smoothBass * 0.055);
    const gemGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, gemR);
    gemGrad.addColorStop(0, `hsla(${baseHue}, 85%, 86%, ${0.48 + dyn * 0.28})`);
    gemGrad.addColorStop(0.5, `hsla(${baseHue}, 95%, 52%, ${0.26 + dyn * 0.18})`);
    gemGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = gemGrad;
    ctx.beginPath();
    ctx.arc(0, 0, gemR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();

    // Soft outer dark vignette
    const vig = ctx.createRadialGradient(cx, cy, minDim * 0.28, cx, cy, maxDim * 0.74);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(0, 0, 0, 0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  /**
   * Plenoptic: Starlight (Curving Luminous Nebula Currents)
   */
  private renderPlenoptic(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    frame: AudioFrame,
    _sens: number,
    reducedMotion: boolean,
  ): void {
    ctx.fillStyle = 'rgba(0, 2, 9, 0.2)';
    ctx.fillRect(0, 0, w, h);

    const cx = w / 2;
    const cy = h / 2;
    const speed = reducedMotion ? 0.002 : 0.004 + this.smoothBass * 0.018 + frame.beat * 0.01;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (const s of this.stars) {
      const prevZ = s.z;
      s.z -= speed;
      if (s.z <= 0.03) {
        s.x = (Math.random() - 0.5) * 2.2;
        s.y = (Math.random() - 0.5) * 2.2;
        s.z = 1.0;
        continue;
      }

      const swirl = (1 - s.z) * 0.45 * s.curve + Math.sin(this.flowTime * 0.5) * 0.15;
      const cosS = Math.cos(swirl);
      const sinS = Math.sin(swirl);
      const rx = s.x * cosS - s.y * sinS;
      const ry = s.x * sinS + s.y * cosS;

      const sx = cx + (rx / s.z) * (w * 0.44);
      const sy = cy + (ry / s.z) * (h * 0.44);
      const px = cx + (s.x / prevZ) * (w * 0.44);
      const py = cy + (s.y / prevZ) * (h * 0.44);
      const mx = (sx + px) * 0.5 + (sy - py) * 0.25 * s.curve;
      const my = (sy + py) * 0.5 - (sx - px) * 0.25 * s.curve;

      const alpha = Math.min(0.95, (1 - s.z) * 1.25);
      const hue = this.getHue(s.hueOffset);
      ctx.strokeStyle = `hsla(${hue}, 92%, 78%, ${alpha})`;
      ctx.lineWidth = Math.max(1.2, (1 - s.z) * (2.4 + this.smoothTreble * 1.8));
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(mx, my, sx, sy);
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
   * Electric Nebula (Swirling Deep-Space Plasma Clouds & Audio Lightning Arcs)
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
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const dyn = Math.min(1.4, 0.34 + this.smoothBass * 0.78 + this.smoothBeat * 0.52);

    const nebulaImg = textureBank.getImage('electricNebula');
    const smokeImg = textureBank.getImage('smokeCloud');

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      1.018 + this.smoothBass * 0.028,
      Math.sin(this.flowTime * 0.38) * 0.011,
      Math.cos(this.flowTime * 0.42) * 1.1,
      Math.sin(this.flowTime * 0.37) * 0.9,
      0.86,
      reducedMotion,
    );

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (255 + Math.sin(this.flowTime * 0.25) * 48 + 360) % 360
        : this.colorSpec.baseHue;

    // Dual counter-rotating seamless nebula sheets
    if (nebulaImg) {
      const drift1 = this.flowTime * 34;
      const drift2 = -this.flowTime * 26;
      const scale1 = (minDim / 220) * (0.95 + this.smoothBass * 0.22);
      const scale2 = (minDim / 180) * (1.15 - this.smoothMid * 0.16);

      this.drawTiledTexture(
        ctx,
        nebulaImg,
        w,
        h,
        drift1,
        Math.sin(this.flowTime * 0.4) * 90,
        scale1,
        this.swirlAngle * 0.22,
        0.34 + dyn * 0.22,
        'screen',
      );
      this.drawTiledTexture(
        ctx,
        nebulaImg,
        w,
        h,
        Math.cos(this.flowTime * 0.35) * 80,
        drift2,
        scale2,
        -this.swirlAngle * 0.17 + 0.8,
        0.24 + dyn * 0.18,
        'lighter',
      );
    }

    if (smokeImg) {
      this.drawTiledTexture(
        ctx,
        smokeImg,
        w,
        h,
        -this.flowTime * 18,
        this.flowTime * 22,
        (minDim / 320) * (1.0 + this.smoothMid * 0.25),
        this.swirlAngle * 0.09,
        0.14 + this.smoothMid * 0.12,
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

    // Crackling curved electrical plasma ribbons driven by waveform
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const arcCount = 3;
    const steps = 48;
    for (let a = 0; a < arcCount; a++) {
      const pts: Point2D[] = [];
      const angleBase = this.swirlAngle * (a % 2 === 0 ? 0.32 : -0.24) + (a * Math.PI) / arcCount;
      const cosA = Math.cos(angleBase);
      const sinA = Math.sin(angleBase);
      const span = minDim * (0.48 + this.smoothBass * 0.14);

      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const along = (frac - 0.5) * span * 2;
        const env = Math.sin(frac * Math.PI);
        const wave = sampleSmoothWave(frame.timeData, (frac * 0.8 + a * 0.17) % 0.96);
        const freq = (frame.freqData[(i * 2 + a * 18) % 140] / 255) * sens;
        const bend =
          (wave * minDim * 0.18 * sens + Math.sin(frac * Math.PI * 4 + this.flowTime * 2.2 + a) * minDim * 0.045) *
          env *
          (0.65 + freq * 0.7);
        pts.push({
          x: cx + cosA * along - sinA * bend,
          y: cy + sinA * along + cosA * bend,
        });
      }

      const arcHue = (baseHue + a * 26) % 360;
      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${arcHue}, 95%, 56%, ${0.14 + dyn * 0.16})`;
      ctx.lineWidth = 7 + this.smoothBass * 7;
      ctx.stroke();

      traceSmoothSpline(ctx, pts, false);
      ctx.strokeStyle = `hsla(${(arcHue + 18) % 360}, 100%, 82%, ${0.38 + dyn * 0.32})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.restore();

    this.drawDarkVignette(ctx, w, h, 0.22, 0.72);
  }

  /**
   * Planet Earth (Real-Time 3D Spinning Globe in Deep Space)
   * Combines day Earth, night city lights, drifting clouds, Milky Way starfield,
   * atmospheric rim glow, and a tilted 3D frequency ring orbiting around Earth.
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
    const dyn = Math.min(1.4, 0.32 + this.smoothBass * 0.76 + this.smoothBeat * 0.52);

    const starsImg = textureBank.getImage('starsMap');
    const dayBuf = textureBank.getBuffer('earthDay', 512, 256);
    const nightBuf = textureBank.getBuffer('earthNight', 512, 256);
    const cloudBuf = textureBank.getBuffer('earthClouds', 512, 256);

    const rimHue = this.colorSpec.mode === 'cycle' ? 206 : this.colorSpec.baseHue;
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
        -this.flowTime * 10,
        Math.sin(this.flowTime * 0.14) * 18,
        Math.max(w / Math.max(1, starsImg.naturalWidth), h / Math.max(1, starsImg.naturalHeight)) * 1.15,
        Math.sin(this.flowTime * 0.08) * 0.04,
        0.55 + this.smoothTreble * 0.2,
        'screen',
      );
    }

    const globeRadius = minDim * (0.285 + this.smoothBass * 0.022 + this.smoothBeat * 0.012);
    const ringTiltX = 0.31 + Math.sin(this.flowTime * 0.35) * 0.06;
    const ringRoll = -0.26 + Math.cos(this.flowTime * 0.28) * 0.05;
    const ringRadius = globeRadius * (1.42 + this.smoothMid * 0.08);
    const ringSegs = 96;

    const buildOrbitRing = (half: 'back' | 'front') => {
      const pts: Point2D[] = [];
      const startI = half === 'back' ? ringSegs / 2 : 0;
      const endI = half === 'back' ? ringSegs : ringSegs / 2;
      const cosRoll = Math.cos(ringRoll);
      const sinRoll = Math.sin(ringRoll);

      for (let i = startI; i <= endI; i++) {
        const theta = (i / ringSegs) * Math.PI * 2;
        const bin = (frame.freqData[(i * 2) % 128] / 255) * sens;
        const wave = sampleSmoothWave(frame.timeData, (i / ringSegs) % 0.98);
        const r = ringRadius + bin * minDim * 0.055 + wave * minDim * 0.024 * sens;
        const x3 = Math.cos(theta) * r;
        const y3 = Math.sin(theta) * r * ringTiltX;
        pts.push({
          x: cx + x3 * cosRoll - y3 * sinRoll,
          y: cy + x3 * sinRoll + y3 * cosRoll,
        });
      }
      return pts;
    };

    // Draw back half of 3D orbiting frequency ring BEHIND Earth
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const backPts = buildOrbitRing('back');
    traceSmoothSpline(ctx, backPts, false);
    ctx.strokeStyle = `hsla(${rimHue}, 92%, 52%, ${0.14 + dyn * 0.14})`;
    ctx.lineWidth = 7;
    ctx.stroke();
    traceSmoothSpline(ctx, backPts, false);
    ctx.strokeStyle = `hsla(${(rimHue + 18) % 360}, 95%, 74%, ${0.28 + dyn * 0.22})`;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();

    // Soft atmospheric outer glow behind the globe
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const haloGrad = ctx.createRadialGradient(
      cx - globeRadius * 0.12,
      cy - globeRadius * 0.08,
      globeRadius * 0.86,
      cx,
      cy,
      globeRadius * 1.38,
    );
    haloGrad.addColorStop(0, `hsla(${rimHue}, 95%, 58%, ${0.26 + dyn * 0.2})`);
    haloGrad.addColorStop(0.45, `hsla(${rimHue}, 92%, 44%, ${0.11 + dyn * 0.08})`);
    haloGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, globeRadius * 1.38, 0, Math.PI * 2);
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

      const spinU = ((reducedMotion ? 0.12 : this.flowTime * 0.048) % 1 + 1) % 1;
      const cloudSpinU = ((spinU * 1.32 + 0.25) % 1 + 1) % 1;
      const cityBoost = 1.05 + this.smoothTreble * 0.9 + this.smoothBeat * 0.55;
      const rimIntensity = 0.42 + dyn * 0.34;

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
        // Smooth day/night terminator curve
        const tRaw = (ndotl + 0.16) / 0.46;
        const dayWeight = tRaw <= 0 ? 0 : tRaw >= 1 ? 1 : tRaw * tRaw * (3 - 2 * tRaw);
        const nightWeight = 1 - dayWeight;

        let r = dayData[pDay] * (0.06 + dayLit * 0.94);
        let g = dayData[pDay + 1] * (0.07 + dayLit * 0.94);
        let b = dayData[pDay + 2] * (0.09 + dayLit * 0.96);

        // Drifting clouds illuminated by sunlight
        if (cloudData) {
          const uCloud = (this.earthU[idx] + cloudSpinU) % 1;
          const txCloud = (uCloud * bw) | 0;
          const pCloud = (ty * bw + txCloud) << 2;
          const cVal = (cloudData[pCloud] / 255) * 0.62 * (0.1 + dayLit * 0.9);
          r = r * (1 - cVal) + 235 * cVal;
          g = g * (1 - cVal) + 242 * cVal;
          b = b * (1 - cVal) + 252 * cVal;
        }

        // Warm city lights emerging on the dark hemisphere
        if (nightData && nightWeight > 0.01) {
          const nr = nightData[pDay] * nightWeight * cityBoost * 1.45;
          const ng = nightData[pDay + 1] * nightWeight * cityBoost * 1.25;
          const nb = nightData[pDay + 2] * nightWeight * cityBoost * 0.9;
          r += nr;
          g += ng;
          b += nb;
        }

        // Atmospheric Fresnel rim glow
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
      // Smooth dark-blue sphere fallback while texture decodes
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

    // Draw front half of 3D orbiting frequency ring IN FRONT of Earth
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const frontPts = buildOrbitRing('front');
    traceSmoothSpline(ctx, frontPts, false);
    ctx.strokeStyle = `hsla(${rimHue}, 95%, 56%, ${0.22 + dyn * 0.22})`;
    ctx.lineWidth = 8.5;
    ctx.stroke();
    traceSmoothSpline(ctx, frontPts, false);
    ctx.strokeStyle = `hsla(${(rimHue + 20) % 360}, 100%, 84%, ${0.52 + dyn * 0.34})`;
    ctx.lineWidth = 1.9;
    ctx.stroke();
    ctx.restore();

    this.drawDarkVignette(ctx, w, h, 0.34, 0.56);
  }

  /**
   * Fractal Spiral (Breathing Nautilus Spiral Feedback Tunnel on Pitch Black)
   * Powered by OctagonalRoach spiral fractal warped in counter-rotating liquid feedback.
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
    const dyn = Math.min(1.4, 0.3 + this.smoothBass * 0.78 + this.smoothBeat * 0.5);

    const spiralImg = textureBank.getImage('fractalSpiral');
    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (162 + Math.sin(this.flowTime * 0.24) * 34 + 360) % 360
        : this.colorSpec.baseHue;

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      1.022 + this.smoothBass * 0.032,
      Math.sin(this.flowTime * 0.45) * 0.018 + this.smoothMid * 0.008,
      Math.cos(this.flowTime * 0.4) * 0.8,
      Math.sin(this.flowTime * 0.35) * 0.8,
      0.86,
      reducedMotion,
    );

    if (spiralImg) {
      const drawSize = maxDim * (0.94 + this.smoothBass * 0.16 + this.smoothBeat * 0.08);
      const aspect = spiralImg.naturalWidth / Math.max(1, spiralImg.naturalHeight);
      const dw = drawSize * aspect;
      const dh = drawSize;

      // Primary spiral layer
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.swirlAngle * 0.36);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.32 + dyn * 0.22;
      ctx.drawImage(spiralImg, -dw * 0.5, -dh * 0.5, dw, dh);
      ctx.restore();

      // Mirrored counter-spinning harmonic layer
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-this.swirlAngle * 0.24 + Math.PI * 0.5);
      ctx.scale(-0.76 - this.smoothMid * 0.12, 0.76 + this.smoothMid * 0.12);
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

    // Fine glowing logarithmic spiral waveform at center
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    const pts: Point2D[] = [];
    const total = 72;
    for (let i = 0; i <= total; i++) {
      const frac = i / total;
      const ang = frac * Math.PI * 6 + this.swirlAngle * 0.6;
      const wave = sampleSmoothWave(frame.timeData, frac * 0.92);
      const r = frac * minDim * (0.34 + this.smoothBass * 0.08) + wave * minDim * 0.032 * sens;
      pts.push({
        x: cx + Math.cos(ang) * r,
        y: cy + Math.sin(ang) * r,
      });
    }
    traceSmoothSpline(ctx, pts, false);
    ctx.strokeStyle = `hsla(${baseHue}, 95%, 64%, ${0.22 + dyn * 0.2})`;
    ctx.lineWidth = 4.5;
    ctx.stroke();
    traceSmoothSpline(ctx, pts, false);
    ctx.strokeStyle = `hsla(${(baseHue + 22) % 360}, 100%, 84%, ${0.42 + dyn * 0.28})`;
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.restore();

    this.drawDarkVignette(ctx, w, h, 0.2, 0.74);
  }

  /**
   * Liquid Chrome (Morphing Glossy Mercury Ripples & Metallic Bubbles)
   * Blends seamless worms liquid-chrome ripples + metallic cells with moody color tinting.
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
    const dyn = Math.min(1.38, 0.3 + this.smoothBass * 0.78 + this.smoothBeat * 0.5);

    const chromeImg = textureBank.getImage('liquidChrome');
    const cellsImg = textureBank.getImage('chromeCells');

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (228 + Math.sin(this.flowTime * 0.28) * 58 + 360) % 360
        : this.colorSpec.baseHue;

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      1.015 + this.smoothBass * 0.025,
      Math.sin(this.flowTime * 0.34) * 0.009,
      Math.sin(this.flowTime * 0.5) * 1.3,
      Math.cos(this.flowTime * 0.42) * 1.1,
      0.85,
      reducedMotion,
    );

    if (chromeImg) {
      const s1 = (minDim / 360) * (1.05 + Math.sin(this.flowTime * 0.45) * 0.14 + this.smoothBass * 0.22);
      this.drawTiledTexture(
        ctx,
        chromeImg,
        w,
        h,
        this.flowTime * 28,
        Math.sin(this.flowTime * 0.35) * 70,
        s1,
        this.swirlAngle * 0.14,
        0.34 + dyn * 0.18,
        'screen',
      );
    }

    if (cellsImg) {
      const s2 = (minDim / 230) * (1.0 + this.smoothMid * 0.2);
      this.drawTiledTexture(
        ctx,
        cellsImg,
        w,
        h,
        -this.flowTime * 22,
        this.flowTime * 19,
        s2,
        -this.swirlAngle * 0.18,
        0.26 + dyn * 0.2,
        'lighten',
      );
    }

    // Moody liquid metallic tinting (keeps shadows velvety dark, highlights jewel-metallic)
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const tintGrad = ctx.createRadialGradient(cx, cy, minDim * 0.04, cx, cy, Math.max(w, h) * 0.68);
    tintGrad.addColorStop(0, `hsla(${baseHue}, 76%, 62%, 0.92)`);
    tintGrad.addColorStop(0.55, `hsla(${(baseHue + 28) % 360}, 84%, 36%, 0.94)`);
    tintGrad.addColorStop(1, 'rgba(2, 4, 10, 0.98)');
    ctx.fillStyle = tintGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // Expanding mercury shockwave rings triggered on beat
    if (frame.beat > 0.34 && this.ripples.length < 7) {
      this.ripples.push({
        r: minDim * 0.06,
        alpha: 0.55,
        hue: baseHue,
        cxOff: (Math.random() - 0.5) * minDim * 0.05,
        cyOff: (Math.random() - 0.5) * minDim * 0.05,
        wobbleSeed: Math.random() * Math.PI * 2,
      });
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const rp = this.ripples[i];
      rp.r += reducedMotion ? 1.0 : 2.6 + this.smoothBass * 5.2;
      rp.alpha *= 0.952;
      if (rp.alpha < 0.02 || rp.r > Math.max(w, h) * 0.72) {
        this.ripples.splice(i, 1);
        continue;
      }

      const ringPts: Point2D[] = [];
      const segs = 56;
      for (let s = 0; s < segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const bin = (frame.freqData[(s * 2) % 120] / 255) * sens;
        const wob = Math.sin(ang * 5 + this.flowTime * 2 + rp.wobbleSeed) * 6 + bin * 14;
        ringPts.push({
          x: cx + rp.cxOff + Math.cos(ang) * (rp.r + wob),
          y: cy + rp.cyOff + Math.sin(ang) * (rp.r + wob),
        });
      }
      traceSmoothSpline(ctx, ringPts, true);
      ctx.strokeStyle = `hsla(${rp.hue}, 92%, 72%, ${rp.alpha * 0.62})`;
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    ctx.restore();

    this.drawDarkVignette(ctx, w, h, 0.22, 0.7);
  }

  /**
   * Optical Vortex (Classic MilkDrop Spinning Warp Grid & Concentric Pulse Rings)
   * Combines bw3 optical grid with grad16 color rings over pitch black with toned-down contrast.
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
    const dyn = Math.min(1.35, 0.28 + this.smoothBass * 0.74 + this.smoothBeat * 0.48);

    const warpImg = textureBank.getImage('opticalWarp');
    const ringsImg = textureBank.getImage('colorRings');

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (this.hueClock + 20) % 360
        : this.colorSpec.baseHue;

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      1.024 + this.smoothBass * 0.036,
      Math.sin(this.flowTime * 0.55) * 0.022,
      0,
      0,
      0.84,
      reducedMotion,
    );

    if (warpImg) {
      const size = maxDim * (1.06 + Math.sin(this.flowTime * 0.7) * 0.08 + this.smoothBass * 0.14);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.swirlAngle * 0.42);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.22 + dyn * 0.15;
      ctx.drawImage(warpImg, -size * 0.5, -size * 0.5, size, size);
      ctx.restore();
    }

    // Colorize the B&W optical grid through concentric color rings or custom color glow
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    if (this.colorSpec.mode === 'cycle' && ringsImg) {
      const ringSize = maxDim * (1.05 + this.smoothMid * 0.24);
      ctx.translate(cx, cy);
      ctx.rotate(-this.swirlAngle * 0.35);
      ctx.globalAlpha = 0.92;
      ctx.drawImage(ringsImg, -ringSize * 0.5, -ringSize * 0.5, ringSize, ringSize);
    } else {
      const colGrad = ctx.createRadialGradient(cx, cy, minDim * 0.03, cx, cy, maxDim * 0.65);
      colGrad.addColorStop(0, `hsla(${(baseHue + 24) % 360}, 95%, 64%, 0.95)`);
      colGrad.addColorStop(0.5, `hsla(${baseHue}, 92%, 44%, 0.96)`);
      colGrad.addColorStop(1, 'rgba(3, 5, 12, 0.98)');
      ctx.fillStyle = colGrad;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();

    // Crisp audio-modulated glowing center vortex ring
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const segs = 72;
    const pts: Point2D[] = [];
    const baseR = minDim * (0.2 + this.smoothBass * 0.09);
    for (let i = 0; i < segs; i++) {
      const ang = (i / segs) * Math.PI * 2 + this.swirlAngle * 0.45;
      const bin = (frame.freqData[(i * 2) % 128] / 255) * sens;
      const wave = sampleSmoothWave(frame.timeData, (i / segs) % 0.97);
      const r = baseR + bin * minDim * 0.09 + wave * minDim * 0.04 * sens;
      pts.push({
        x: cx + Math.cos(ang) * r,
        y: cy + Math.sin(ang) * r,
      });
    }
    traceSmoothSpline(ctx, pts, true);
    ctx.strokeStyle = `hsla(${baseHue}, 95%, 58%, ${0.2 + dyn * 0.2})`;
    ctx.lineWidth = 6.5;
    ctx.stroke();
    traceSmoothSpline(ctx, pts, true);
    ctx.strokeStyle = `hsla(${(baseHue + 18) % 360}, 100%, 82%, ${0.46 + dyn * 0.3})`;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();

    this.drawDarkVignette(ctx, w, h, 0.18, 0.76);
  }

  /**
   * Escher Cubes (Infinite Isometric 3D Cube Hall Zooming to the Beat)
   * Tiles PEcubesBW & PEpyramid1 with moody jewel spotlighting and geometric frequency waves.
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
    const dyn = Math.min(1.38, 0.3 + this.smoothBass * 0.76 + this.smoothBeat * 0.48);

    const cubesImg = textureBank.getImage('escherCubes');
    const pyramidImg = textureBank.getImage('escherPyramids');

    const baseHue =
      this.colorSpec.mode === 'cycle'
        ? (208 + Math.sin(this.flowTime * 0.26) * 52 + 360) % 360
        : this.colorSpec.baseHue;

    this.applyLiquidFeedback(
      ctx,
      w,
      h,
      1.02 + this.smoothBass * 0.03,
      Math.sin(this.flowTime * 0.3) * 0.008,
      Math.sin(this.flowTime * 0.45) * 1.2,
      Math.cos(this.flowTime * 0.38) * 1.2,
      0.84,
      reducedMotion,
    );

    // Infinite zooming isometric cube lattice
    if (cubesImg) {
      const zoomCycle = 0.75 + ((this.flowTime * 0.18) % 0.75);
      const scale = (minDim / 240) * (zoomCycle + this.smoothBass * 0.18);
      this.drawTiledTexture(
        ctx,
        cubesImg,
        w,
        h,
        this.flowTime * 22,
        this.flowTime * 14,
        scale,
        Math.sin(this.flowTime * 0.25) * 0.22,
        0.26 + dyn * 0.16,
        'screen',
      );
    }

    if (pyramidImg) {
      const scale2 = (minDim / 280) * (1.2 + this.smoothMid * 0.16);
      this.drawTiledTexture(
        ctx,
        pyramidImg,
        w,
        h,
        -this.flowTime * 15,
        -this.flowTime * 19,
        scale2,
        -Math.sin(this.flowTime * 0.22) * 0.18,
        0.16 + this.smoothMid * 0.12,
        'lighten',
      );
    }

    // Deep atmospheric jewel spotlight so cubes emerge dramatically from pitch black
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    const spotGrad = ctx.createRadialGradient(
      cx + Math.sin(this.flowTime * 0.5) * minDim * 0.1,
      cy + Math.cos(this.flowTime * 0.42) * minDim * 0.08,
      minDim * 0.04,
      cx,
      cy,
      maxDim * 0.64,
    );
    spotGrad.addColorStop(0, `hsla(${(baseHue + 16) % 360}, 88%, 62%, 0.94)`);
    spotGrad.addColorStop(0.45, `hsla(${baseHue}, 88%, 34%, 0.96)`);
    spotGrad.addColorStop(1, 'rgba(2, 3, 8, 0.99)');
    ctx.fillStyle = spotGrad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // 3 nested pulsing isometric hexagons tracing the beat
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    for (let ring = 0; ring < 3; ring++) {
      const bin = (frame.freqData[ring * 14 + 4] / 255) * sens;
      const r = minDim * (0.14 + ring * 0.115 + this.smoothBass * 0.05 + bin * 0.045);
      const rot = this.swirlAngle * (ring % 2 === 0 ? 0.22 : -0.18) + (ring * Math.PI) / 6;
      const hue = (baseHue + ring * 24) % 360;

      ctx.beginPath();
      for (let side = 0; side <= 6; side++) {
        const ang = rot + (side / 6) * Math.PI * 2;
        const px = cx + Math.cos(ang) * r;
        const py = cy + Math.sin(ang) * r;
        if (side === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      ctx.strokeStyle = `hsla(${hue}, 94%, 56%, ${0.14 + dyn * 0.14})`;
      ctx.lineWidth = 6.5;
      ctx.stroke();

      ctx.strokeStyle = `hsla(${(hue + 20) % 360}, 100%, 82%, ${0.38 + dyn * 0.28})`;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();

    this.drawDarkVignette(ctx, w, h, 0.2, 0.78);
  }
}
