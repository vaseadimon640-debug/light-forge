import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createMyline } from '../../src/domain/myline.ts';
import { buildDetailedRfq } from '../../src/rfq/detailed.ts';
import { closePdfBrowser, renderRfqPdf } from '../../src/server/rfq-pdf.ts';
import { cjkFontPattern, inspectPdf } from './pdf-inspect.ts';

after(closePdfBrowser);

const myline = () => buildDetailedRfq({ project: createMyline(), revision: 1, issuedAt: '2026-12-02T00:00:00.000Z' });

test('bilingual MYLINE PDF embeds a font that actually carries the Chinese glyphs', async () => {
  const pdf = inspectPdf(await renderRfqPdf(myline(), [], 'en-zh'));
  assert.ok(pdf.isPdf, 'output is a PDF');
  assert.ok(pdf.pageCount >= 1, 'PDF has pages');
  assert.ok(pdf.embeddedFonts.length > 0, 'fonts are embedded, not referenced');
  assert.ok(
    pdf.embeddedFonts.some(name => cjkFontPattern.test(name)),
    `a CJK-capable font must be embedded; found: ${pdf.embeddedFonts.join(', ') || 'none'}`,
  );
  // The bundled Noto Sans SC must be used, not whatever CJK font the host happens to have installed.
  assert.ok(
    pdf.embeddedFonts.some(name => /NotoSansSC/i.test(name)),
    `the bundled Noto Sans SC must be embedded; found: ${pdf.embeddedFonts.join(', ')}`,
  );
  assert.ok(
    !pdf.embeddedFonts.some(name => /YaHei|PingFang|SimSun|SimHei|DengXian/i.test(name)),
    `no host system CJK font may be used; found: ${pdf.embeddedFonts.join(', ')}`,
  );
  // Chinese strings that the MYLINE RFQ always prints (title, unknown marker, component names).
  for (const phrase of ['待制造商确认', '大弧', '小弧'])
    for (const char of phrase) assert.ok(pdf.mappedText.includes(char), `glyph for “${char}” (${phrase}) is mapped in the PDF`);
  assert.ok(pdf.cjkCharacterCount >= 30, `expected a real Chinese text body, got ${pdf.cjkCharacterCount} distinct CJK glyphs`);
});

test('English-only PDF does not depend on CJK glyphs', async () => {
  const pdf = inspectPdf(await renderRfqPdf(myline(), [], 'en'));
  assert.ok(pdf.isPdf);
  assert.ok(pdf.embeddedFonts.length > 0);
  for (const char of 'Request for quotation') if (char !== ' ') assert.ok(pdf.mappedText.includes(char));
  // Guards the inspector itself: the English copy only carries Chinese from user-entered names
  // (“Large arc / 大弧”), so it must report far fewer CJK glyphs than the bilingual copy.
  const bilingual = inspectPdf(await renderRfqPdf(myline(), [], 'en-zh'));
  assert.ok(
    bilingual.cjkCharacterCount > pdf.cjkCharacterCount * 3,
    `bilingual ${bilingual.cjkCharacterCount} vs English ${pdf.cjkCharacterCount} CJK glyphs`,
  );
});
