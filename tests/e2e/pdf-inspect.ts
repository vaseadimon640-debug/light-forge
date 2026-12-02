import { inflateSync } from 'node:zlib';

/** Minimal PDF inspection without external dependencies: embedded fonts and ToUnicode coverage. */
export type PdfInspection = {
  isPdf: boolean;
  pageCount: number;
  /** Base font names without the 6-letter subset prefix, e.g. `MicrosoftYaHei`. */
  embeddedFonts: string[];
  /** Every Unicode character reachable through the ToUnicode CMaps of the document. */
  mappedText: string;
  cjkCharacterCount: number;
};

const isCjk = (code: number) =>
  (code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) || (code >= 0xf900 && code <= 0xfaff);

function streams(raw: string): string[] {
  const out: string[] = [];
  const pattern = /(?<!end)stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw))) {
    const start = match.index + match[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    const header = raw.slice(Math.max(0, match.index - 400), match.index);
    const body = Buffer.from(raw.slice(start, end), 'latin1');
    if (/\/FlateDecode/.test(header)) {
      try {
        out.push(inflateSync(body).toString('latin1'));
      } catch {
        // Trailing EOL bytes or non-zlib payloads (images) are skipped.
        try { out.push(inflateSync(body.subarray(0, body.length - 1)).toString('latin1')); } catch { /* binary */ }
      }
    } else {
      out.push(body.toString('latin1'));
    }
    pattern.lastIndex = end;
  }
  return out;
}

function utf16(hex: string): string {
  const bytes = Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex');
  let text = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) text += String.fromCharCode(bytes.readUInt16BE(i));
  return text;
}

function cmapText(cmap: string): string {
  let text = '';
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const pair of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) text += utf16(pair[2]);
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g)) {
      const low = parseInt(range[1], 16);
      const high = parseInt(range[2], 16);
      if (range[4] !== undefined) {
        const first = utf16(range[4]);
        const base = first.charCodeAt(first.length - 1);
        for (let code = 0; code <= Math.min(high - low, 4096); code++)
          text += first.slice(0, -1) + String.fromCharCode(base + code);
      } else {
        for (const item of (range[5] ?? '').matchAll(/<([0-9A-Fa-f]+)>/g)) text += utf16(item[1]);
      }
    }
  }
  return text;
}

export function inspectPdf(bytes: Uint8Array): PdfInspection {
  const raw = Buffer.from(bytes).toString('latin1');
  const parts = [raw, ...streams(raw)];
  const fonts = new Set<string>();
  let mappedText = '';
  let pageCount = 0;
  for (const part of parts) {
    for (const match of part.matchAll(/\/FontName\s*\/(?:[A-Z]{6}\+)?([^\s/<>[\]()]+)/g)) fonts.add(match[1]);
    pageCount += [...part.matchAll(/\/Type\s*\/Page(?![s\w])/g)].length;
    if (/begincmap/.test(part)) mappedText += cmapText(part);
  }
  let cjkCharacterCount = 0;
  for (const char of new Set(mappedText)) if (isCjk(char.charCodeAt(0))) cjkCharacterCount += 1;
  return {
    isPdf: raw.startsWith('%PDF-'),
    pageCount,
    embeddedFonts: [...fonts].sort(),
    mappedText,
    cjkCharacterCount,
  };
}

/** Font families able to render Simplified Chinese that the PDF may legitimately embed. */
export const cjkFontPattern = /YaHei|Noto.*(CJK|SC)|SourceHan|PingFang|SimSun|SimHei|DengXian|WenQuanYi|HeitiSC|STHeiti|Hiragino/i;
