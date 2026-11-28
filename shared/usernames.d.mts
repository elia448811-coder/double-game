export const USERNAME_EMAIL_DOMAIN: string;
export function normalizeUsername(raw: string): string;
export function isValidUsername(raw: unknown): raw is string;
export function usernameToEmail(raw: string): string;
