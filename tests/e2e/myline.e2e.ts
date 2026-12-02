import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { cjkFontPattern, inspectPdf } from './pdf-inspect.ts';

/**
 * End-to-end MYLINE scenario against a running production build (see scripts/e2e.ts):
 * 4 arcs, ceiling 5750 mm, tabletop unknown, 3D preview on desktop and phone,
 * bilingual EN/中文 Detailed RFQ PDF, and reopening the saved project.
 */
const baseUrl = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3210';
const routes = ['/dashboard', '/', '/configure', '/search', '/geometry', '/documents', '/projects', '/settings'];
const desktop = { width: 1440, height: 900 };
const phone = { width: 375, height: 812 };

let browser: Browser;
before(async () => { browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); });
after(async () => { await browser?.close(); });

/** Collects uncaught page errors and console errors so every test can assert a clean console. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  return errors;
}

async function newContext(viewport: { width: number; height: number }, mobile = false): Promise<BrowserContext> {
  return browser.newContext({
    baseURL: baseUrl,
    viewport,
    acceptDownloads: true,
    locale: 'ru-RU',
    ...(mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
}

async function loadMyline(page: Page) {
  await page.goto('/configure');
  await page.getByRole('button', { name: /Загрузить тестовый проект MYLINE/ }).click();
  await page.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
}

async function openStep(page: Page, id: 'upload' | 'dimensions' | 'materials' | 'lighting' | 'installation' | 'studio3d') {
  await page.locator(`#lfw-step-${id}`).click();
  await page.locator(`#lfw-step-${id}[aria-current="step"]`).waitFor();
}

/** Waits until the WebGL canvas has actually drawn something besides a flat background. */
async function assertSceneRendered(page: Page) {
  const canvas = page.locator('canvas').first();
  await canvas.waitFor({ state: 'visible', timeout: 20_000 });
  const box = await canvas.boundingBox();
  assert.ok(box && box.width > 200 && box.height > 150, `3D canvas has a usable size (${box?.width}×${box?.height})`);
  await canvas.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const source = document.querySelector('canvas');
    if (!source || !source.width || !source.height) return false;
    const probe = document.createElement('canvas');
    probe.width = 64; probe.height = 64;
    const context = probe.getContext('2d');
    if (!context) return false;
    context.drawImage(source, 0, 0, 64, 64);
    const { data } = context.getImageData(0, 0, 64, 64);
    const colours = new Set<number>();
    for (let i = 0; i < data.length; i += 4) colours.add((data[i] >> 3) << 10 | (data[i + 1] >> 3) << 5 | data[i + 2] >> 3);
    return colours.size > 12;
  }, undefined, { timeout: 20_000 });
}

async function assertNoHorizontalScroll(page: Page, label: string) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  assert.ok(scroll <= client + 1, `${label}: page scrolls horizontally (${scroll} > ${client})`);
}

/** Extracts the JSON `input` field from the multipart body the UI sends to the RFQ API. */
function multipartInput(body: Buffer): unknown {
  const text = body.toString('utf8');
  const match = /name="input"\r\n(?:[^\r\n]*\r\n)*\r\n([\s\S]*?)\r\n--/.exec(text);
  assert.ok(match, 'RFQ request carries the project snapshot in the `input` field');
  return JSON.parse(match[1]);
}

test('every workspace loads without errors or horizontal scroll on desktop and phone', async () => {
  for (const [viewport, mobile] of [[desktop, false], [phone, true]] as const) {
    const context = await newContext(viewport, mobile);
    try {
      for (const route of routes) {
        const page = await context.newPage();
        const errors = watchErrors(page);
        const response = await page.goto(route, { waitUntil: 'networkidle' });
        assert.equal(response?.status(), 200, `${route} responds 200`);
        await page.locator('main').first().waitFor();
        await assertNoHorizontalScroll(page, `${route} @${viewport.width}px`);
        assert.deepEqual(errors, [], `${route} @${viewport.width}px console is clean`);
        await page.close();
      }
    } finally {
      await context.close();
    }
  }
});

