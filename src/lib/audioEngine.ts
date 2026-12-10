import { EQ_FREQUENCIES } from './skins';
import type { AudioFrame, AudioInputKind, SynthPresetId } from '../types/player';

interface SynthStepConfig {
  bpm: number;
  bassNotes: number[];
  leadNotes: number[];
  kickSteps: number[];
  snareSteps: number[];
  hatSteps: number[];
  leadWave: OscillatorType;
  bassWave: OscillatorType;
  cutoffBase: number;
}

const SYNTH_CONFIGS: Record<SynthPresetId, SynthStepConfig> = {
  'y2k-trance': {
    bpm: 136,
    bassNotes: [55, 55, 55, 55, 43.65, 43.65, 49, 49, 55, 55, 65.41, 65.41, 49, 49, 43.65, 49],
    leadNotes: [220, 329.63, 440, 523.25, 440, 329.63, 392, 493.88, 261.63, 329.63, 523.25, 659.25, 587.33, 493.88, 392, 329.63],
    kickSteps: [0, 4, 8, 12],
    snareSteps: [4, 12],
    hatSteps: [2, 6, 10, 14, 15],
    leadWave: 'sawtooth',
    bassWave: 'sawtooth',
    cutoffBase: 1400,
  },
  'jungle-97': {
    bpm: 162,
    bassNotes: [41.2, 0, 41.2, 0, 49, 0, 0, 46.25, 41.2, 0, 55, 0, 49, 0, 36.71, 0],
    leadNotes: [246.94, 0, 293.66, 369.99, 0, 329.63, 0, 440, 293.66, 0, 246.94, 0, 369.99, 329.63, 293.66, 0],
    kickSteps: [0, 2, 10],
    snareSteps: [4, 7, 12, 14],
    hatSteps: [0, 1, 2, 3, 5, 6, 8, 9, 11, 13, 15],
    leadWave: 'triangle',
    bassWave: 'sine',
    cutoffBase: 950,
  },
  'acid-303': {
    bpm: 128,
    bassNotes: [65.41, 65.41, 130.81, 65.41, 77.78, 65.41, 98, 130.81, 65.41, 58.27, 65.41, 116.54, 98, 77.78, 65.41, 130.81],
    leadNotes: [261.63, 0, 311.13, 0, 392, 0, 311.13, 261.63, 0, 233.08, 261.63, 0, 392, 466.16, 392, 0],
    kickSteps: [0, 4, 8, 12],
    snareSteps: [4, 12],
    hatSteps: [2, 6, 10, 14],
    leadWave: 'square',
    bassWave: 'sawtooth',
    cutoffBase: 720,
  },
  'triphop-01': {
    bpm: 92,
    bassNotes: [55, 0, 0, 55, 0, 0, 49, 0, 43.65, 0, 0, 43.65, 0, 49, 0, 0],
    leadNotes: [220, 261.63, 329.63, 0, 293.66, 0, 246.94, 220, 196, 0, 261.63, 329.63, 0, 293.66, 246.94, 0],
    kickSteps: [0, 6, 10],
    snareSteps: [4, 12],
    hatSteps: [0, 2, 4, 6, 8, 10, 12, 14],
    leadWave: 'sine',
    bassWave: 'triangle',
    cutoffBase: 650,
  },
};

