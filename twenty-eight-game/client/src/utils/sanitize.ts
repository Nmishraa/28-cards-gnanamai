/**
 * Escapes untrusted text before inserting into HTML template literals.
 * Prevents reflected and stored XSS from player nicknames, chat messages, or room codes.
 */
export function escapeHtml(value: unknown): string {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

