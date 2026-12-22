export interface Playback {
  playing: boolean;
  /** Seconds into the video at server time `at`. */
  position: number;
  /** Server clock, ms. May be slightly in the future to give everyone time to load. */
  at: number;
  /** Goes up on every change. */
  rev: number;
}

/** Where the video should be at server time `now`. Used by the server and every viewer. */
export function expectedPosition(p: Playback, now: number, duration?: number | null): number {
  const position = p.playing ? p.position + Math.max(0, now - p.at) / 1000 : p.position;
  return duration ? Math.min(position, duration) : position;
}
