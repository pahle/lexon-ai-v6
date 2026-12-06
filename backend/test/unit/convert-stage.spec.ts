import { describe, expect, test } from 'vitest';
import { Img2pdfImageConverter } from '../../src/modules/documents/pipeline/convert-stage.js';

const PNG_30 =
  'iVBORw0KGgoAAAANSUhEUgAAAB4AAAAYCAIAAABiC9roAAAAM0lEQVR4nGO8IyLHQBvARCNzGUaNxgCjYY0GRgMEDYwGCBoYDRA0MBogaGA0QNAADQMEANPhAT4/1uiDAAAAAElFTkSuQmCC';
const TIFF_TWO = process.env.LEXON_TEST_TIFF_TWO_BASE64;
const python = process.env.LEXON_TEST_IMG2PDF_PYTHON;
const runner = new URL('../../ocr-driver/img2pdf_convert.py', import.meta.url)
  .pathname;

describe('img2pdf conversion boundary', () => {
  test.skipIf(!python || !TIFF_TWO)(
    'converts PNG and multi-page TIFF without transcoding controls and records the 300-DPI fallback',
    async () => {
      const converter = new Img2pdfImageConverter({
        pythonPath: python!,
        runnerPath: runner,
        timeoutMs: 30000,
      });
      const png = await converter.convertImageToPdf({
        mediaType: 'image/png',
        plaintext: new Uint8Array(Buffer.from(PNG_30, 'base64')),
        defaultDpi: 300,
      });
      expect(Buffer.from(png.bytes).subarray(0, 5).toString()).toBe('%PDF-');
      expect(png.frames).toBe(1);
      expect(png.dpiFallbackUsed).toBe(true);
      expect(png.dpiDefault).toBe(300);
      const tiff = await converter.convertImageToPdf({
        mediaType: 'image/tiff',
        plaintext: new Uint8Array(Buffer.from(TIFF_TWO!, 'base64')),
        defaultDpi: 300,
      });
      expect(Buffer.from(tiff.bytes).subarray(0, 5).toString()).toBe('%PDF-');
      expect(tiff.frames).toBe(2);
      expect(tiff.dpiFallbackUsed).toBe(true);
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const task = pdfjs.getDocument({
        data: tiff.bytes.slice(),
        disableFontFace: true,
      });
      const document = await task.promise;
      expect(document.numPages).toBe(2);
      await task.destroy();
    },
    60000,
  );
});
