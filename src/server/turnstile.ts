export interface TurnstileVerifier {
  readonly enabled: boolean;
  readonly siteKey: string | null;
  verify(token: unknown): Promise<boolean>;
}

export interface TurnstileOptions {
  siteKey?: string;
  secretKey?: string;
  verifyUrl?: string;
  fetchFn?: typeof fetch;
  verifyFn?: (token: string) => Promise<boolean>;
}

const DEFAULT_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function createTurnstileVerifier(options: TurnstileOptions = {}): TurnstileVerifier {
  const siteKey = (options.siteKey ?? process.env.TURNSTILE_SITE_KEY ?? '').trim();
  const secretKey = (options.secretKey ?? process.env.TURNSTILE_SECRET_KEY ?? '').trim();

  if (!siteKey || !secretKey) {
    return {
      enabled: false,
      siteKey: null,
      async verify(): Promise<boolean> {
        return true;
      },
    };
  }

  const verifyUrl = options.verifyUrl ?? process.env.TURNSTILE_VERIFY_URL ?? DEFAULT_VERIFY_URL;
  const fetchFn = options.fetchFn ?? fetch;

  return {
    enabled: true,
    siteKey,
    async verify(token: unknown): Promise<boolean> {
      if (typeof token !== 'string' || token.trim().length === 0) {
        return false;
      }
      if (options.verifyFn) {
        return options.verifyFn(token);
      }
      try {
        const params = new URLSearchParams();
        params.set('secret', secretKey);
        params.set('response', token);
        const res = await fetchFn(verifyUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        });
        if (!res.ok) return false;
        const data = (await res.json()) as { success?: boolean };
        return Boolean(data?.success);
      } catch {
        return false;
      }
    },
  };
}
