import { expect, type Page } from '@playwright/test';
/** 한 화면을 나눈 구역 단추를 누른다. 숨긴 구역은 남아 있어도 보이지 않으므로 조작 전에 사용자처럼 먼저 연다. */
export async function showPane(page: Page, label: '방법론 작업' | '도구·환경 작업' | '설정 구역', name: string) {
  const tab = page.getByRole('group', { name: label, exact: true }).getByRole('button', { name, exact: true });
  await tab.click(); await expect(tab).toHaveAttribute('aria-pressed', 'true');
}