test('MYLINE: 4 arcs, unknown tabletop, desktop 3D, bilingual PDF and reopening', async () => {
  const context = await newContext(desktop);
  try {
    const page = await context.newPage();
    const errors = watchErrors(page);
    await loadMyline(page);

    // Dimensions: two arc components, two of each.
    await openStep(page, 'dimensions');
    await page.getByText('Large arc / 大弧 ×2').first().waitFor();
    await page.getByText('Small arc / 小弧 ×2').first().waitFor();

    // Materials: Solid Brass and Genuine Leather stay separate materials; Strict Materials present.
    await openStep(page, 'materials');
    await page.getByText('NO MATERIAL SUBSTITUTIONS', { exact: false }).first().waitFor();

    // Installation: ceiling 5750 mm, four placements, tabletop unknown, no invented suspension length.
    await openStep(page, 'installation');
    await page.getByText('Высота столешницы не задана').first().waitFor();
    const main = page.locator('main');
    for (const [index, height] of ['900', '950', '1250', '1500'].entries())
      await main.getByText(`#${index + 1} · ${height}`).first().waitFor();
    assert.equal(await page.getByText('Длина подвеса не зафиксирована').count(), 4, 'all four suspensions stay unresolved');
    assert.equal(await page.getByText('Потолок · 5750 мм').count(), 1, 'ceiling 5750 mm on the elevation diagram');

    // 3D and RFQ.
    await openStep(page, 'studio3d');
    await page.getByText('Элементов в сцене:', { exact: false }).first().waitFor();
    assert.match(await page.locator('main').innerText(), /Элементов в сцене:\s*4/);
    await assertSceneRendered(page);

    let rfqBody: Buffer | null = null;
    await page.route('**/api/rfq/detailed**', async route => {
      rfqBody = route.request().postDataBuffer();
      await route.continue();
    });
    const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: /Сформировать и скачать/ }).click();
    const download = await downloadPromise;
    assert.match(download.suggestedFilename(), /^MYLINE-detailed-rfq-v\d+-en-zh\.pdf$/);
    const pdf = inspectPdf(await readFile(await download.path()));
    assert.ok(pdf.isPdf, 'download is a PDF');
    assert.ok(pdf.embeddedFonts.some(name => cjkFontPattern.test(name)), `CJK font embedded (${pdf.embeddedFonts.join(', ')})`);
    assert.ok(pdf.cjkCharacterCount >= 30, `Chinese body text present (${pdf.cjkCharacterCount} glyphs)`);
    await page.getByText('PDF сформирован', { exact: false }).first().waitFor();

    // The same snapshot rendered as text: what the factory reads.
    assert.ok(rfqBody, 'PDF request was captured');
    const input = multipartInput(rfqBody) as { project: { photos: unknown[] } };
    const textResponse = await context.request.post('/api/rfq/detailed?format=text&lang=en-zh', { data: input });
    assert.equal(textResponse.status(), 200);
    const { text } = await textResponse.json() as { text: string };
    assert.match(text, /5750/, 'ceiling height is in the RFQ');
    for (const height of ['900', '950', '1250', '1500']) assert.match(text, new RegExp(`\\b${height}\\b`), `placement ${height} mm is in the RFQ`);
    const tabletopLine = text.split('\n').find(line => /Tabletop/i.test(line));
    assert.ok(tabletopLine, 'tabletop row is present');
    assert.match(tabletopLine, /To be confirmed/i, `tabletop stays unknown: “${tabletopLine}”`);
    assert.doesNotMatch(text, /cut length[^\n]*\d+\s*mm/i, 'no suspension cut length is invented without a tabletop level');
    assert.match(text, /Solid brass/i);
    assert.match(text, /leather/i);
    assert.match(text, /NO MATERIAL SUBSTITUTIONS|substitut/i);
    assert.match(text, /待制造商确认/);

    // Reopen the saved project in a fresh page from the navigation link.
    const href = await page.locator('a[href*="rfqProject="]').first().getAttribute('href');
    assert.ok(href, 'navigation offers the last project');
    const reopened = await context.newPage();
    const reopenErrors = watchErrors(reopened);
    await reopened.goto(href);
    await reopened.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
    assert.match(await reopened.locator('.lfw-shell, main').first().innerText(), /MYLINE/);
    await openStep(reopened, 'installation');
    await reopened.getByText('Потолок · 5750 мм').first().waitFor();
    await reopened.getByText('Высота столешницы не задана').first().waitFor();

    assert.deepEqual([...errors, ...reopenErrors], [], 'console is clean through the scenario');
  } finally {
    await context.close();
  }
});

