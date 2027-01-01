// Scope: Debounce raw microphone RMS energy into a flicker-free speaking boolean with a minimum hold window.
// Excludes: Capturing microphone audio streams and rendering tile icons belong to studio/rtc-mesh and studio/presence-strip.

export interface SpeechDebouncer {
  sample: (rms: number, nowMs: number) => boolean;
  reset: () => boolean;
  isSpeaking: () => boolean;
}

export interface SpeechDebounceOptions {
  threshold?: number;
  holdMs?: number;
}

export function createSpeechDebouncer(
  options: SpeechDebounceOptions = {},
): SpeechDebouncer {
  const threshold = options.threshold ?? 0.045;
  const holdMs = options.holdMs ?? 750;
  let speaking = false;
  let holdUntil = 0;

  return {
    sample(rms: number, nowMs: number): boolean {
      if (rms >= threshold) {
        holdUntil = nowMs + holdMs;
        speaking = true;
      } else if (speaking && nowMs >= holdUntil) {
        speaking = false;
      }
      return speaking;
    },
    reset(): boolean {
      speaking = false;
      holdUntil = 0;
      return false;
    },
    isSpeaking: () => speaking,
  };
}
