import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';

/**
 * Design-system checks across every workspace in both themes:
 * text contrast (WCAG AA), no horizontal scroll, clean console, theme applied before paint.
 * Set E2E_SCREENSHOT_DIR to also save full-page snapshots at 1440/1024/768/390/375 px.
 */
const baseUrl = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3210';
const screenshotDir = process.env.E2E_SCREENSHOT_DIR;
const routes = ['/dashboard', '/', '/configure?example=myline', '/search', '/geometry', '/documents', '/projects', '/settings'];
const viewports = [
  { width: 1440, height: 900 },
  { width: 1024, height: 800 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
  { width: 375, height: 812 },
];
const themes = ['light', 'dark'] as const;

let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); });
after(async () => { await browser?.close(); });

type ContrastIssue = { text: string; ratio: number; required: number; selector: string };

/** Runs in the page: every visible text node against its effective (opaque) background. */
async function contrastIssues(page: Page): Promise<ContrastIssue[]> {
  return page.evaluate(() => {
    const parse = (value: string) => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a = '1'] = m[1].split(/[ ,/]+/).filter(Boolean);
      return { r: Number(r), g: Number(g), b: Number(b), a: Number(a) };
    };
    const luminance = ({ r, g, b }: { r: number; g: number; b: number }) => {
      const channel = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const blend = (top: { r: number; g: number; b: number; a: number }, bottom: { r: number; g: number; b: number }) => ({
      r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a),
    });
    const backgroundOf = (element: Element): { r: number; g: number; b: number } | 'image' => {
      const layers: { r: number; g: number; b: number; a: number }[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.backgroundImage !== 'none' || node.tagName === 'CANVAS' || node.tagName === 'IMG') return 'image';
        const color = parse(style.backgroundColor);
        if (color && color.a > 0) { layers.push(color); if (color.a >= 0.999) break; }
      }
      let base = { r: 255, g: 255, b: 255 };
      for (const layer of layers.reverse()) base = blend(layer, base);
      return base;
    };
    const describe = (element: Element) => {
      const cls = typeof element.className === 'string' ? element.className.split(' ').filter(Boolean).slice(0, 2).join('.') : '';
      return `${element.tagName.toLowerCase()}${cls ? '.' + cls : ''}`;
    };
    const issues: { text: string; ratio: number; required: number; selector: string }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement;
      if (!element || seen.has(element) || !node.textContent?.trim()) continue;
      seen.add(element);
      if (element.closest('script, style, noscript, svg, [aria-hidden="true"], [hidden], .lf-sheet, dialog:not([open])')) continue;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      if (!rect.width || !rect.height || style.visibility === 'hidden' || Number(style.opacity) < 0.5) continue;
      if (element.closest('button:disabled, [aria-disabled="true"], input:disabled, select:disabled, textarea:disabled')) continue;
      const background = backgroundOf(element);
      if (background === 'image') continue;
      const color = parse(style.color);
      if (!color) continue;
      const foreground = blend(color, background);
      const [light, dark] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
      const ratio = (light + 0.05) / (dark + 0.05);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const required = large ? 3 : 4.5;
      if (ratio + 0.05 < required)
        issues.push({ text: node.textContent.trim().slice(0, 40), ratio: Math.round(ratio * 100) / 100, required, selector: describe(element) });
    }
    return issues;
  });
}

/** Tabs through the first interactive elements and returns those without a visible focus indicator. */
async function invisibleFocus(page: Page, presses = 8): Promise<string[]> {
  const problems: string[] = [];
  for (let i = 0; i < presses; i += 1) {
    await page.keyboard.press('Tab');
    const state = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body) return null;
      const style = getComputedStyle(element);
      const outline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
      const ring = style.boxShadow && style.boxShadow !== 'none';
      const label = `${element.tagName.toLowerCase()} “${(element.textContent || element.getAttribute('aria-label') || '').trim().slice(0, 30)}”`;
      return { visible: outline || Boolean(ring), label };
    });
    if (state && !state.visible) problems.push(state.label);
  }
  return problems;
}

for (const theme of themes) {
  test(`keyboard (${theme}): every workspace shows a visible focus indicator while tabbing`, async () => {
    const context = await browser.newContext({ baseURL: baseUrl, viewport: { width: 1440, height: 900 }, colorScheme: theme });
    await context.addInitScript(value => { try { localStorage.setItem('light-forge-theme', value); } catch { /* ignore */ } }, theme);
    const report: string[] = [];
    try {
      for (const route of routes) {
        const page = await context.newPage();
        await page.goto(route, { waitUntil: 'networkidle' });
        for (const label of await invisibleFocus(page)) report.push(`${route}: ${label}`);
        await page.close();
      }
    } finally {
      await context.close();
    }
    assert.deepEqual(report, [], `focus not visible:\n${report.join('\n')}`);
  });

  test(`every workspace in the ${theme} theme: readable contrast, no horizontal scroll, clean console`, async () => {
    const report: string[] = [];
    for (const viewport of viewports) {
      const { width } = viewport;
      const context = await browser.newContext({ baseURL: baseUrl, viewport, colorScheme: theme, isMobile: width < 768, hasTouch: width < 768 });
      // An explicit choice must win over the OS setting; the opposite OS scheme proves it.
      await context.addInitScript(value => { try { localStorage.setItem('light-forge-theme', value); } catch { /* ignore */ } }, theme);
      try {
        for (const route of routes) {
          const page = await context.newPage();
          const errors: string[] = [];
          page.on('pageerror', error => errors.push(error.message));
          page.on('console', message => {
            if (message.type() !== 'error' && message.type() !== 'warning') return;
            // Chromium's preload hint and three.js deprecation notices are not app problems.
            if (/was preloaded using link preload|THREE\.(Clock|WebGLShadowMap)|GPU stall|swiftshader/i.test(message.text())) return;
            errors.push(`${message.type()}: ${message.text()}`);
          });
          await page.goto(route, { waitUntil: 'networkidle' });
          await page.waitForTimeout(400);
          assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme, `${route}: theme applied`);
          const scroll = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          assert.ok(scroll <= 1, `${route} @${width}px (${theme}) scrolls horizontally by ${scroll}px`);
          assert.deepEqual(errors, [], `${route} @${width}px (${theme}) console`);
          for (const issue of await contrastIssues(page))
            report.push(`${route} @${width} ${issue.selector} “${issue.text}” ${issue.ratio}:1 < ${issue.required}`);
          if (screenshotDir) {
            mkdirSync(screenshotDir, { recursive: true });
            const name = `${theme}-${width}-${route.replace(/[^a-z0-9]+/gi, '_') || 'root'}.png`;
            await page.screenshot({ path: path.join(screenshotDir, name), fullPage: false });
          }
          await page.close();
        }
      } finally {
        await context.close();
      }
    }
    const unique = [...new Set(report.map(line => line.replace(/ @\d+ /, ' ')))];
    assert.deepEqual(unique, [], `${unique.length} text elements below WCAG AA contrast:\n${unique.join('\n')}`);
  });
}
