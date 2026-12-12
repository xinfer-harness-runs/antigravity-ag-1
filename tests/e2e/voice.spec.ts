import crypto from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

function uid(): string {
  return crypto.randomBytes(5).toString('hex');
}

async function signUpAndSignIn(page: Page, email: string, displayName: string) {
  await page.goto('/signup');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('password123');
  await page.getByLabel('Display name').fill(displayName);
  await page.getByRole('button', { name: 'Sign up' }).click();
  await expect(page).toHaveURL(/\/signin$/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('password123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/$/);
}

interface VoiceDebugSnapshot {
  connected: boolean;
  muted: boolean;
  volume: number;
  gainValue: number;
  sentPackets: number;
  sentBytes: number;
  receivedPacketsBySeat: Record<number, number>;
  decodedFramesBySeat: Record<number, number>;
  outputRms: number;
  peakOutputRms: number;
}

async function getVoiceDebug(page: Page): Promise<VoiceDebugSnapshot | null> {
  return page.evaluate(() => {
    const fn = (window as any).__guandanVoiceDebug;
    return typeof fn === 'function' ? fn() : null;
  });
}

test.describe('Room voice E2E (R54-R62)', () => {
  test('two people at a private table with room voice hear each other, mute stops voice, volume scales, and settings carry over to table page', async ({
    browser,
  }) => {
    const tag = uid();
    const email1 = `voice_alice_${tag}@example.com`;
    const email2 = `voice_bob_${tag}@example.com`;

    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    try {
      await signUpAndSignIn(page1, email1, 'Alice');
      await signUpAndSignIn(page2, email2, 'Bob');

      // R54: Home page has checkbox "Room voice", checked by default
      const roomVoiceCheckbox = page1.getByRole('checkbox', { name: 'Room voice' });
      await expect(roomVoiceCheckbox).toBeVisible();
      await expect(roomVoiceCheckbox).toBeChecked();

      // R28: Chinese label for Room voice
      await page1.getByRole('button', { name: '中文' }).click();
      await expect(page1.getByRole('checkbox', { name: '房间语音' })).toBeChecked();
      await page1.getByRole('button', { name: 'English' }).click();

      // Alice creates private table with room voice
      await page1.getByRole('button', { name: 'Create private table' }).click();
      await expect(page1).toHaveURL(/\/tables\/t_/);

      // R57 & R58: Alice sees Mute (not pressed) and Room volume (100)
      const mute1 = page1.getByRole('button', { name: 'Mute' });
      const vol1 = page1.getByRole('slider', { name: 'Room volume' });
      await expect(mute1).toBeVisible();
      await expect(mute1).toHaveAttribute('aria-pressed', 'false');
      await expect(vol1).toBeVisible();
      await expect(vol1).toHaveValue('100');

      // Invite Bob
      await page1.getByLabel('Invite by email').fill(email2);
      await page1.getByRole('button', { name: 'Invite' }).click();

      // Bob opens invitation and joins
      const invList2 = page2.getByRole('list', { name: 'Invitations' });
      await expect(invList2.getByRole('link', { name: 'Alice' })).toBeVisible({ timeout: 10000 });
      await invList2.getByRole('link', { name: 'Alice' }).click();
      await expect(page2).toHaveURL(/\/tables\/t_/);

      // Before joining, Bob is not seated yet so Mute/Room volume are not shown
      await expect(page2.getByRole('button', { name: 'Mute' })).toHaveCount(0);

      await page2.getByRole('button', { name: 'Join' }).click();
      const mute2 = page2.getByRole('button', { name: 'Mute' });
      const vol2 = page2.getByRole('slider', { name: 'Room volume' });
      await expect(mute2).toBeVisible({ timeout: 5000 });
      await expect(mute2).toHaveAttribute('aria-pressed', 'false');
      await expect(vol2).toBeVisible();
      await expect(vol2).toHaveValue('100');

      // R56: Wait for live Opus voice to travel both ways between Alice (seat 0) and Bob (seat 1)
      await expect
        .poll(
          async () => {
            const d1 = await getVoiceDebug(page1);
            const d2 = await getVoiceDebug(page2);
            return Boolean(
              d1 &&
                d2 &&
                d1.connected &&
                d2.connected &&
                (d2.decodedFramesBySeat[0] ?? 0) > 5 &&
                (d1.decodedFramesBySeat[1] ?? 0) > 5 &&
                d2.peakOutputRms > 0.001 &&
                d1.peakOutputRms > 0.001,
            );
          },
          { timeout: 15000, intervals: [200] },
        )
        .toBe(true);

      // R56: Neither page ever receives/plays its own voice back
      const snap1 = (await getVoiceDebug(page1))!;
      const snap2 = (await getVoiceDebug(page2))!;
      expect(snap1.receivedPacketsBySeat[0] ?? 0).toBe(0);
      expect(snap2.receivedPacketsBySeat[1] ?? 0).toBe(0);

      // R62: Bitrate while speaking is at most 32 kbit/s
      const startBytes1 = snap1.sentBytes;
      const t0 = Date.now();
      await page1.waitForTimeout(1500);
      const endSnap1 = (await getVoiceDebug(page1))!;
      const elapsedSec = (Date.now() - t0) / 1000;
      const kbps = ((endSnap1.sentBytes - startBytes1) * 8) / elapsedSec / 1000;
      expect(kbps).toBeLessThanOrEqual(32);

      // R57: Alice mutes -> aria-pressed="true", stops sending voice to Bob, while Bob still reaches Alice
      await mute1.click();
      await expect(mute1).toHaveAttribute('aria-pressed', 'true');
      await page1.waitForTimeout(300);

      const mutedSentBefore = (await getVoiceDebug(page1))!.sentPackets;
      const bobFromAliceBefore = (await getVoiceDebug(page2))!.receivedPacketsBySeat[0] ?? 0;
      const aliceFromBobBefore = (await getVoiceDebug(page1))!.receivedPacketsBySeat[1] ?? 0;

      await page1.waitForTimeout(1200);

      const mutedSentAfter = (await getVoiceDebug(page1))!.sentPackets;
      const bobFromAliceAfter = (await getVoiceDebug(page2))!.receivedPacketsBySeat[0] ?? 0;
      const aliceFromBobAfter = (await getVoiceDebug(page1))!.receivedPacketsBySeat[1] ?? 0;

      expect(mutedSentAfter).toBe(mutedSentBefore);
      expect(bobFromAliceAfter).toBe(bobFromAliceBefore);
      expect(aliceFromBobAfter).toBeGreaterThan(aliceFromBobBefore);

      // R58: Bob sets Room volume to 0 -> gain is 0; then sets to 50 -> gain is 0.5
      await vol2.fill('0');
      await expect(vol2).toHaveValue('0');
      expect((await getVoiceDebug(page2))!.gainValue).toBeCloseTo(0, 3);

      await vol2.fill('50');
      await expect(vol2).toHaveValue('50');
      expect((await getVoiceDebug(page2))!.gainValue).toBeCloseTo(0.5, 3);

      // R28: Chinese labels on private table page
      await page1.getByRole('button', { name: '中文' }).click();
      await expect(page1.getByRole('button', { name: '静音' })).toHaveAttribute('aria-pressed', 'true');
      await expect(page1.getByRole('slider', { name: '房间音量' })).toBeVisible();
      await page1.getByRole('button', { name: 'English' }).click();

      // Add 2 bots and start match -> both move to /play/<tableId>?token=...
      await page1.getByRole('button', { name: 'Add bot' }).click();
      await page1.getByRole('button', { name: 'Add bot' }).click();
      await page1.getByRole('button', { name: 'Start match' }).click();

      await expect(page1).toHaveURL(/\/play\/t_.+\?token=/, { timeout: 10000 });
      await expect(page2).toHaveURL(/\/play\/t_.+\?token=/, { timeout: 10000 });

      // R60: Muting and room volume carry over to the table page
      const tableMute1 = page1.getByRole('button', { name: 'Mute' });
      const tableVol2 = page2.getByRole('slider', { name: 'Room volume' });
      await expect(tableMute1).toBeVisible();
      await expect(tableMute1).toHaveAttribute('aria-pressed', 'true');
      await expect(tableVol2).toBeVisible();
      await expect(tableVol2).toHaveValue('50');

      // Alice unmutes on the table page -> Bob hears Alice live again on /play/<tableId>
      const bobDecodedBefore = (await getVoiceDebug(page2))!.decodedFramesBySeat[0] ?? 0;
      await tableMute1.click();
      await expect(tableMute1).toHaveAttribute('aria-pressed', 'false');

      await expect
        .poll(async () => ((await getVoiceDebug(page2))?.decodedFramesBySeat[0] ?? 0) > bobDecodedBefore + 3, {
          timeout: 10000,
          intervals: [200],
        })
        .toBe(true);
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });

  test('refusing microphone prevents creating or joining a room-voice table and shows R55 alert', async ({
    browser,
  }) => {
    const tag = uid();
    const email1 = `refuse_alice_${tag}@example.com`;
    const email2 = `refuse_bob_${tag}@example.com`;

    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });

    // Simulate microphone denial initially, controllable via window.__denyMic
    const initDenyScript = () => {
      (window as any).__denyMic = true;
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints: MediaStreamConstraints) => {
        if ((window as any).__denyMic) {
          throw new DOMException('Permission denied', 'NotAllowedError');
        }
        return orig(constraints);
      };
    };

    await ctx1.addInitScript(initDenyScript);
    await ctx2.addInitScript(initDenyScript);

    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    try {
      await signUpAndSignIn(page1, email1, 'Alice');
      await signUpAndSignIn(page2, email2, 'Bob');

      // Alice tries to create private table with room voice while mic is denied
      await page1.getByRole('button', { name: 'Create private table' }).click();
      const alert1 = page1.getByRole('alert');
      await expect(alert1).toBeVisible();
      await expect(alert1).toContainText(/^Room voice needs the microphone/);
      await expect(page1).toHaveURL(/\/$/);

      // Chinese alert check (R28)
      await page1.getByRole('button', { name: '中文' }).click();
      await expect(page1.getByRole('alert')).toContainText(/^房间语音需要麦克风/);
      await page1.getByRole('button', { name: 'English' }).click();

      // Alice allows mic and retries -> succeeds
      await page1.evaluate(() => {
        (window as any).__denyMic = false;
      });
      await page1.getByRole('button', { name: 'Create private table' }).click();
      await expect(page1).toHaveURL(/\/tables\/t_/);

      // Invite Bob
      await page1.getByLabel('Invite by email').fill(email2);
      await page1.getByRole('button', { name: 'Invite' }).click();

      const invList2 = page2.getByRole('list', { name: 'Invitations' });
      await expect(invList2.getByRole('link', { name: 'Alice' })).toBeVisible({ timeout: 10000 });
      await invList2.getByRole('link', { name: 'Alice' }).click();
      await expect(page2).toHaveURL(/\/tables\/t_/);

      // Bob tries to join while mic is denied -> alert shown, Bob gets no seat
      await page2.getByRole('button', { name: 'Join' }).click();
      const alert2 = page2.getByRole('alert');
      await expect(alert2).toBeVisible();
      await expect(alert2).toContainText(/^Room voice needs the microphone/);
      await expect(page2.getByRole('button', { name: 'Join' })).toBeVisible();
      await expect(page1.getByRole('list', { name: 'seats' })).not.toContainText('Bob');

      // Bob allows mic and retries -> gets seat
      await page2.evaluate(() => {
        (window as any).__denyMic = false;
      });
      await page2.getByRole('button', { name: 'Join' }).click();
      await expect(page1.getByRole('list', { name: 'seats' })).toContainText('Bob', { timeout: 5000 });
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });

  test('private table without room voice never asks for microphone and hides voice controls (R54, R55)', async ({
    browser,
  }) => {
    const tag = uid();
    const email1 = `novoice_alice_${tag}@example.com`;
    const email2 = `novoice_bob_${tag}@example.com`;

    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });

    const countMicCalls = () => {
      (window as any).__micCalls = 0;
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints: MediaStreamConstraints) => {
        (window as any).__micCalls += 1;
        return orig(constraints);
      };
    };

    await ctx1.addInitScript(countMicCalls);
    await ctx2.addInitScript(countMicCalls);

    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    try {
      await signUpAndSignIn(page1, email1, 'Alice');
      await signUpAndSignIn(page2, email2, 'Bob');

      // Uncheck Room voice
      const checkbox = page1.getByRole('checkbox', { name: 'Room voice' });
      await checkbox.uncheck();
      await expect(checkbox).not.toBeChecked();

      await page1.getByRole('button', { name: 'Create private table' }).click();
      await expect(page1).toHaveURL(/\/tables\/t_/);
      await expect(page1.getByRole('button', { name: 'Mute' })).toHaveCount(0);
      await expect(page1.getByRole('slider', { name: 'Room volume' })).toHaveCount(0);

      // Invite and join Bob
      await page1.getByLabel('Invite by email').fill(email2);
      await page1.getByRole('button', { name: 'Invite' }).click();

      const invList2 = page2.getByRole('list', { name: 'Invitations' });
      await expect(invList2.getByRole('link', { name: 'Alice' })).toBeVisible({ timeout: 10000 });
      await invList2.getByRole('link', { name: 'Alice' }).click();
      await page2.getByRole('button', { name: 'Join' }).click();
      await expect(page1.getByRole('list', { name: 'seats' })).toContainText('Bob', { timeout: 5000 });

      // Start match with 2 bots
      await page1.getByRole('button', { name: 'Add bot' }).click();
      await page1.getByRole('button', { name: 'Add bot' }).click();
      await page1.getByRole('button', { name: 'Start match' }).click();

      await expect(page1).toHaveURL(/\/play\/t_.+\?token=/, { timeout: 10000 });
      await expect(page2).toHaveURL(/\/play\/t_.+\?token=/, { timeout: 10000 });

      await expect(page1.getByRole('button', { name: 'Mute' })).toHaveCount(0);
      await expect(page1.getByRole('slider', { name: 'Room volume' })).toHaveCount(0);
      await expect(page2.getByRole('button', { name: 'Mute' })).toHaveCount(0);
      await expect(page2.getByRole('slider', { name: 'Room volume' })).toHaveCount(0);

      // Neither browser ever asked for the microphone
      expect(await page1.evaluate(() => (window as any).__micCalls)).toBe(0);
      expect(await page2.evaluate(() => (window as any).__micCalls)).toBe(0);
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });
});
