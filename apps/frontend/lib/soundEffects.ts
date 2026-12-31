// Procedural Web Audio API applause & crowd cheer synthesizer.
// Zero external audio assets required — instant playback with organic variation on every song end.

type AudioContextCtor = typeof AudioContext;

let sharedCtx: AudioContext | null = null;
let cachedWhiteBuffer: AudioBuffer | null = null;
let cachedPinkBuffer: AudioBuffer | null = null;
let activeStop: (() => void) | null = null;
let unlockListenersAttached = false;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext || w.webkitAudioContext || null;
}

function getOrCreateContext(): AudioContext | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  if (!sharedCtx || sharedCtx.state === 'closed') {
    try {
      sharedCtx = new Ctor();
      cachedWhiteBuffer = null;
      cachedPinkBuffer = null;
    } catch {
      return null;
    }
  }
  return sharedCtx;
}

function getWhiteNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedWhiteBuffer && cachedWhiteBuffer.sampleRate === ctx.sampleRate) {
    return cachedWhiteBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 1.5);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  cachedWhiteBuffer = buffer;
  return buffer;
}

function getPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedPinkBuffer && cachedPinkBuffer.sampleRate === ctx.sampleRate) {
    return cachedPinkBuffer;
  }
  const length = Math.floor(ctx.sampleRate * 2.0);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Paul Kellet's pink noise filter for warm crowd/vocal timbre.
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
  }
  cachedPinkBuffer = buffer;
  return buffer;
}

function connectWithPan(ctx: AudioContext, source: AudioNode, destination: AudioNode, pan: number) {
  if (typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, pan));
    source.connect(panner);
    panner.connect(destination);
    return;
  }
  source.connect(destination);
}

/**
 * Unlock/resume the shared Web Audio context on user gestures so end-of-song
 * applause plays reliably even minutes later.
 */
