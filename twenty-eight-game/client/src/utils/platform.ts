export const PRODUCTION_BASE_URL = 'https://28count.gnanamai.com';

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
 * On web, returns '' (same-origin). Inside Android/iOS native apps, points to production HTTPS backend.
 */
export function getApiBaseUrl(): string {
  return isNativeApp() ? PRODUCTION_BASE_URL : '';
}

/**
 * WebSocket endpoint for real-time gameplay.
 */
export function getWsUrl(): string {
  if (isNativeApp()) {
    return 'wss://28count.gnanamai.com/ws';
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

/**
 * Public shareable origin for WhatsApp / Copy Link room invites.
 * Prevents native apps from ever sharing https://localhost or capacitor://localhost URLs.
 */
export function getPublicOrigin(): string {
  if (typeof window === 'undefined' || isNativeApp()) {
    return PRODUCTION_BASE_URL;
  }
  return window.location.origin;
}

