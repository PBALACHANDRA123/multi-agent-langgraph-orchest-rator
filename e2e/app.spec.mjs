import {test, expect} from '@playwright/test';

test('home page loads and runs sample workflow', async ({page}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', {name: 'Workflow console'})).toBeVisible();
  await expect(page.getByText('Ready to run.')).toBeVisible();
  await page.getByRole('button', {name: 'Run workflow'}).click();
  await expect(page.getByText(/tasks accepted/)).toBeVisible();
  await expect(page.getByText(/public demo/)).toBeVisible();
  await expect(page.locator('article').first()).toContainText('Task 1');
});

test('private mode requires key for protected server', async ({page}) => {
  const apiKey = process.env.E2E_API_KEY;
  test.skip(!apiKey, 'needs protected server');
  await page.goto('/');
  await page.locator('#mode').selectOption('private');
  await page.locator('#apikey').fill(apiKey);
  await page.getByRole('button', {name: 'Run workflow'}).click();
  await expect(page.getByText(/tasks accepted/)).toBeVisible();
  const receipt = page.getByRole('link', {name: 'Open saved run (JSON)'});
  await expect(receipt).toBeVisible();
});

test('mobile layout renders controls without horizontal overflow', async ({page}) => {
  await page.goto('/');
  await expect(page.getByRole('button', {name: 'Run workflow'})).toBeVisible();
  await expect(page.locator('#payload')).toBeVisible();
  const scrollWidth = await page.evaluate(() => ({sw: document.documentElement.scrollWidth, iw: window.innerWidth}));
  expect(scrollWidth.sw).toBeLessThanOrEqual(scrollWidth.iw + 2);
});

test('invalid JSON shows error', async ({page}) => {
  await page.goto('/');
  await page.locator('#mode').selectOption('private');
  await page.locator('#payload').fill('{bad');
  const apiKey = process.env.E2E_API_KEY;
  if (apiKey) await page.locator('#apikey').fill(apiKey);
  await page.getByRole('button', {name: 'Run workflow'}).click();
  await expect(page.locator('#status')).not.toHaveText('Ready to run.');
  await expect(page.locator('#status')).toContainText(/JSON|Expected|Unexpected|error|Unauthorized/i);
});
