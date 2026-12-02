import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

// Adds a branded header band (clinic logo + "Diet Plan for <client>" title)
// above the existing content of a raw uploaded diet-plan PDF, without
// touching anything already on the page — the original page 1 is embedded
// as-is and drawn into the bottom of a taller page, with the new header
// occupying the extra space above it. Pages after the first are untouched.
const HEADER_HEIGHT = 110;
const BRAND_COLOR = rgb(0x5a / 255, 0x7a / 255, 0x32 / 255);

export async function stampDietPlanPdfHeader(fileBytes: ArrayBuffer, clientName: string): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(fileBytes);
  if (pdfDoc.getPageCount() === 0) return pdfDoc.save();

  const logoBytes = await fetch('/vitazia-logo.jpg').then((r) => r.arrayBuffer());

  const originalFirstPage = pdfDoc.getPage(0);
  const { width, height } = originalFirstPage.getSize();

  const embeddedFirstPage = await pdfDoc.embedPage(originalFirstPage);
  pdfDoc.removePage(0);
  const newFirstPage = pdfDoc.insertPage(0, [width, height + HEADER_HEIGHT]);

  newFirstPage.drawPage(embeddedFirstPage, { x: 0, y: 0, width, height });

  const logoImage = await pdfDoc.embedJpg(logoBytes);
  const logoTargetHeight = 46;
  const logoScale = logoTargetHeight / logoImage.height;
  const logoW = logoImage.width * logoScale;
  const logoH = logoImage.height * logoScale;

  const titleFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const title = `Diet Plan for ${clientName || 'Client'}`;
  const titleSize = 16;
  const titleWidth = titleFont.widthOfTextAtSize(title, titleSize);

  newFirstPage.drawLine({
    start: { x: 0, y: height + 4 },
    end: { x: width, y: height + 4 },
    thickness: 1.5,
    color: BRAND_COLOR,
  });

  newFirstPage.drawImage(logoImage, {
    x: (width - logoW) / 2,
    y: height + HEADER_HEIGHT - logoH - 10,
    width: logoW,
    height: logoH,
  });

  newFirstPage.drawText(title, {
    x: Math.max(0, (width - titleWidth) / 2),
    y: height + 12,
    size: titleSize,
    font: titleFont,
    color: BRAND_COLOR,
  });

  return pdfDoc.save();
}
