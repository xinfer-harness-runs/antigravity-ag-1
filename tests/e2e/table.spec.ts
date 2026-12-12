import { test, expect } from '@playwright/test';

test.describe('Guandan Web Table E2E', () => {
  test('home page, about page, and language switching in English and Chinese', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');

    // HTML lang is en by default
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign up' })).toBeVisible();

    // Language button position on desktop (top <= 100, right within 48px of 1280)
    const langBtn = page.getByRole('button', { name: '中文' });
    const langBox = await langBtn.boundingBox();
    expect(langBox).not.toBeNull();
    expect(langBox!.y).toBeLessThanOrEqual(100);
    expect(1280 - (langBox!.x + langBox!.width)).toBeLessThanOrEqual(48);

    // Navigate to About page
    await page.getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByRole('heading', { name: 'About Guandan' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What is Guandan' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'How to play' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'The rules' })).toBeVisible();
    const enBody = await page.locator('main').innerText();
    for (const term of ['level cards', 'wild hearts', 'bombs', 'straight flush', 'four jokers', 'tribute', 'return tribute']) {
      expect(enBody.toLowerCase()).toContain(term);
    }

    // Switch to Chinese and verify persistence after reload
    await langBtn.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.getByRole('heading', { name: '关于掼蛋' })).toBeVisible();
    const zhBody = await page.locator('main').innerText();
    for (const term of ['级牌', '逢人配', '炸弹', '同花顺', '四大天王', '进贡', '还贡']) {
      expect(zhBody).toContain(term);
    }

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page.getByRole('button', { name: 'English' })).toBeVisible();

    // Switch back to English
    await page.getByRole('button', { name: 'English' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('plays a full hand against three bots on desktop with layout stability and geometry checks', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });

    // Create a fast-bot test table so a full hand completes quickly in E2E
    const createRes = await request.post('/test/tables', {
      data: {
        seats: ['open', 'bot', 'bot', 'bot'],
        firstLeader: 0,
        botDelayMs: 50,
        clockSeconds: 30,
      },
    });
    expect(createRes.ok()).toBe(true);
    const { tableId, seatTokens } = await createRes.json();
    await request.post(`/test/tables/${tableId}/start`);

    await page.goto(`/play/${tableId}?token=${seatTokens[0]}`);
    await expect(page.getByRole('status', { name: 'turn' })).toHaveText('Your turn');
    await expect(page.getByRole('status', { name: 'levels' })).toHaveText('Your team: 2. Other team: 2.');

    // Geometry check (R21)
    const youBox = (await page.getByRole('region', { name: 'you', exact: true }).boundingBox())!;
    const partnerBox = (await page.getByRole('region', { name: 'partner', exact: true }).boundingBox())!;
    const nextBox = (await page.getByRole('region', { name: 'next opponent', exact: true }).boundingBox())!;
    const prevBox = (await page.getByRole('region', { name: 'previous opponent', exact: true }).boundingBox())!;
    const handBox = (await page.getByRole('region', { name: 'your hand', exact: true }).boundingBox())!;
    const playBox = (await page.getByRole('button', { name: 'Play', exact: true }).boundingBox())!;
    const passBox = (await page.getByRole('button', { name: 'Pass', exact: true }).boundingBox())!;
    const hintBox = (await page.getByRole('button', { name: 'Hint', exact: true }).boundingBox())!;

    const midX = (b: { x: number; width: number }) => b.x + b.width / 2;
    const midY = (b: { y: number; height: number }) => b.y + b.height / 2;

    expect(midY(partnerBox)).toBeLessThan(midY(prevBox));
    expect(midY(partnerBox)).toBeLessThan(midY(nextBox));
    expect(midY(youBox)).toBeGreaterThan(midY(prevBox));
    expect(midY(youBox)).toBeGreaterThan(midY(nextBox));
    expect(midX(nextBox)).toBeGreaterThan(640);
    expect(midX(prevBox)).toBeLessThan(640);
    expect(midX(partnerBox)).toBeGreaterThan(midX(prevBox));
    expect(midX(partnerBox)).toBeLessThan(midX(nextBox));
    expect(midX(youBox)).toBeGreaterThan(midX(prevBox));
    expect(midX(youBox)).toBeLessThan(midX(nextBox));

    // Action row order and centering (R25)
    expect(playBox.x).toBeLessThan(passBox.x);
    expect(passBox.x).toBeLessThan(hintBox.x);
    const rowMid = (playBox.x + (hintBox.x + hintBox.width)) / 2;
    expect(Math.abs(rowMid - 640)).toBeLessThanOrEqual(10);
    expect(playBox.y).toBeGreaterThanOrEqual(youBox.y + youBox.height - 2);
    expect(playBox.y + playBox.height).toBeLessThanOrEqual(handBox.y + 2);

    // Joker face check (R26) if player holds a joker
    const sjBtn = page.getByRole('region', { name: 'your hand', exact: true }).getByRole('button', { name: 'small joker' }).first();
    if ((await sjBtn.count()) > 0) {
      const text = await sjBtn.innerText();
      expect(text).toContain('JOKER');
      expect(text).toContain('★');
      expect(text.toLowerCase()).not.toContain('small');
    }

    // Mid-hand language switch preserves selected cards (R28)
    await page.getByRole('button', { name: 'Hint', exact: true }).click();
    const selectedBefore = await page
      .getByRole('region', { name: 'your hand', exact: true })
      .locator('button[aria-pressed="true"]')
      .count();
    expect(selectedBefore).toBeGreaterThan(0);

    await page.getByRole('button', { name: '中文' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    const selectedAfter = await page
      .getByRole('region', { name: '我的手牌', exact: true })
      .locator('button[aria-pressed="true"]')
      .count();
    expect(selectedAfter).toBe(selectedBefore);
    await page.getByRole('button', { name: 'English' }).click();

    // Play the whole hand to completion
    const turnStatus = page.getByRole('status', { name: 'turn' });
    const playBtn = page.getByRole('button', { name: 'Play', exact: true });
    const passBtn = page.getByRole('button', { name: 'Pass', exact: true });
    const hintBtn = page.getByRole('button', { name: 'Hint', exact: true });

    let turnsPlayed = 0;
    while (turnsPlayed < 200) {
      const txt = await turnStatus.innerText();
      if (txt === 'Hand over' || txt === 'Match over') break;
      if (txt === 'Your turn') {
        await hintBtn.click();
        if (await playBtn.isEnabled()) {
          await playBtn.click();
        } else if (await passBtn.isEnabled()) {
          await passBtn.click();
        }
        turnsPlayed++;
      }
      await page.waitForTimeout(80);
    }

    await expect(turnStatus).toHaveText(/Hand over|Match over/, { timeout: 10000 });

    // Layout stability check after hand (R27: within 2px)
    const youBoxAfter = (await page.getByRole('region', { name: 'you', exact: true }).boundingBox())!;
    const handBoxAfter = (await page.getByRole('region', { name: 'your hand', exact: true }).boundingBox())!;
    const playBoxAfter = (await page.getByRole('button', { name: 'Play', exact: true }).boundingBox())!;
    expect(Math.abs(youBoxAfter.y - youBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(youBoxAfter.height - youBox.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(handBoxAfter.y - handBox.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(handBoxAfter.height - handBox.height)).toBeLessThanOrEqual(2);
    expect(Math.abs(playBoxAfter.y - playBox.y)).toBeLessThanOrEqual(2);

    // Start hand 2 to verify tribute status & places appear on the page (R22)
    await request.post(`/test/tables/${tableId}/start`);
    const tributeStatus = page.getByRole('status', { name: 'tribute' });
    await expect(tributeStatus).toBeVisible({ timeout: 5000 });
    await expect(page.getByText('1st')).toBeVisible();
  });

  test('phone layout (390x844): seat geometry, small side margins, card spacing, and home quick-start', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const email = `phone_${Date.now()}_${Math.random().toString(16).slice(2)}@example.com`;
    await page.goto('/signup');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('password123');
    await page.getByLabel('Display name').fill('Tester');
    await page.getByRole('button', { name: 'Sign up' }).click();
    await expect(page).toHaveURL(/\/signin$/);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('password123');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.getByRole('button', { name: 'Start a table with three bots' }).click();
    await expect(page).toHaveURL(/\/play\/.+\?token=.+/);
    await expect(page.getByRole('region', { name: 'your hand', exact: true })).toBeVisible();

    // Language button position on phone
    const langBox = (await page.getByRole('button', { name: '中文' }).boundingBox())!;
    expect(langBox.y).toBeLessThanOrEqual(100);
    expect(390 - (langBox.x + langBox.width)).toBeLessThanOrEqual(48);

    // Side margins <= 12px on phone (R25)
    const prevBox = (await page.getByRole('region', { name: 'previous opponent', exact: true }).boundingBox())!;
    const nextBox = (await page.getByRole('region', { name: 'next opponent', exact: true }).boundingBox())!;
    const handBox = (await page.getByRole('region', { name: 'your hand', exact: true }).boundingBox())!;
    expect(prevBox.x).toBeLessThanOrEqual(12);
    expect(390 - (nextBox.x + nextBox.width)).toBeLessThanOrEqual(12);
    expect(handBox.x).toBeLessThanOrEqual(12);
    expect(390 - (handBox.x + handBox.width)).toBeLessThanOrEqual(12);

    // Neighbouring cards in row >= 8px apart (R25)
    const handButtons = page.getByRole('region', { name: 'your hand', exact: true }).getByRole('button');
    const c0 = (await handButtons.nth(0).boundingBox())!;
    const c1 = (await handButtons.nth(1).boundingBox())!;
    expect(Math.abs(c0.y - c1.y)).toBeLessThanOrEqual(2);
    expect(c1.x - (c0.x + c0.width)).toBeGreaterThanOrEqual(7.5);
  });

  test('countdown persists across reload and shows Time is up alert when leader clock expires', async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const createRes = await request.post('/test/tables', {
      data: {
        seats: ['open', 'bot', 'bot', 'bot'],
        firstLeader: 0,
        clockSeconds: 4,
      },
    });
    const { tableId, seatTokens } = await createRes.json();
    await request.post(`/test/tables/${tableId}/start`);

    await page.goto(`/play/${tableId}?token=${seatTokens[0]}`);
    const timer = page.getByRole('timer', { name: 'time left' });
    await expect(timer).toHaveText(/[1-4]/);

    await page.waitForTimeout(1500);
    const beforeReload = Number(await timer.innerText());
    await page.reload();
    await expect(timer).toHaveText(/\d+/);
    const afterReload = Number(await timer.innerText());
    expect(Math.abs(afterReload - beforeReload)).toBeLessThanOrEqual(2);

    // Wait for leader timeout alert
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible({ timeout: 5000 });
    await expect(alert).toContainText(/^Time is up/);
    await expect(timer).toHaveText('0');
  });
});
