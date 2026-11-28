export const USERNAME_EMAIL_DOMAIN = 'users.couplespin.app';

export function normalizeUsername(raw) {
  return raw.trim().toLowerCase();
}

export function isValidUsername(raw) {
  return typeof raw === 'string' && /^[\p{L}\p{N}_]{3,24}$/u.test(normalizeUsername(raw));
}

export function usernameToEmail(raw) {
  const bytes = new TextEncoder().encode(normalizeUsername(raw));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') + '@' + USERNAME_EMAIL_DOMAIN;
}
