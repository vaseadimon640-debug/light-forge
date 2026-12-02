import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type BrowserContext, type Page, type Response } from 'playwright';
import sharp from 'sharp';

/**
 * Production scenarios on `next start`, end to end, as a designer would use the app:
 * MYLINE with a tabletop entered and reset, AI Visual Search to an ICBA02 RFQ PDF, and
 * reopening a saved project with its revisions. Every step runs in one browser tab.
 */
const baseUrl = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3210';
let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); });
after(async () => { await browser?.close(); });

async function newContext(): Promise<BrowserContext> {
  return browser.newContext({ baseURL: baseUrl, viewport: { width: 1440, height: 900 }, acceptDownloads: true, locale: 'ru-RU' });
}

function watch(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error' || message.type() === 'warning') {
    const text = message.text();
    // Chromium's own preload hint and three.js deprecation notices are not app errors.
    if (/was preloaded using link preload|THREE\.(Clock|WebGLShadowMap)|GPU stall|swiftshader/i.test(text)) return;
    errors.push(`${message.type()}: ${text}`);
  } });
  return errors;
}

async function openStep(page: Page, id: string) {
  await page.locator(`#lfw-step-${id}`).click();
  await page.locator(`#lfw-step-${id}[aria-current="step"]`).waitFor();
}

/** Issues the PDF from step 6 and checks the real HTTP response: 200, application/pdf, %PDF- header. */
async function issuePdfFromWizard(page: Page) {
  const responsePromise = page.waitForResponse(response => response.url().includes('/api/rfq/detailed?format=pdf'), { timeout: 60_000 });
  const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
  await page.getByRole('button', { name: /Сформировать и скачать/ }).click();
  const response: Response = await responsePromise;
  assert.equal(response.status(), 200, 'PDF request succeeds');
  assert.equal(response.headers()['content-type'], 'application/pdf');
  const body = await response.body();
  assert.equal(body.subarray(0, 5).toString('latin1'), '%PDF-', 'response is a real PDF');
  return (await downloadPromise).suggestedFilename();
}

test('MYLINE: ceiling 5750, unknown tabletop, tabletop 750 mm with exact millimetres, reset, 3D, PDF, same-tab handoff', async () => {
  const context = await newContext();
  try {
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto('/configure?example=myline');
    await page.waitForURL(/rfqProject=/, { timeout: 15_000 });
    const projectId = new URL(page.url()).searchParams.get('rfqProject')!;
    for (const step of ['dimensions', 'materials', 'lighting']) await openStep(page, step);

    await openStep(page, 'installation');
    await page.getByText('Потолок · 5750 мм').first().waitFor();
    await page.getByText('Высота столешницы не задана').first().waitFor();
    assert.equal(await page.getByText('Длина подвеса не зафиксирована').count(), 4, 'no suspension length without a tabletop');

    // Tabletop 750 mm: exact millimetres from GEOMETRY.md (attachment estimated from body height).
    const tabletop = page.locator('#lfw-tabletop-mm');
    await tabletop.fill('750');
    await tabletop.blur();
    for (const [floor, drop] of [[1650, 3400], [1700, 3350], [2000, 3200], [2250, 2950]])
      await page.getByText(`От пола: ${floor} мм · Вертикальный подвес: ${drop} мм`).first().waitFor({ timeout: 10_000 });
    assert.equal(await page.getByText('Длина подвеса не зафиксирована').count(), 0);
    assert.ok(await page.locator('.lfw-placement-calc--ok .lf-badge--estimated').count() >= 4, 'estimated attachment stays labelled');

    // Back to unknown: the honest warning returns and nothing is invented.
    await tabletop.fill('');
    await tabletop.blur();
    await page.getByText('Высота столешницы не задана').first().waitFor();
    assert.equal(await page.getByText('Длина подвеса не зафиксирована').count(), 4);

    await openStep(page, 'studio3d');
    await page.locator('canvas').first().waitFor({ state: 'visible', timeout: 20_000 });
    const filename = await issuePdfFromWizard(page);
    assert.match(filename, /^MYLINE-detailed-rfq-v\d+-en-zh\.pdf$/);

    // Same tab: Documents, then 3D Studio, with the same project.
    await page.getByRole('button', { name: 'Документы и ревизии' }).click();
    await page.waitForURL(new RegExp(`/documents\\?rfqProject=${projectId}`));
    await page.getByText(/История версий \(\d+\)/).first().waitFor();
    assert.equal(context.pages().length, 1);
    // The 3D Studio link in the Documents header carries the project (the sidebar link is generic).
    await page.locator('main').getByRole('link', { name: '3D Studio' }).first().click();
    await page.waitForURL(new RegExp(`/geometry\\?rfqProject=${projectId}`));
    await page.getByText('MYLINE', { exact: false }).first().waitFor();
    assert.equal(context.pages().length, 1, 'everything stayed in one tab');
    assert.deepEqual(errors, [], 'console is clean');
  } finally {
    await context.close();
  }
});

