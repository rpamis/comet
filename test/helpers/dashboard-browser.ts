import { expect, type Page } from '@playwright/test';

export async function selectDashboardLanguage(page: Page, language: string) {
  await page.locator('.comet-language-switch').click();
  const option = page.getByRole('menuitem', { name: language, exact: true });
  await option.click();
  await expect(option).toBeHidden();
}
