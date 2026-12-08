import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { findProjectRoot, launchBrowser } from './lib/browser-smoke';

const BASE_URL = process.env.BASE_URL || 'https://atilasos.github.io/crjm';
const OUTPUT_DIR = join(findProjectRoot(), 'docs', 'screenshots');

const TARGETS: ReadonlyArray<{ name: string; desc: string; path?: string; click?: string; height?: number; delay?: number }> = [
  { name: 'homepage', desc: 'Homepage with game selection', delay: 1000 },
  { name: 'gatos-caes', desc: 'Gatos & Cães game board', path: '/#/gatos-caes' },
  { name: 'dominorio', desc: 'Dominório game board', click: 'text="Dominório"' },
  { name: 'quelhas', desc: 'Quelhas game board (MISÈRE)', click: 'text="Quelhas"' },
  { name: 'produto', desc: 'Produto hexagonal game board', click: 'text="Produto"' },
  { name: 'atari-go', desc: 'Atari Go game board', click: 'text="Atari Go"' },
  { name: 'nex', desc: 'Nex connection game board', path: '/#/nex' },
  { name: 'campeonato', desc: 'Tournament mode interface', click: 'text=/Modo Campeonato/i', height: 800 },
];

async function captureScreenshots() {
  console.log(`\nCapturing screenshots from: ${BASE_URL}\nOutput directory: ${OUTPUT_DIR}\n`);
  await mkdir(OUTPUT_DIR, { recursive: true });
  const browser = await launchBrowser('capture-screenshots');
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, locale: 'pt-PT' })).newPage();
  let ok = 0, fail = 0;
  for (const cfg of TARGETS) {
    try {
      console.log(`Capturing: ${cfg.name} (${cfg.desc})...`);
      await page.setViewportSize({ width: 1280, height: cfg.height ?? 900 });
      await page.goto(`${BASE_URL}${cfg.path ?? ''}`, { waitUntil: 'networkidle' });
      if (cfg.click) await page.click(cfg.click);
      await page.waitForTimeout(cfg.delay ?? 1000);
      await page.screenshot({ path: join(OUTPUT_DIR, `${cfg.name}.png`), fullPage: false });
      console.log(`  ✓ Saved: ${cfg.name}.png`);
      ok++;
    } catch (error) {
      console.error(`  ✗ Failed: ${cfg.name}\n    ${error instanceof Error ? error.message : error}`);
      fail++;
    }
  }
  await browser.close();
  console.log(`\nDone! ${ok} captured, ${fail} failed.\nScreenshots saved to: ${OUTPUT_DIR}`);
  if (fail > 0) process.exit(1);
}

captureScreenshots().catch(e => { console.error('Fatal error:', e); process.exit(1); });
