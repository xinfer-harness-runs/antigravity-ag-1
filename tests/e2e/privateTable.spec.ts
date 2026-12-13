import crypto from 'node:crypto';
import { test, expect } from '@playwright/test';

function uid(): string {
  return crypto.randomBytes(5).toString('hex');
}

test.describe('Group 2 E2E: accounts, private table, and mixed human + AI play', () => {
  test('two signed-in people and two AI players create, join, and play a private table', async ({ browser }) => {
    const tag = uid();
    const email1 = `alice_${tag}@example.com`;
    const email2 = `bob_${tag}@example.com`;

    const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    try {
      // Signed-out home page has Sign in and Sign up links (R36, R75)
      await page1.goto('/');
      await expect(page1.getByRole('link', { name: 'Sign in' })).toBeVisible();
      await expect(page1.getByRole('link', { name: 'Sign up' })).toBeVisible();

      // Person 1 signs up on /signup
      await page1.getByRole('link', { name: 'Sign up' }).click();
      await expect(page1).toHaveURL(/\/signup$/);
      await expect(page1.getByRole('button', { name: 'Sign in' })).toHaveCount(0);
      await page1.getByLabel('Email').fill(email1);
      await page1.getByLabel('Password').fill('password123');
      await page1.getByLabel('Display name').fill('Alice');
      await page1.getByRole('button', { name: 'Sign up' }).click();

      // Sign in on /signin
      await expect(page1).toHaveURL(/\/signin$/);
      await expect(page1.getByLabel('Display name')).toHaveCount(0);
      await expect(page1.getByRole('button', { name: 'Sign up' })).toHaveCount(0);
      await page1.getByLabel('Email').fill(email1);
      await page1.getByLabel('Password').fill('password123');
      await page1.getByRole('button', { name: 'Sign in' }).click();

      // Signed-in home page
      await expect(page1).toHaveURL(/\/$/);
      await expect(page1.getByRole('button', { name: 'Start a table with three bots' })).toBeVisible();
      await expect(page1.getByRole('button', { name: 'Create private table' })).toBeVisible();
      await expect(page1.getByRole('list', { name: 'Invitations' })).toBeVisible();

      // Person 2 signs up and signs in
      await page2.goto('/signup');
      await page2.getByLabel('Email').fill(email2);
      await page2.getByLabel('Password').fill('password123');
      await page2.getByLabel('Display name').fill('Bob');
      await page2.getByRole('button', { name: 'Sign up' }).click();
      await expect(page2).toHaveURL(/\/signin$/);
      await page2.getByLabel('Email').fill(email2);
      await page2.getByLabel('Password').fill('password123');
      await page2.getByRole('button', { name: 'Sign in' }).click();
      await expect(page2).toHaveURL(/\/$/);

      // Person 1 creates a private table
      await page1.getByRole('button', { name: 'Create private table' }).click();
      await expect(page1).toHaveURL(/\/tables\/t_/);
      await expect(page1.getByRole('heading', { name: 'Private table' })).toBeVisible();

      // Verify seats list shows Alice and 3 empty seats
      const seatsList1 = page1.getByRole('list', { name: 'seats' });
      await expect(seatsList1.getByRole('listitem')).toHaveCount(4);
      await expect(seatsList1).toContainText('Alice');
      await expect(seatsList1).toContainText('empty');

      // Invite Bob by email
      await page1.getByLabel('Invite by email').fill(email2);
      await page1.getByRole('button', { name: 'Invite' }).click();

      // Bob sees the invitation on home page without reload (R44)
      const invList2 = page2.getByRole('list', { name: 'Invitations' });
      await expect(invList2.getByRole('link', { name: 'Alice' })).toBeVisible({ timeout: 10000 });
      await invList2.getByRole('link', { name: 'Alice' }).click();
      await expect(page2).toHaveURL(/\/tables\/t_/);

      // Bob clicks Join
      await page2.getByRole('button', { name: 'Join' }).click();
      await expect(page1.getByRole('list', { name: 'seats' })).toContainText('Bob', { timeout: 5000 });

      // Alice adds two AI players
      await page1.getByRole('button', { name: 'Add AI player' }).click();
      await expect(seatsList1.getByText('AI player')).toHaveCount(1, { timeout: 5000 });
      await page1.getByRole('button', { name: 'Add AI player' }).click();
      await expect(seatsList1.getByText('AI player')).toHaveCount(2, { timeout: 5000 });

      // Check Chinese language switch on private table page (R28)
      await page1.getByRole('button', { name: '中文' }).click();
      await expect(page1.getByRole('list', { name: '座位' })).toBeVisible();
      await expect(page1.getByRole('button', { name: '开始比赛' })).toBeVisible();
      await page1.getByRole('button', { name: 'English' }).click();

      // Alice starts the match -> both pages move to /play/<tableId>?token=...
      await page1.getByRole('button', { name: 'Start match' }).click();
      await expect(page1).toHaveURL(/\/play\/t_.+\?token=/, { timeout: 10000 });
      await expect(page2).toHaveURL(/\/play\/t_.+\?token=/, { timeout: 10000 });

      // Both players see their hands and play together with the two AI players until at least one trick progresses
      await expect(page1.getByRole('region', { name: 'your hand', exact: true })).toBeVisible();
      await expect(page2.getByRole('region', { name: 'your hand', exact: true })).toBeVisible();

      const turn1 = page1.getByRole('status', { name: 'turn' });
      const turn2 = page2.getByRole('status', { name: 'turn' });

      let humanMoves = 0;
      for (let step = 0; step < 80 && humanMoves < 4; step++) {
        const t1 = await turn1.innerText();
        const t2 = await turn2.innerText();
        if (t1 === 'Hand over' || t1 === 'Match over') break;

        if (t1 === 'Your turn') {
          await page1.getByRole('button', { name: 'Hint', exact: true }).click();
          const playBtn = page1.getByRole('button', { name: 'Play', exact: true });
          const passBtn = page1.getByRole('button', { name: 'Pass', exact: true });
          if (await playBtn.isEnabled()) await playBtn.click();
          else if (await passBtn.isEnabled()) await passBtn.click();
          humanMoves++;
        } else if (t2 === 'Your turn') {
          await page2.getByRole('button', { name: 'Hint', exact: true }).click();
          const playBtn = page2.getByRole('button', { name: 'Play', exact: true });
          const passBtn = page2.getByRole('button', { name: 'Pass', exact: true });
          if (await playBtn.isEnabled()) await playBtn.click();
          else if (await passBtn.isEnabled()) await passBtn.click();
          humanMoves++;
        }
        await page1.waitForTimeout(150);
      }

      expect(humanMoves).toBeGreaterThanOrEqual(2);
    } finally {
      await ctx1.close();
      await ctx2.close();
    }
  });
});
