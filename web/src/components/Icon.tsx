const paths = {
  play: 'M8 5l11 7-11 7z', pause: 'M7 5h4v14H7zM13 5h4v14h-4z', skip: 'M5 5l9 7-9 7zM16 5h3v14h-3z',
  up: 'M12 7l7 7-1.8 1.8L12 10.6l-5.2 5.2L5 14z', close: 'M6.4 5L12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z',
  volume: 'M4 9h4l5-4v14l-5-4H4zM16 8.5a5 5 0 010 7z', full: 'M4 4h6v2.5H6.5V10H4zM14 4h6v6h-2.5V6.5H14zM4 14h2.5v3.5H10V20H4zM17.5 14H20v6h-6v-2.5h3.5z',
};
export const Icon = ({ name }: { name: keyof typeof paths }) => <svg className="icon" viewBox="0 0 24 24" width={22} height={22} fill="currentColor" aria-hidden="true"><path d={paths[name]} /></svg>;
