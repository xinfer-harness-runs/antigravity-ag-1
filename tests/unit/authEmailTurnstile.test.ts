import { describe, it, expect, vi } from 'vitest';
import { hashPassword, verifyPassword, generateSixDigitCode } from '../../src/server/auth.js';
import { createEmailService } from '../../src/server/email.js';
import { createTurnstileVerifier } from '../../src/server/turnstile.js';

describe('auth, email, and Turnstile helpers', () => {
  it('hashes and verifies passwords concurrently (R45)', async () => {
    const start = Date.now();
    const hashes = await Promise.all(Array.from({ length: 20 }, (_, i) => hashPassword(`secret-${i}-pass`)));
    const checks = await Promise.all(hashes.map((h, i) => verifyPassword(`secret-${i}-pass`, h)));
    expect(checks.every(Boolean)).toBe(true);
    expect(await verifyPassword('wrong-password', hashes[0])).toBe(false);
    expect(Date.now() - start).toBeLessThan(8000);
  });

  it('generates 6-digit numeric codes', () => {
    for (let i = 0; i < 20; i++) {
      const code = generateSixDigitCode();
      expect(code).toMatch(/^\d{6}$/);
    }
  });

  it('test email provider records emails oldest-first by recipient', async () => {
    const svc = createEmailService({ provider: 'test' });
    expect(svc.enabled).toBe(true);
    await svc.send({ to: 'A@Example.com', subject: 'First', text: 'Code 123456' });
    await svc.send({ to: 'b@example.com', subject: 'Other', text: 'Hi' });
    await svc.send({ to: 'a@example.com', subject: 'Second', text: 'Code 654321' });

    const list = svc.getTestEmails('a@example.com');
    expect(list).toHaveLength(2);
    expect(list[0].subject).toBe('First');
    expect(list[1].subject).toBe('Second');
  });

  it('Turnstile verifier rejects missing token and calls siteverify when enabled', async () => {
    const disabled = createTurnstileVerifier({});
    expect(disabled.enabled).toBe(false);
    expect(await disabled.verify(undefined)).toBe(true);

    const mockFetch = vi.fn(async (_url: string, init: any) => {
      const body = String(init.body);
      return {
        ok: true,
        json: async () => ({ success: body.includes('good-token') }),
      };
    });

    const enabled = createTurnstileVerifier({
      siteKey: 'site-1',
      secretKey: 'secret-1',
      fetchFn: mockFetch as any,
    });
    expect(enabled.enabled).toBe(true);
    expect(await enabled.verify('')).toBe(false);
    expect(await enabled.verify('bad-token')).toBe(false);
    expect(await enabled.verify('good-token')).toBe(true);
  });
});
