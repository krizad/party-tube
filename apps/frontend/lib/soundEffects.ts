// End-of-song applause & cheering sound playback.
// Primary: preloaded HTMLAudioElement (/sounds/applause.wav) so it plays reliably on
// iOS Safari (even with silent switch on), Android TV WebView, and desktop browsers.
// Fallback: normalized Web Audio API applause synth if HTMLAudio playback fails.

const APPLAUSE_SRC = '/sounds/applause.wav';

type AudioContextCtor = typeof AudioContext;

let sharedAudio: HTMLAudioElement | null = null;
let audioUnlocked = false;
let playGeneration = 0;
let unlockListenersAttached = false;

let sharedCtx: AudioContext | null = null;
let cachedWhiteBuffer: AudioBuffer | null = null;
let activeFallbackStop: (() => void) | null = null;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext || w.webkitAudioContext || null;
}

function getOrCreateAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAudio) {
    const audio = new Audio(APPLAUSE_SRC);
    audio.preload = 'auto';
    audio.volume = 1;
    (audio as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
    try {
      audio.load();
    } catch {
      // Ignore preload errors on restricted WebViews.
    }
    sharedAudio = audio;
  }
  return sharedAudio;
}

function getOrCreateContext(): AudioContext | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  if (!sharedCtx || sharedCtx.state === 'closed') {
    try {
      sharedCtx = new Ctor();
      cachedWhiteBuffer = null;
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

function playWebAudioFallback(): boolean {
  const ctx = getOrCreateContext();
  if (!ctx) return false;

  const startSynth = () => {
    if (activeFallbackStop) {
      activeFallbackStop();
      activeFallbackStop = null;
    }

    const now = ctx.currentTime + 0.01;
    const totalDuration = 3.2;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-12, now);
    compressor.ratio.setValueAtTime(6, now);

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(1.0, now + 0.12);
    master.gain.setValueAtTime(1.0, now + 2.0);
    master.gain.exponentialRampToValueAtTime(0.0001, now + totalDuration);

    compressor.connect(master);
    master.connect(ctx.destination);

    const stop = () => {
      try {
        const t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), t);
        master.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
      } catch {
        // Ignore cleanup errors.
      }
    };
    activeFallbackStop = stop;

    const whiteBuffer = getWhiteNoiseBuffer(ctx);

    // Punchy crowd applause bed
    const bed = ctx.createBufferSource();
    bed.buffer = whiteBuffer;
    bed.loop = true;
    const bedFilter = ctx.createBiquadFilter();
    bedFilter.type = 'bandpass';
    bedFilter.frequency.setValueAtTime(1250, now);
    bedFilter.Q.setValueAtTime(0.65, now);
    const bedGain = ctx.createGain();
    bedGain.gain.setValueAtTime(0.0001, now);
    bedGain.gain.linearRampToValueAtTime(0.85, now + 0.35);
    bedGain.gain.setValueAtTime(0.8, now + 1.9);
    bedGain.gain.exponentialRampToValueAtTime(0.0001, now + 3.1);
    bed.connect(bedFilter);
    bedFilter.connect(bedGain);
    bedGain.connect(compressor);
    bed.start(now, 0, totalDuration);

    // Overlapping crisp hand claps
    for (let i = 0; i < 90; i++) {
      const offset = Math.random() * 2.75;
      const start = now + offset;
      const clapDur = 0.032 + Math.random() * 0.022;
      const src = ctx.createBufferSource();
      src.buffer = whiteBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(950 + Math.random() * 1650, start);
      filter.Q.setValueAtTime(1.1 + Math.random() * 1.2, start);
      const env = ctx.createGain();
      const peak = 0.95 + Math.random() * 0.65;
      env.gain.setValueAtTime(0.0001, start);
      env.gain.linearRampToValueAtTime(peak, start + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0001, start + clapDur);
      src.connect(filter);
      filter.connect(env);
      env.connect(compressor);
      src.start(start, Math.random() * 1.2, clapDur + 0.01);
    }

    // Celebratory crowd cheer formant voices
    for (const [delay, fStart, fPeak, formant] of [
      [0.15, 360, 580, 1150],
      [0.45, 470, 740, 1450],
      [0.82, 390, 620, 1250],
    ]) {
      const start = now + delay;
      const dur = 0.9;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(fStart, start);
      osc.frequency.exponentialRampToValueAtTime(fPeak, start + 0.38);
      osc.frequency.exponentialRampToValueAtTime(fStart * 1.15, start + dur);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(formant, start);
      filter.Q.setValueAtTime(3.2, start);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.45, start + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(compressor);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    }

    window.setTimeout(() => {
      if (activeFallbackStop === stop) activeFallbackStop = null;
    }, Math.ceil(totalDuration * 1000) + 150);
  };

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  // Schedule synchronously so iOS Safari accepts node.start() inside a user gesture.
  startSynth();
  return ctx.state !== 'closed';
}

/**
 * Unlock/prime both HTMLAudioElement and fallback AudioContext on user gestures
 * so end-of-song applause plays reliably even minutes later.
 */
export function unlockAudio(): void {
  const audio = getOrCreateAudio();
  if (audio && !audioUnlocked && audio.paused) {
    const gen = playGeneration;
    audio.muted = true;
    audio.volume = 0;
    const promise = audio.play();
    if (promise && typeof promise.then === 'function') {
      promise
        .then(() => {
          audioUnlocked = true;
          if (gen !== playGeneration) return;
          audio.pause();
          audio.currentTime = 0;
          audio.muted = false;
          audio.volume = 1;
        })
        .catch(() => {
          if (gen === playGeneration) {
            audio.muted = false;
            audio.volume = 1;
          }
        });
    } else {
      audio.muted = false;
      audio.volume = 1;
    }
  }

  const ctx = getOrCreateContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
}

export function attachAudioUnlockListeners(): () => void {
  if (typeof window === 'undefined' || unlockListenersAttached) return () => {};
  unlockListenersAttached = true;
  // Preload the audio asset right away when HostPlayer mounts.
  getOrCreateAudio();

  const onGesture = () => {
    unlockAudio();
    if (audioUnlocked) {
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
  playGeneration += 1;
  if (sharedAudio) {
    try {
      sharedAudio.pause();
      sharedAudio.currentTime = 0;
    } catch {
      // Ignore pause errors.
    }
  }
  if (activeFallbackStop) {
    activeFallbackStop();
    activeFallbackStop = null;
  }
}

/**
 * Play the normalized applause & cheering sound effect (~3.4s).
 * Calls audio.play() synchronously so browser user-gesture checks succeed on first tap.
 */
export function playEndApplause(): void {
  playGeneration += 1;

  if (activeFallbackStop) {
    activeFallbackStop();
    activeFallbackStop = null;
  }

  const audio = getOrCreateAudio();
  if (!audio) {
    playWebAudioFallback();
    return;
  }

  try {
    audio.muted = false;
    audio.volume = 1;
    audio.currentTime = 0;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          audioUnlocked = true;
        })
        .catch(() => {
          playWebAudioFallback();
        });
    } else {
      audioUnlocked = true;
    }
  } catch {
    playWebAudioFallback();
  }
}