test('MYLINE: “Edit in 3D Studio” opens an unsaved draft and never links the estimated preview to the RFQ', async () => {
  const context = await newContext(desktop);
  try {
    const page = await context.newPage();
    const errors = watchErrors(page);
    await loadMyline(page);
    await openStep(page, 'studio3d');
    await page.getByRole('button', { name: /Редактировать в 3D Studio/ }).click();
    await page.waitForURL(/\/geometry\?rfqProject=/);
    const projectId = new URL(page.url()).searchParams.get('rfqProject');
    assert.ok(projectId);
    await page.getByText('Черновик 3D по проекту «MYLINE»', { exact: false }).first().waitFor({ timeout: 15_000 });
    await assertSceneRendered(page);

    // Nothing was stored for this project, so the wizard still shows the estimated preview.
    const stored = await page.evaluate(async id => new Promise<number>(async (resolve, reject) => {
      // Never create the database from the test: an empty v1 database would break the app's upgrade.
      if (!(await indexedDB.databases()).some(db => db.name === 'light-forge-geometry')) { resolve(0); return; }
      const open = indexedDB.open('light-forge-geometry');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const names = [...db.objectStoreNames];
        if (!names.length) { db.close(); resolve(0); return; }
        const request = db.transaction(names[0], 'readonly').objectStore(names[0]).getAll();
        request.onsuccess = () => {
          db.close();
          resolve((request.result as { composition?: { projectId?: string } }[])
            .filter(item => item.composition?.projectId === id).length);
        };
        request.onerror = () => { db.close(); reject(request.error); };
      };
    }), projectId);
    assert.equal(stored, 0, 'the estimated preview is not saved as a linked composition');

    await page.goto(`/configure?rfqProject=${encodeURIComponent(projectId)}`);
    await page.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
    await openStep(page, 'studio3d');
    await page.getByText('Предпросмотр по параметрам проекта · оценочно').first().waitFor();

    let rfqBody: Buffer | null = null;
    await page.route('**/api/rfq/detailed**', async route => { rfqBody = route.request().postDataBuffer(); await route.continue(); });
    const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: /Сформировать и скачать/ }).click();
    await downloadPromise;
    assert.ok(rfqBody);
    const input = multipartInput(rfqBody) as { composition?: unknown };
    assert.equal(input.composition, undefined, 'no composition is sent with the RFQ');
    assert.deepEqual(errors, [], 'console is clean');
  } finally {
    await context.close();
  }
});

