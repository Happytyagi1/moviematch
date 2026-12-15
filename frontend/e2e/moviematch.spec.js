import { test, expect } from '@playwright/test';

test.describe('MovieMatch E2E Suite', () => {
  test('T001 & T002: Landing page renders curated rows without match scores for guests', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('link', { name: /MovieMatch/i }).first()).toBeVisible();
    await expect(page.getByText(/Popular right now/i)).toBeVisible();
    await expect(page.getByText(/Critics’ darlings|Critics' darlings/i)).toBeVisible();

    // Guest browsing should not show personalized "% match" badges
    await expect(page.getByText(/\d+%\s*match/i)).toHaveCount(0);
  });

  test('T008 & T009: Footer TMDB attribution and Privacy Policy round-trip', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByText(/TMDB APIs/i)).toBeVisible();
    await page.getByRole('link', { name: /Privacy policy/i }).first().click();

    await expect(page).toHaveURL(/\/privacy/);
    await expect(page.getByRole('heading', { name: /Privacy/i }).first()).toBeVisible();

    await page.getByRole('link', { name: /Back to MovieMatch/i }).click();
    await expect(page).toHaveURL(/\/$/);
  });

  test('T011 & T014: Archive search autocomplete and full /search results page', async ({ page }) => {
    await page.goto('/');

    const searchBox = page.getByRole('combobox').first();
    await searchBox.fill('Inception');

    // Autocomplete dropdown shows matching film
    await expect(page.getByText('Inception').first()).toBeVisible();

    // Submit full search for "Star"
    await searchBox.fill('Star');
    await searchBox.press('Enter');

    await expect(page).toHaveURL(/\/search\?q=Star/);
    await expect(page.getByText(/From the archive/i)).toBeVisible();
  });

  test('T022 & T023: Protected routes redirect unauthenticated guests to /signin', async ({ page }) => {
    await page.goto('/home');
    await expect(page).toHaveURL(/\/signin/);

    await page.goto('/welcome');
    await expect(page).toHaveURL(/\/signin/);
  });

  test('T081, T083 & T084: Movie detail modal loads metadata, privacy-enhanced trailer, and closes on Escape', async ({ page }) => {
    await page.goto('/');

    // Click The Matrix poster button to open the movie detail modal
    await page.getByRole('button', { name: 'Open details for The Matrix' }).first().click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('The Matrix').first()).toBeVisible();

    // Play trailer uses privacy-enhanced youtube-nocookie.com embed
    const playBtn = dialog.getByRole('button', { name: /Play trailer/i });
    if (await playBtn.isVisible()) {
      await playBtn.click();
      const iframe = dialog.locator('iframe[src*="youtube-nocookie.com"]');
      await expect(iframe).toBeVisible();
    }

    // Escape dismisses modal
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('T031 & T033: Clicking Add to Watchlist as guest preserves film intent on /signup', async ({ page }) => {
    await page.goto('/');

    await page.getByRole('button', { name: 'Open details for The Matrix' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await dialog.getByRole('button', { name: /Add to watchlist/i }).first().click();

    await expect(page).toHaveURL(/\/signup/);
    await expect(page).toHaveURL(/intent=watchlist/);
    await expect(page.getByRole('button', { name: /Sign up with Google/i })).toBeVisible();
  });

  test('T095: Mobile viewport (375px) renders without horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await expect(page.getByText(/Popular right now/i)).toBeVisible();

    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    );
    expect(hasOverflow).toBe(false);
  });
});
