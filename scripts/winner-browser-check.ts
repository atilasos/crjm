import type { Page } from 'playwright';

export async function checkWinnerAnnouncement(page: Page, message: string, t: (text: string) => string = x => x): Promise<void> {
  const dialog = page.getByRole('dialog');
  await dialog.getByText(message, { exact: true }).waitFor();
  const replay = dialog.getByRole('button', { name: t('Jogar Novamente'), exact: true });
  if (!await replay.evaluate(b => b === document.activeElement)) throw new Error('Winner announcement did not focus the replay button');
  await dialog.getByRole('button', { name: t('Fechar'), exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
}