test('wizard reliability: id in URL survives reload, last edit survives leaving, two tabs never overwrite each other', async () => {
  const context = await newContext(desktop);
  try {
    const page = await context.newPage();
    const errors = watchErrors(page);
    await loadMyline(page);
    await page.waitForURL(/\/configure\?rfqProject=/);
    const url = page.url();

    // Reload reopens the same project instead of an empty draft.
    await page.reload();
    await page.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
    await openStep(page, 'dimensions');
    const name = page.getByLabel('Название проекта / модели');
    assert.equal(await name.inputValue(), 'MYLINE');

    // An edit followed immediately by leaving the wizard is not lost.
    await name.fill('MYLINE last edit');
    await page.locator('a[href="/projects"]').first().click();
    await page.waitForURL(/\/projects/);
    // The library lists the edited name: the change was saved while leaving the wizard.
    await page.getByText('MYLINE last edit').first().waitFor({ timeout: 15_000 });
    await page.goto(url);
    await page.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
    await openStep(page, 'dimensions');
    assert.equal(await page.getByLabel('Название проекта / модели').inputValue(), 'MYLINE last edit');

    // Two tabs: the later, stale tab is stopped instead of overwriting the other tab's save.
    const other = await context.newPage();
    await other.goto(url);
    await other.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
    await page.getByLabel('Название проекта / модели').fill('Saved in tab A');
    await page.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
    await openStep(other, 'dimensions');
    await other.getByLabel('Название проекта / модели').fill('Stale tab B');
    await other.getByText('Изменён в другой вкладке').first().waitFor({ timeout: 15_000 });
    await other.getByRole('button', { name: 'Открыть сохранённую версию' }).click();
    await other.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
    await openStep(other, 'dimensions');
    assert.equal(await other.getByLabel('Название проекта / модели').inputValue(), 'Saved in tab A');

    // The EN/中文 and the English copy of the same content share one revision number.
    await openStep(page, 'studio3d');
    const filenames: string[] = [];
    for (const language of ['EN + 中文', 'EN']) {
      await page.getByRole('button', { name: language, exact: true }).click();
      const download = page.waitForEvent('download', { timeout: 60_000 });
      await page.getByRole('button', { name: /Сформировать и скачать/ }).click();
      filenames.push((await download).suggestedFilename());
    }
    const revisions = filenames.map(item => /-v(\d+)-/.exec(item)?.[1]);
    assert.ok(revisions[0], `revision in ${filenames[0]}`);
    assert.equal(revisions[1], revisions[0], `same content keeps one revision: ${filenames.join(', ')}`);
    assert.deepEqual(errors, [], 'console is clean');
  } finally {
    await context.close();
  }
});

test('one editor: dashboard, library and examples open the configurator in the same tab', async () => {
  const context = await newContext(desktop);
  try {
    const page = await context.newPage();
    const errors = watchErrors(page);

    // The MYLINE example from the dashboard opens in the configurator and becomes a saved project.
    await page.goto('/dashboard');
    await page.getByRole('link', { name: 'MYLINE · пример запроса' }).click();
    await page.waitForURL(/\/configure\?rfqProject=/, { timeout: 15_000 });
    assert.equal(context.pages().length, 1, 'no new tab was opened');
    await page.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });
    const projectId = new URL(page.url()).searchParams.get('rfqProject');

    // “Открыть” in the library leads to the same editor.
    await page.goto('/projects');
    await page.getByRole('link', { name: 'Открыть', exact: true }).first().click();
    await page.waitForURL(new RegExp(`/configure\\?rfqProject=${projectId}`));
    await page.getByText('Сохранено', { exact: true }).first().waitFor({ timeout: 15_000 });

    // “Новый проект” starts an empty draft in the configurator.
    await page.goto('/dashboard');
    await page.locator('main').getByRole('link', { name: 'Новый проект' }).click();
    await page.waitForURL(/\/configure\?new=1/);
    await page.getByRole('heading', { name: 'Начните с фотографии светильника' }).waitFor();
    assert.equal(context.pages().length, 1, 'still one tab');
    assert.deepEqual(errors, [], 'console is clean');
  } finally {
    await context.close();
  }
});

test('MYLINE on a 375 px phone: wizard fits the screen and the 3D preview renders', async () => {
  const context = await newContext(phone, true);
  try {
    const page = await context.newPage();
    const errors = watchErrors(page);
    await loadMyline(page);
    for (const step of ['dimensions', 'materials', 'lighting', 'installation', 'studio3d'] as const) {
      await openStep(page, step);
      await assertNoHorizontalScroll(page, `step ${step} @375px`);
    }
    await assertSceneRendered(page);
    assert.deepEqual(errors, [], 'console is clean on the phone');
  } finally {
    await context.close();
  }
});