test('AI Visual Search: photo, crop, search MYLINE, compare, ICBA02 to RFQ, PDF — honest without a local index', async () => {
  const context = await newContext();
  try {
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto('/search');
    const photo = await sharp(Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="100%" height="100%" fill="#ece8df"/><circle cx="320" cy="250" r="140" fill="none" stroke="#b08a45" stroke-width="16"/><line x1="320" y1="0" x2="320" y2="110" stroke="#5a3d22" stroke-width="6"/></svg>',
    )).jpeg({ quality: 88 }).toBuffer();
    await page.locator('#vs-photo-input').setInputFiles({ name: 'myline-reference.jpg', mimeType: 'image/jpeg', buffer: photo });
    await page.getByText('Без локального индекса').first().waitFor({ timeout: 15_000 });

    // Select the luminaire: enable the crop frame and pull its corner inwards.
    await page.locator('#vs-crop-toggle').click();
    const frame = page.getByLabel('Рамка выделения светильника');
    await frame.waitFor();
    const box = await frame.boundingBox();
    assert.ok(box);
    await page.mouse.move(box.x + box.width - 3, box.y + box.height - 3);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, { steps: 6 });
    await page.mouse.up();
    const cropped = await frame.boundingBox();
    assert.ok(cropped && cropped.width < box.width - 10, `crop frame shrinks (${box.width} → ${cropped?.width})`);

    await page.locator('#vs-query-input').fill('MYLINE');
    await page.locator('#vs-search-submit').click();
    const card = page.locator('article.vs-card').filter({ hasText: 'ICBA02' }).first();
    try {
      await card.waitFor({ timeout: 20_000 });
    } catch (error) {
      if (process.env.E2E_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.E2E_SCREENSHOT_DIR}/search-failure.png`, fullPage: true });
      throw error;
    }
    await card.getByText('MYLINE').first().waitFor();
    await card.getByText('Original not verified', { exact: false }).first().waitFor();

    await card.getByRole('button', { name: /Сравнить/ }).click();
    await page.locator('#vs-topbar-compare-btn').click();
    await page.locator('#vs-comparison-studio').waitFor();

    await card.getByRole('button', { name: /ICBA02/ }).first().click();
    await card.getByRole('button', { name: 'Создать запрос фабрике (ICBA02)' }).click();
    await page.waitForURL(/\/configure\?rfqProject=/, { timeout: 20_000 });
    assert.equal(context.pages().length, 1);
    await openStep(page, 'dimensions');
    assert.equal(await page.locator('#lfw-dim-width').inputValue(), '900');
    await page.locator('label[for="lfw-dim-width"] .lf-prov--documentation').waitFor();

    await openStep(page, 'studio3d');
    const filename = await issuePdfFromWizard(page);
    assert.match(filename, /^ICBA02-detailed-rfq-v1-en-zh\.pdf$/);
    assert.deepEqual(errors, [], 'console is clean');
  } finally {
    await context.close();
  }
});

test('reopening: a saved project returns from /projects to /configure and /documents with its data and revisions', async () => {
  const context = await newContext();
  try {
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto('/configure?example=myline');
    await page.waitForURL(/rfqProject=/, { timeout: 15_000 });
    const projectId = new URL(page.url()).searchParams.get('rfqProject')!;
    await openStep(page, 'dimensions');
    await page.locator('#lfw-dim-depth').fill('62');
    await openStep(page, 'studio3d');
    await issuePdfFromWizard(page);

    await page.goto('/projects');
    const card = page.locator('.atelier-library-card').filter({ hasText: 'MYLINE' }).first();
    await card.getByRole('link', { name: 'Открыть', exact: true }).click();
    await page.waitForURL(new RegExp(`/configure\\?rfqProject=${projectId}`));
    await page.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
    await openStep(page, 'dimensions');
    assert.equal(await page.locator('#lfw-dim-depth').inputValue(), '62', 'edited value survived');

    await page.goto('/projects');
    await page.locator('.atelier-library-card').filter({ hasText: 'MYLINE' }).first().getByRole('link', { name: 'Документы' }).click();
    await page.waitForURL(new RegExp(`/documents\\?rfqProject=${projectId}`));
    await page.getByText('История версий (1)').first().waitFor({ timeout: 15_000 });
    await page.locator('[data-revision-num="1"]').first().waitFor();
    assert.deepEqual(errors, [], 'console is clean');
  } finally {
    await context.close();
  }
});