export class PulseAudioEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private preampNode: GainNode | null = null;
  private eqNodes: BiquadFilterNode[] = [];
  private pannerNode: StereoPannerNode | null = null;
  private masterGain: GainNode | null = null;

  private audioEl: HTMLAudioElement | null = null;
  private mediaElSource: MediaElementAudioSourceNode | null = null;
  private liveStream: MediaStream | null = null;
  private liveSource: MediaStreamAudioSourceNode | null = null;

  private inputKind: AudioInputKind = 'synth';
  private isPlaying = false;
  private volume = 0.78;
  private balance = 0;
  private preampDb = 0;
  private eqGains: number[] = EQ_FREQUENCIES.map(() => 0);

  // Internal procedural retro synth state
  private synthPreset: SynthPresetId = 'y2k-trance';
  private synthTimer: number | null = null;
  private synthStep = 0;
  private synthElapsedSec = 0;
  private synthDurationSec = 240;
  private noiseBuffer: AudioBuffer | null = null;

  // Spotify beat-synced telemetry fallback (when Spotify is playing on another device without tab capture)
  private spotifySyncParams = { active: false, bpm: 120, energy: 0.7, danceability: 0.7 };

  // Analysis buffers
  private freqData = new Uint8Array(1024);
  private timeData = new Uint8Array(2048);
  private prevBass = 0;
  private avgBass = 0.2;
  private prevMid = 0;
  private beatDecay = 0;

  private onEndedCallback: (() => void) | null = null;
  private onLiveCaptureEnded: (() => void) | null = null;

  private ensureContext(): AudioContext {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx();

    this.preampNode = this.ctx.createGain();
    this.preampNode.gain.value = Math.pow(10, this.preampDb / 20);

    this.eqNodes = EQ_FREQUENCIES.map((freq, idx) => {
      const filter = this.ctx!.createBiquadFilter();
      filter.type = idx === 0 ? 'lowshelf' : idx === EQ_FREQUENCIES.length - 1 ? 'highshelf' : 'peaking';
      filter.frequency.value = freq;
      filter.Q.value = 1.4;
      filter.gain.value = this.eqGains[idx] ?? 0;
      return filter;
    });

    this.pannerNode = this.ctx.createStereoPanner();
    this.pannerNode.pan.value = this.balance;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume;

    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.62;

    // Chain: preamp -> eq[0..9] -> panner -> masterGain -> analyser -> destination
    let head: AudioNode = this.preampNode;
    for (const eq of this.eqNodes) {
      head.connect(eq);
      head = eq;
    }
    head.connect(this.pannerNode);
    this.pannerNode.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(this.ctx.destination);

    this.freqData = new Uint8Array(this.analyser.frequencyBinCount);
    this.timeData = new Uint8Array(this.analyser.fftSize);

    // Prebuild white noise buffer for snare/hi-hats
    const bufferSize = this.ctx.sampleRate * 0.5;
    this.noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    return this.ctx;
  }

  private ensureAudioElement(): HTMLAudioElement {
    if (this.audioEl) return this.audioEl;
    const ctx = this.ensureContext();
    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.preload = 'auto';
    audio.addEventListener('ended', () => {
      this.isPlaying = false;
      this.onEndedCallback?.();
    });
    this.audioEl = audio;
    this.mediaElSource = ctx.createMediaElementSource(audio);
    this.mediaElSource.connect(this.preampNode!);
    return audio;
  }

  public setCallbacks(opts: { onEnded?: () => void; onLiveCaptureEnded?: () => void }): void {
    this.onEndedCallback = opts.onEnded ?? null;
    this.onLiveCaptureEnded = opts.onLiveCaptureEnded ?? null;
  }

  public isContextSuspended(): boolean {
    return Boolean(this.ctx && this.ctx.state !== 'running');
  }

  public async unlockAudio(): Promise<boolean> {
    const ctx = this.ensureContext();
    if (ctx.state !== 'running') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }
    return ctx.state === 'running';
  }

  public setVolume(value: number): void {
    this.volume = Math.max(0, Math.min(1, value));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  public setBalance(value: number): void {
    this.balance = Math.max(-1, Math.min(1, value));
    if (this.pannerNode && this.ctx) {
      this.pannerNode.pan.setTargetAtTime(this.balance, this.ctx.currentTime, 0.015);
    }
  }

  public setPreamp(db: number): void {
    this.preampDb = Math.max(-12, Math.min(12, db));
    if (this.preampNode && this.ctx) {
      this.preampNode.gain.setTargetAtTime(Math.pow(10, this.preampDb / 20), this.ctx.currentTime, 0.02);
    }
  }

  public setEqBand(index: number, db: number): void {
    const clamped = Math.max(-12, Math.min(12, db));
    this.eqGains[index] = clamped;
    const node = this.eqNodes[index];
    if (node && this.ctx) {
      node.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.02);
    }
  }

  public applyEqPreset(preamp: number, bands: number[]): void {
    this.setPreamp(preamp);
    bands.forEach((db, idx) => this.setEqBand(idx, db));
  }

  public stopLiveCapture(): void {
    if (this.liveSource) {
      try {
        this.liveSource.disconnect();
      } catch {
        // Ignore
      }
      this.liveSource = null;
    }
    if (this.liveStream) {
      for (const track of this.liveStream.getTracks()) {
        track.stop();
      }
      this.liveStream = null;
    }
    if (this.inputKind === 'tab-capture' || this.inputKind === 'mic-capture') {
      this.isPlaying = false;
    }
  }

  public async startTabAudioCapture(): Promise<{ ok: boolean; label?: string; error?: string }> {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      return {
        ok: false,
        error: 'Tab audio capture is not supported in this browser. Try Microphone Line-In or Local Files.',
      };
    }

    try {
      this.stopAllPlayback();
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        } as MediaTrackConstraints,
      });

      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length === 0) {
        stream.getTracks().forEach((t) => t.stop());
        return {
          ok: false,
          error: 'No audio track shared. Select a browser tab playing music and enable "Share tab audio".',
        };
      }

      // Stop video track immediately once we have the audio track so we do not waste resources
      stream.getVideoTracks().forEach((vt) => vt.stop());

      const ctx = this.ensureContext();
      this.liveStream = stream;
      this.liveSource = ctx.createMediaStreamSource(stream);
      // Connect ONLY to analyser (NOT destination) to prevent echo feedback!
      this.liveSource.connect(this.analyser!);

      audioTracks[0].addEventListener('ended', () => {
        this.stopLiveCapture();
        this.onLiveCaptureEnded?.();
      });

      this.inputKind = 'tab-capture';
      this.isPlaying = true;
      return { ok: true, label: audioTracks[0].label || 'Live Browser Tab Audio' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Capture cancelled.';
      return { ok: false, error: msg.includes('Permission') ? 'Screen/tab capture permission was dismissed.' : msg };
    }
  }

  public async startMicCapture(): Promise<{ ok: boolean; label?: string; error?: string }> {
    if (!navigator.mediaDevices?.getUserMedia) {
      return { ok: false, error: 'Microphone input is unavailable in this browser.' };
    }

    try {
      this.stopAllPlayback();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });

      const ctx = this.ensureContext();
      this.liveStream = stream;
      this.liveSource = ctx.createMediaStreamSource(stream);
      this.liveSource.connect(this.analyser!);

      const track = stream.getAudioTracks()[0];
      track?.addEventListener('ended', () => {
        this.stopLiveCapture();
        this.onLiveCaptureEnded?.();
      });

      this.inputKind = 'mic-capture';
      this.isPlaying = true;
      return { ok: true, label: track?.label || 'Live Microphone / Line-In' };
    } catch {
      return { ok: false, error: 'Microphone permission denied or no input device detected.' };
    }
  }

  public async playAudioUrl(url: string): Promise<void> {
    this.stopSynth();
    this.stopLiveCapture();
    this.spotifySyncParams.active = false;
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Proceed to audio.play() which may still succeed on user gesture
      }
    }
    const audio = this.ensureAudioElement();
    audio.pause();
    audio.src = url;
    audio.currentTime = 0;
    audio.load();
    this.inputKind = 'file-or-stream';
    await audio.play();
    this.isPlaying = true;
  }

  public playSynth(preset: SynthPresetId, durationSec = 240): void {
    this.stopLiveCapture();
    if (this.audioEl) {
      this.audioEl.pause();
    }
    this.spotifySyncParams.active = false;
    this.ensureContext();
    this.synthPreset = preset;
    this.synthDurationSec = durationSec;
    this.synthElapsedSec = 0;
    this.synthStep = 0;
    this.inputKind = 'synth';
    this.isPlaying = true;
    this.startSynthLoop();
  }

  public setSpotifySyncPulse(active: boolean, bpm = 120, energy = 0.72, danceability = 0.68): void {
    if (active && this.inputKind !== 'tab-capture' && this.inputKind !== 'mic-capture') {
      this.stopSynth();
      if (this.audioEl) this.audioEl.pause();
      this.inputKind = 'spotify-sync';
      this.spotifySyncParams = { active: true, bpm, energy, danceability };
      this.isPlaying = true;
    } else {
      this.spotifySyncParams.active = false;
    }
  }

  public async togglePlayPause(): Promise<boolean> {
    if (this.inputKind === 'tab-capture' || this.inputKind === 'mic-capture') {
      return this.isPlaying;
    }
    if (this.inputKind === 'file-or-stream' && this.audioEl) {
      this.ensureContext();
      if (this.audioEl.paused) {
        await this.audioEl.play();
        this.isPlaying = true;
      } else {
        this.audioEl.pause();
        this.isPlaying = false;
      }
      return this.isPlaying;
    }
    if (this.inputKind === 'synth') {
      this.ensureContext();
      if (this.isPlaying) {
        this.stopSynth();
        this.isPlaying = false;
      } else {
        this.isPlaying = true;
        this.startSynthLoop();
      }
      return this.isPlaying;
    }
    return this.isPlaying;
  }

  public stopAllPlayback(): void {
    this.stopSynth();
    this.stopLiveCapture();
    this.spotifySyncParams.active = false;
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
    }
    this.synthElapsedSec = 0;
    this.isPlaying = false;
  }

  public seek(seconds: number): void {
    if (this.inputKind === 'file-or-stream' && this.audioEl && Number.isFinite(this.audioEl.duration)) {
      this.audioEl.currentTime = Math.max(0, Math.min(this.audioEl.duration, seconds));
    } else if (this.inputKind === 'synth') {
      this.synthElapsedSec = Math.max(0, Math.min(this.synthDurationSec, seconds));
    }
  }

  public getTiming(): { currentSec: number; durationSec: number } {
    if (this.inputKind === 'file-or-stream' && this.audioEl) {
      return {
        currentSec: this.audioEl.currentTime || 0,
        durationSec: Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : 30,
      };
    }
    if (this.inputKind === 'synth') {
      return {
        currentSec: this.synthElapsedSec,
        durationSec: this.synthDurationSec,
      };
    }
    return { currentSec: 0, durationSec: 0 };
  }

  public getInputKind(): AudioInputKind {
    return this.inputKind;
  }

  private stopSynth(): void {
    if (this.synthTimer !== null) {
      window.clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
  }

  private startSynthLoop(): void {
    this.stopSynth();
    const cfg = SYNTH_CONFIGS[this.synthPreset];
    const stepMs = (60 / cfg.bpm / 4) * 1000;

    const tick = () => {
      if (!this.isPlaying || this.inputKind !== 'synth' || !this.ctx || !this.preampNode) return;
      const now = this.ctx.currentTime;
      const step = this.synthStep % 16;
      const bar = Math.floor(this.synthStep / 16);

      // Kick drum
      if (cfg.kickSteps.includes(step)) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(145, now);
        osc.frequency.exponentialRampToValueAtTime(38, now + 0.14);
        gain.gain.setValueAtTime(0.75, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.connect(gain);
        gain.connect(this.preampNode);
        osc.start(now);
        osc.stop(now + 0.25);
      }

      // Snare / Clap
      if (cfg.snareSteps.includes(step) && this.noiseBuffer) {
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1800;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.32, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        noise.connect(filter);
        filter.connect(gain);
        gain.connect(this.preampNode);
        noise.start(now);
        noise.stop(now + 0.17);
      }

      // Crisp Hi-Hat
      if (cfg.hatSteps.includes(step) && this.noiseBuffer) {
        const noise = this.ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const hp = this.ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 7500;
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(step % 2 === 0 ? 0.12 : 0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
        noise.connect(hp);
        hp.connect(gain);
        gain.connect(this.preampNode);
        noise.start(now);
        noise.stop(now + 0.06);
      }

      // Bassline
      const bassFreq = cfg.bassNotes[step];
      if (bassFreq > 0) {
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();
        osc.type = cfg.bassWave;
        osc.frequency.setValueAtTime(bassFreq, now);
        filter.type = 'lowpass';
        const sweep = cfg.cutoffBase + Math.sin(this.synthStep * 0.25) * 450;
        filter.frequency.setValueAtTime(Math.max(220, sweep), now);
        filter.frequency.exponentialRampToValueAtTime(180, now + 0.18);
        filter.Q.value = this.synthPreset === 'acid-303' ? 11 : 4.5;
        gain.gain.setValueAtTime(0.36, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.preampNode);
        osc.start(now);
        osc.stop(now + 0.22);
      }

      // Lead / Arp
      const leadFreq = cfg.leadNotes[step];
      if (leadFreq > 0) {
        const detuneMult = bar % 4 === 3 ? 1.12246 : 1; // subtle musical chord lift every 4th bar
        const osc = this.ctx.createOscillator();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();
        osc.type = cfg.leadWave;
        osc.frequency.setValueAtTime(leadFreq * detuneMult, now);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(cfg.cutoffBase * 2.2, now);
        filter.Q.value = 3;
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.preampNode);
        osc.start(now);
        osc.stop(now + 0.24);
      }

      this.synthStep += 1;
      this.synthElapsedSec += stepMs / 1000;
      if (this.synthElapsedSec >= this.synthDurationSec) {
        this.synthElapsedSec = 0;
        this.onEndedCallback?.();
      }
    };

    tick();
    this.synthTimer = window.setInterval(tick, stepMs);
  }

  private synthesizeMusicalFrame(
    bpm: number,
    energyBase: number,
    danceBase: number,
    sampleRate: number,
  ): AudioFrame {
    const nowSec = performance.now() / 1000;
    const beatPos = nowSec * (bpm / 60);
    const beatInBar = beatPos % 4;
    const barIndex = Math.floor(beatPos / 4);
    const phrasePhase = (beatPos / 16) % 1; // 4-bar musical phrase
    const sectionCycle = Math.floor(barIndex / 8) % 4; // 0: groove, 1: build, 2: drop, 3: atmospheric bridge

    // Section energy envelope (creates genuine verse -> build -> drop -> breakdown contrast)
    const sectionMult =
      sectionCycle === 2
        ? 1.18
        : sectionCycle === 1
          ? 0.85 + phrasePhase * 0.35
          : sectionCycle === 3
            ? 0.62 + Math.sin(phrasePhase * Math.PI) * 0.25
            : 0.94;

    const kickPhase = beatPos % 1;
    const kick = Math.pow(1 - kickPhase, 3.6) * (sectionCycle === 3 && Math.floor(beatInBar) % 2 === 1 ? 0.35 : 1);

    // Snare / clap on beats 2 and 4 (+ double snare roll at end of build bar)
    const snareDist = Math.min(Math.abs(beatInBar - 1), Math.abs(beatInBar - 3));
    const buildRoll = sectionCycle === 1 && phrasePhase > 0.78 ? Math.pow(1 - ((beatPos * 4) % 1), 2.5) * 0.75 : 0;
    const snare = (snareDist < 0.38 ? Math.pow(1 - snareDist / 0.38, 3.0) : 0) * 0.9 + buildRoll;

    // Syncopated 16th-note hi-hats + sparkling melody harmonics
    const hatPhase = (beatPos * 4) % 1;
    const hatAccent = Math.floor(beatPos * 4) % 4 === 2 ? 1.0 : 0.45;
    const hat = Math.pow(1 - hatPhase, 4.0) * hatAccent * danceBase;

    const melodyFreqCenter = 0.14 + 0.12 * (0.5 + 0.5 * Math.sin(nowSec * 0.7 + Math.floor(beatPos * 0.5) * 0.9));
    const energy = Math.min(1.25, energyBase * sectionMult);
    const pulse = Math.min(1, kick * energy * 0.92 + snare * 0.38);

    for (let i = 0; i < this.freqData.length; i++) {
      const norm = i / this.freqData.length;
      const subBass = Math.exp(-norm * 14) * (92 + kick * 165 * sectionMult);
      const midBody =
        Math.exp(-Math.pow((norm - melodyFreqCenter) * 9, 2)) *
        (65 + snare * 125 + Math.sin(nowSec * 6.5 + i * 0.19) * 44) *
        energy;
      const airSparkle =
        Math.exp(-Math.pow((norm - 0.42) * 5.2, 2)) *
        (36 + hat * 125 + Math.cos(nowSec * 11.5 + i * 0.27) * 34);
      this.freqData[i] = Math.max(0, Math.min(255, Math.round(subBass + midBody + airSparkle)));
    }

    const harmonicShift = 4 + (barIndex % 4) * 2;
    const waveMod = 10 + (sectionCycle === 2 ? 6 : 2);
    for (let i = 0; i < this.timeData.length; i++) {
      const t = i / this.timeData.length;
      const wave =
        Math.sin(t * Math.PI * harmonicShift + nowSec * waveMod) * (32 + kick * 68) * sectionMult +
        Math.sin(t * Math.PI * (harmonicShift * 2.5 + 3) - nowSec * 13.5) * (16 + snare * 44) +
        Math.cos(t * Math.PI * 29 + nowSec * 19) * (6 + hat * 24);
      this.timeData[i] = Math.max(0, Math.min(255, Math.round(128 + wave)));
    }

    return {
      freqData: this.freqData,
      timeData: this.timeData,
      bass: Math.min(1, 0.22 * sectionMult + kick * 0.78 * sectionMult),
      mid: Math.min(1, 0.24 * sectionMult + snare * 0.58 + Math.abs(Math.sin(nowSec * 2.4)) * 0.22),
      treble: Math.min(1, 0.16 + hat * 0.68 + Math.abs(Math.cos(nowSec * 4.7)) * 0.16),
      rms: Math.min(1, 0.25 * sectionMult + pulse * 0.58),
      beat: Math.min(1, pulse),
      sampleRate,
      isSignalActive: true,
    };
  }

  public readFrame(): AudioFrame {
    const sampleRate = this.ctx?.sampleRate ?? 44100;

    // Spotify beat-synced visualization envelope when synced to remote Spotify player
    if (this.inputKind === 'spotify-sync' && this.spotifySyncParams.active && this.isPlaying) {
      return this.synthesizeMusicalFrame(
        this.spotifySyncParams.bpm,
        this.spotifySyncParams.energy,
        this.spotifySyncParams.danceability,
        sampleRate,
      );
    }

    if (this.analyser && this.isPlaying) {
      // If browser/Discord iframe autoplay policy holds AudioContext suspended until first click,
      // emit a dynamic multi-bar BPM-synced frame so the visualizer stays immediately vivid.
      if (this.ctx && this.ctx.state !== 'running') {
        const cfg = SYNTH_CONFIGS[this.synthPreset] ?? SYNTH_CONFIGS['y2k-trance'];
        return this.synthesizeMusicalFrame(cfg.bpm, 0.86, 0.76, sampleRate);
      }

      this.analyser.getByteFrequencyData(this.freqData);
      this.analyser.getByteTimeDomainData(this.timeData);

      let bassSum = 0;
      const bassCount = 14; // ~20Hz - 300Hz
      for (let i = 1; i <= bassCount; i++) bassSum += this.freqData[i];
      const bass = bassSum / (bassCount * 255);

      let midSum = 0;
      for (let i = 15; i < 95; i++) midSum += this.freqData[i];
      const mid = midSum / (80 * 255);

      let trebleSum = 0;
      for (let i = 95; i < 320; i++) trebleSum += this.freqData[i];
      const treble = trebleSum / (225 * 255);

      let sqSum = 0;
      for (let i = 0; i < this.timeData.length; i += 4) {
        const centered = (this.timeData[i] - 128) / 128;
        sqSum += centered * centered;
      }
      const rms = Math.min(1, Math.sqrt(sqSum / (this.timeData.length / 4)) * 2.1);

      // Adaptive beat + snare onset detector (catches kicks & snares cleanly across all genres & volumes)
      const bassDelta = bass - this.prevBass;
      const midDelta = mid - this.prevMid;
      this.prevBass = bass * 0.55 + this.prevBass * 0.45;
      this.prevMid = mid * 0.55 + this.prevMid * 0.45;
      this.avgBass = this.avgBass * 0.97 + bass * 0.03;

      const kickRatio = bass / Math.max(0.08, this.avgBass);
      const isKick = (bassDelta > 0.045 && bass > 0.16) || (kickRatio > 1.28 && bassDelta > 0.02);
      const isSnare = midDelta > 0.055 && mid > 0.14;

      if (isKick) {
        this.beatDecay = Math.min(1, Math.max(this.beatDecay, 0.55 + bassDelta * 3.8));
      } else if (isSnare) {
        this.beatDecay = Math.min(1, Math.max(this.beatDecay, 0.38 + midDelta * 2.6));
      } else {
        this.beatDecay *= 0.85;
      }

      return {
        freqData: this.freqData,
        timeData: this.timeData,
        bass,
        mid,
        treble,
        rms,
        beat: this.beatDecay,
        sampleRate,
        isSignalActive: rms > 0.008 || bass > 0.02,
      };
    }

    // Gentle idle floor so CRT/oscilloscope stays visibly alive when paused
    const t = performance.now() / 1000;
    for (let i = 0; i < this.freqData.length; i++) {
      this.freqData[i] = Math.max(0, Math.round(this.freqData[i] * 0.85));
    }
    for (let i = 0; i < this.timeData.length; i++) {
      const p = i / this.timeData.length;
      this.timeData[i] = Math.round(128 + Math.sin(p * Math.PI * 4 + t * 2.2) * 3.5);
    }

    return {
      freqData: this.freqData,
      timeData: this.timeData,
      bass: 0,
      mid: 0,
      treble: 0,
      rms: 0,
      beat: 0,
      sampleRate,
      isSignalActive: false,
    };
  }
}

export const audioEngine = new PulseAudioEngine();