export function unlockAudio(): void {
  const ctx = getOrCreateContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function attachAudioUnlockListeners(): () => void {
  if (typeof window === 'undefined' || unlockListenersAttached) return () => {};
  unlockListenersAttached = true;
  const onGesture = () => {
    unlockAudio();
    if (sharedCtx?.state === 'running') {
      cleanup();
    }
  };
  const cleanup = () => {
    unlockListenersAttached = false;
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
    window.removeEventListener('touchstart', onGesture, true);
  };
  window.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', onGesture, { capture: true, passive: true });
  return cleanup;
}

export function stopEndApplause(): void {
  if (activeStop) {
    activeStop();
    activeStop = null;
  }
}

function scheduleApplauseAndCheer(ctx: AudioContext): void {
  stopEndApplause();

  const now = ctx.currentTime + 0.02;
  const totalDuration = 3.4;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-16, now);
  compressor.knee.setValueAtTime(18, now);
  compressor.ratio.setValueAtTime(4, now);
  compressor.attack.setValueAtTime(0.005, now);
  compressor.release.setValueAtTime(0.18, now);

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(0.62, now + 0.14);
  master.gain.setValueAtTime(0.62, now + 2.15);
  master.gain.exponentialRampToValueAtTime(0.0001, now + totalDuration);

  compressor.connect(master);
  master.connect(ctx.destination);

  const stop = () => {
    try {
      const t = ctx.currentTime;
      master.gain.cancelScheduledValues(t);
      master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), t);
      master.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    } catch {
      // Ignore cleanup errors if context closed.
    }
  };
  activeStop = stop;

  const whiteBuffer = getWhiteNoiseBuffer(ctx);
  const pinkBuffer = getPinkNoiseBuffer(ctx);

  // Layer 1: Individual overlapping hand claps across the stereo field.
  const scheduleClap = (offsetSec: number, intensity: number) => {
    const start = now + offsetSec;
    const clapDuration = 0.028 + Math.random() * 0.022;

    const src = ctx.createBufferSource();
    src.buffer = whiteBuffer;
    const bufferOffset = Math.random() * Math.max(0.1, whiteBuffer.duration - clapDuration - 0.05);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(850 + Math.random() * 1750, start);
    filter.Q.setValueAtTime(1.1 + Math.random() * 1.6, start);

    const env = ctx.createGain();
    const peak = (0.14 + Math.random() * 0.18) * intensity;
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(peak, start + 0.0025);
    env.gain.exponentialRampToValueAtTime(0.0001, start + clapDuration);

    src.connect(filter);
    filter.connect(env);
    connectWithPan(ctx, env, compressor, Math.random() * 1.7 - 0.85);

    src.start(start, bufferOffset, clapDuration + 0.01);
  };

  // Ramp-in claps (0.0s - 0.4s)
  for (let i = 0; i < 20; i++) {
    const t = Math.pow(Math.random(), 0.75) * 0.4;
    scheduleClap(t, 0.55 + (t / 0.4) * 0.45);
  }
  // Full crowd clapping peak (0.35s - 2.0s)
  for (let i = 0; i < 76; i++) {
    const t = 0.35 + Math.random() * 1.65;
    scheduleClap(t, 0.75 + Math.random() * 0.35);
  }
  // Natural tapering tail (1.95s - 3.15s)
  for (let i = 0; i < 24; i++) {
    const progress = Math.random();
    const t = 1.95 + Math.pow(progress, 0.85) * 1.2;
    scheduleClap(t, Math.max(0.18, (1 - progress) * 0.85));
  }

  // Layer 2: Soft stereo applause bed so the room sounds full and warm.
  const bedConfigs = [
    { freq: 1050, pan: -0.45, offset: 0.0 },
    { freq: 1420, pan: 0.45, offset: 0.25 },
  ];
  for (const cfg of bedConfigs) {
    const bedSrc = ctx.createBufferSource();
    bedSrc.buffer = whiteBuffer;
    bedSrc.loop = true;

    const bedFilter = ctx.createBiquadFilter();
    bedFilter.type = 'bandpass';
    bedFilter.frequency.setValueAtTime(cfg.freq, now);
    bedFilter.Q.setValueAtTime(0.75, now);

    const bedGain = ctx.createGain();
    bedGain.gain.setValueAtTime(0.0001, now);
    bedGain.gain.linearRampToValueAtTime(0.12, now + 0.45);
    bedGain.gain.setValueAtTime(0.11, now + 1.85);
    bedGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.25);

    bedSrc.connect(bedFilter);
    bedFilter.connect(bedGain);
    connectWithPan(ctx, bedGain, compressor, cfg.pan);

    bedSrc.start(now, cfg.offset, totalDuration);
  }

  // Layer 3: Crowd cheering roar (dual vocal formants on pink noise).
  const cheerRoar = ctx.createBufferSource();
  cheerRoar.buffer = pinkBuffer;
  cheerRoar.loop = true;

  const formant1 = ctx.createBiquadFilter();
  formant1.type = 'bandpass';
  formant1.Q.setValueAtTime(3.2, now);
  formant1.frequency.setValueAtTime(480, now + 0.1);
  formant1.frequency.exponentialRampToValueAtTime(680, now + 0.7);
  formant1.frequency.exponentialRampToValueAtTime(510, now + 2.4);

  const formant2 = ctx.createBiquadFilter();
  formant2.type = 'bandpass';
  formant2.Q.setValueAtTime(4.0, now);
  formant2.frequency.setValueAtTime(1150, now + 0.1);
  formant2.frequency.exponentialRampToValueAtTime(1600, now + 0.75);
  formant2.frequency.exponentialRampToValueAtTime(1180, now + 2.4);

  const roarGain = ctx.createGain();
  roarGain.gain.setValueAtTime(0.0001, now + 0.08);
  roarGain.gain.linearRampToValueAtTime(0.42, now + 0.48);
  roarGain.gain.setValueAtTime(0.36, now + 1.45);
  roarGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.75);

  cheerRoar.connect(formant1);
  cheerRoar.connect(formant2);
  formant1.connect(roarGain);
  formant2.connect(roarGain);
  roarGain.connect(compressor);
  cheerRoar.start(now, 0, 2.85);

  // Layer 4: 3 celebratory "Woo! / Yeah!" crowd voice swells.
  const cheerVoices = [
    { delay: 0.16, dur: 0.95, fStart: 340, fPeak: 540, fEnd: 430, formant: 1050, pan: -0.5, gain: 0.05 },
    { delay: 0.48, dur: 1.05, fStart: 450, fPeak: 710, fEnd: 560, formant: 1380, pan: 0.45, gain: 0.048 },
    { delay: 0.86, dur: 0.85, fStart: 390, fPeak: 610, fEnd: 480, formant: 1200, pan: -0.15, gain: 0.042 },
  ];

  for (const voice of cheerVoices) {
    const jitter = (Math.random() - 0.5) * 0.08;
    const start = now + Math.max(0.05, voice.delay + jitter);
    const end = start + voice.dur;
    const pitchScale = 0.94 + Math.random() * 0.12;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(voice.fStart * pitchScale, start);
    osc.frequency.exponentialRampToValueAtTime(voice.fPeak * pitchScale, start + voice.dur * 0.42);
    osc.frequency.exponentialRampToValueAtTime(voice.fEnd * pitchScale, end);

    // Subtle vocal vibrato
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.setValueAtTime(5.5 + Math.random() * 1.5, start);
    lfoGain.gain.setValueAtTime(8, start);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const vocalFilter = ctx.createBiquadFilter();
    vocalFilter.type = 'bandpass';
    vocalFilter.frequency.setValueAtTime(voice.formant * 0.85, start);
    vocalFilter.frequency.exponentialRampToValueAtTime(voice.formant * 1.15, start + voice.dur * 0.45);
    vocalFilter.frequency.exponentialRampToValueAtTime(voice.formant * 0.9, end);
    vocalFilter.Q.setValueAtTime(4.8, start);

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(0.0001, start);
    voiceGain.gain.linearRampToValueAtTime(voice.gain, start + 0.14);
    voiceGain.gain.setValueAtTime(voice.gain * 0.85, start + voice.dur * 0.6);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, end);

    osc.connect(vocalFilter);
    vocalFilter.connect(voiceGain);
    connectWithPan(ctx, voiceGain, compressor, voice.pan);

    osc.start(start);
    lfo.start(start);
    osc.stop(end + 0.02);
    lfo.stop(end + 0.02);
  }

  window.setTimeout(() => {
    if (activeStop === stop) activeStop = null;
  }, Math.ceil(totalDuration * 1000) + 150);
}

/**
 * Play a warm ~3.2-second applause and cheering crowd sound effect.
 */
export function playEndApplause(): void {
  const ctx = getOrCreateContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === 'running') {
          scheduleApplauseAndCheer(ctx);
        }
      })
      .catch(() => {
        // Autoplay policy blocked audio before user gesture.
      });
    return;
  }

  scheduleApplauseAndCheer(ctx);
}
