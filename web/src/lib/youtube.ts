export interface YTPlayer {
  loadVideoById(o: { videoId: string; startSeconds?: number }): void;
  cueVideoById(o: { videoId: string; startSeconds?: number }): void;
  playVideo(): void; pauseVideo(): void; stopVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number; getDuration(): number; getPlayerState(): number;
  setVolume(v: number): void; mute(): void; unMute(): void; destroy(): void;
}
export const YTState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;

interface YTApi {
  Player: new (el: HTMLElement, o: {
    width: string; height: string; playerVars: Record<string, string | number>;
    events: { onReady(): void; onStateChange(e: { data: number }): void; onError(e: { data: number }): void };
  }) => YTPlayer;
}
declare global { interface Window { YT?: YTApi; onYouTubeIframeAPIReady?: () => void } }

let loading: Promise<YTApi> | null = null;
export function loadYouTube(): Promise<YTApi> {
  return (loading ??= new Promise<YTApi>((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT!);
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = () => { script.remove(); loading = null; reject(new Error('blocked')); };
    document.head.append(script);
  }));
}
