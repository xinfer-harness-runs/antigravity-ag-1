export interface AuthUser {
  token: string;
  userId: string;
  displayName: string;
  email: string;
  rating: number;
}

export interface PublicAuthConfig {
  emailEnabled: boolean;
  turnstileSiteKey: string | null;
}

const AUTH_STORAGE_KEY = 'guandan_auth';

export function loadStoredAuth(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthUser>;
    if (typeof parsed.token === 'string' && typeof parsed.userId === 'string') {
      return {
        token: parsed.token,
        userId: parsed.userId,
        displayName: parsed.displayName ?? '',
        email: parsed.email ?? '',
        rating: typeof parsed.rating === 'number' ? parsed.rating : 1500,
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function saveStoredAuth(auth: AuthUser | null): void {
  try {
    if (!auth) {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    } else {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
    }
  } catch {
    // ignore storage errors
  }
}

export function authHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}
