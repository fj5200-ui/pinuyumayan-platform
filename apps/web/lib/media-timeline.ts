export type AudioTimeline = {
 elapsed: number;
 duration: number;
 buffered: ReadonlyArray<readonly [number, number]>;
};

type AudioTiming = Pick<HTMLMediaElement, "currentTime" | "duration" | "buffered">;

export function readAudioTimeline(audio: AudioTiming): AudioTimeline | null {
 const { currentTime, duration, buffered } = audio;
 if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) return null;

 const ranges: [number, number][] = [];
 for (let index = 0; index < buffered.length; index++) {
  const start = Math.max(0, buffered.start(index));
  const end = Math.min(duration, buffered.end(index));
  if (Number.isFinite(start) && Number.isFinite(end) && start < end) ranges.push([start, end]);
 }
 return { elapsed: Math.max(0, Math.min(currentTime, duration)), duration, buffered: ranges };
}

export function waveformBarClass(index: number, count: number, timeline: AudioTimeline | null): string | undefined {
 if (!timeline) return undefined;
 const position = (index + 0.5) / count * timeline.duration;
 if (position < timeline.elapsed) return "played";
 if (timeline.buffered.some(([start, end]) => position >= start && position < end)) return "buffered";
 return undefined;
}

export function mediaRetryOffset(elapsed: number, duration: number): number | null {
 return Number.isFinite(elapsed) && Number.isFinite(duration) && elapsed > 0 && elapsed < duration ? elapsed : null;
}

type AudioBufferState = Pick<HTMLMediaElement,
 "paused" | "ended" | "error" | "readyState" | "HAVE_METADATA" | "HAVE_FUTURE_DATA">;

export function audioNeedsPlaybackData(audio: AudioBufferState): boolean {
 return !audio.paused && !audio.ended && !audio.error &&
  audio.readyState >= audio.HAVE_METADATA && audio.readyState < audio.HAVE_FUTURE_DATA;
}
