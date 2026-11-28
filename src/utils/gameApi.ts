/** Vercel serves these routes on the app origin. A static build can specify its trusted API host. */
export function gameApiPath(route: 'accounts' | 'rooms'): string {
  const configured = import.meta.env.VITE_GAME_API_ORIGIN?.trim();
  if (!configured) return '/api/' + route;
  const url = new URL(configured);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Invalid game API origin');
  }
  return url.origin + '/api/' + route;
}
