export const PRODUCTION_BASE_URL = 'https://28count.gnanamai.com';

export function isCrazyGamesBuild(): boolean {
  try {
    if ((import.meta as any).env?.VITE_CRAZYGAMES === 'true') {
      return true;
    }
  } catch { /* ignore */ }
  if (typeof window !== 'undefined') {
    const h = window.location.hostname.toLowerCase();
    if (h === 'crazygames.com' || h.endsWith('.crazygames.com') || h.endsWith('.crazygames.dev')) {
      return true;
    }
  }
  return false;
}

export function assetUrl(path: string): string {
  const clean = path.replace(/^\/+/, '');
  if (!isCrazyGamesBuild()) {
    return `/${clean}`;
  }
  const flatName = clean.includes('/') ? clean.split('/').pop()! : clean;
  return `./${flatName}`;
}

export function notifyCgGameplayStart(): void {
  if (!isCrazyGamesBuild() || typeof window === 'undefined') return;
  try {
    (window as any).CrazyGames?.SDK?.game?.gameplayStart?.();
  } catch { /* SDK disabled or local preview */ }
}

export function notifyCgGameplayStop(): void {
  if (!isCrazyGamesBuild() || typeof window === 'undefined') return;
  try {
    (window as any).CrazyGames?.SDK?.game?.gameplayStop?.();
  } catch { /* SDK disabled or local preview */ }
}

/**
 * True when running inside a native Capacitor Android or iOS shell
 * (or packaged WebView whose origin is https://localhost / capacitor://localhost).
 */
export function isNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as any).Capacitor;
  if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) {
    return true;
  }
  const proto = window.location.protocol;
  if (proto === 'capacitor:' || proto === 'ionic:' || proto === 'file:') {
    return true;
  }
  const host = window.location.hostname;
  const port = window.location.port;
  if ((host === 'localhost' || host === '127.0.0.1') && !['3000', '3001', '3002', '5173'].includes(port)) {
    return true;
  }
  return false;
}

/**
 * Base URL for HTTP API calls (/api/*).
 * On web, returns '' (same-origin). Inside Android/iOS native apps or CrazyGames iframe, points to production HTTPS backend.
 */
export function getApiBaseUrl(): string {
  return (isNativeApp() || isCrazyGamesBuild()) ? PRODUCTION_BASE_URL : '';
}

/**
 * WebSocket endpoint for real-time gameplay.
 */
export function getWsUrl(): string {
  if (isNativeApp() || isCrazyGamesBuild()) {
    return 'wss://28count.gnanamai.com/ws';
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

/**
 * Public shareable origin for WhatsApp / Copy Link room invites.
 * Prevents native apps or CrazyGames builds from sharing localhost/iframe CDN URLs.
 */
export function getPublicOrigin(): string {
  if (typeof window === 'undefined' || isNativeApp() || isCrazyGamesBuild()) {
    return PRODUCTION_BASE_URL;
  }
  return window.location.origin;
}

