// Renders the app icons from SVG with Chromium (accurate SVG rendering) into public/.
// Usage: node scripts/render-icons.mjs
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const symbol = `
  <circle cx="32" cy="32" r="11" fill="#fff"/>
  <ellipse cx="32" cy="32" rx="24" ry="9" fill="none" stroke="#fff" stroke-width="4" transform="rotate(-28 32 32)" opacity=".85"/>
  <circle cx="51" cy="21.5" r="4" fill="#c7c8ff"/>`;
const fullBleed = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#5b5bd6"/><g transform="translate(32 32) scale(0.7) translate(-32 -32)">${symbol}</g></svg>`;
const rounded = await readFile(new URL('../public/favicon.svg', import.meta.url), 'utf8');

const jobs = [
  { svg: rounded, size: 192, out: 'icon-192.png' },
  { svg: rounded, size: 512, out: 'icon-512.png' },
  { svg: fullBleed, size: 512, out: 'icon-maskable-512.png' },
  { svg: fullBleed, size: 180, out: 'apple-touch-icon.png' },
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const job of jobs) {
  await page.setViewportSize({ width: job.size, height: job.size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${job.svg.replace('<svg ', `<svg width="${job.size}" height="${job.size}" `)}</body></html>`);
  await page.screenshot({ path: `public/${job.out}`, omitBackground: true, clip: { x: 0, y: 0, width: job.size, height: job.size } });
  console.log('wrote', job.out);
}
await browser.close();
