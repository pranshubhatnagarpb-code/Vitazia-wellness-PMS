import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

// Adds a branded header band above the existing content of every page of a
// raw uploaded diet-plan PDF, without touching anything already on the
// page — each original page is embedded as-is and drawn into the bottom of
// a taller page, with the new header occupying the extra space above it.
// Page 1 gets the logo, a "Diet Plan for <client>" title, and a "Client
// Details" (KYC) box — the same fields shown in the AI-generated plan's
// Client Details box; every other page gets just the logo, so the brand
// mark follows the document through however many pages it has without
// repeating the title/KYC block on each one.
// Logo target size kept in lockstep with the `.header img` width used by the
// HTML-generated diet plan templates (dietPlanPdf.ts / PWA diet-plan.tsx),
// which is in CSS px (96/inch) — this file draws directly in PDF points
// (72/inch), so the shared size has to be converted or the logo here ends
// up physically bigger for the same number. The source logo is square, so
// that CSS px width doubles as a pt height once converted.
const HTML_LOGO_WIDTH_PX = 105;
const LOGO_TARGET_HEIGHT = HTML_LOGO_WIDTH_PX * (72 / 96);
const HEADER_HEIGHT = 130;
const KYC_BOX_HEIGHT = 110;
const MARGIN_X = 30;
const BRAND_COLOR = rgb(0x5a / 255, 0x7a / 255, 0x32 / 255);
const KYC_FILL = rgb(0xf0 / 255, 0xf7 / 255, 1);
const KYC_BORDER = rgb(0xb3 / 255, 0xd1 / 255, 1);
const KYC_HEADING_COLOR = rgb(0x1a / 255, 0x5f / 255, 0xb4 / 255);
const KYC_LABEL_COLOR = rgb(0x55 / 255, 0x55 / 255, 0x55 / 255);
const KYC_VALUE_COLOR = rgb(0x22 / 255, 0x22 / 255, 0x22 / 255);

export interface StampClientDetails {
  name: string;
  age?: number | string | null;
  gender?: string | null;
  height?: number | null;
  weight?: number | null;
  skinType?: string | null;
  hairType?: string | null;
  goal?: string | null;
  dietPreference?: string | null;
  date?: string | null;
}

export async function stampDietPlanPdfHeader(
  fileBytes: ArrayBuffer,
  clientDetails: StampClientDetails,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(fileBytes);
  const pageCount = pdfDoc.getPageCount();
  if (pageCount === 0) return pdfDoc.save();

  const logoBytes = await fetch('/vitazia-logo.jpg').then((r) => r.arrayBuffer());
  const logoImage = await pdfDoc.embedJpg(logoBytes);
  const logoScale = LOGO_TARGET_HEIGHT / logoImage.height;
  const logoW = logoImage.width * logoScale;
  const logoH = logoImage.height * logoScale;

  const titleFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const labelFont = titleFont;
  const valueFont = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const title = `Diet Plan for ${clientDetails.name || 'Client'}`;
  const titleSize = 16;
  const titleWidth = titleFont.widthOfTextAtSize(title, titleSize);

  const na = (v: string | null | undefined) => (v && v.trim() ? v : 'Not specified');
  const fields: { label: string; value: string }[] = [
    { label: 'Name:', value: clientDetails.name || 'Not specified' },
    { label: 'Age:', value: clientDetails.age != null && clientDetails.age !== '' ? `${clientDetails.age} years` : 'Not specified' },
    { label: 'Gender:', value: na(clientDetails.gender) },
    { label: 'Height/Weight:', value: `${clientDetails.height || '--'}cm / ${clientDetails.weight || '--'}kg` },
    { label: 'Skin Type:', value: na(clientDetails.skinType) },
    { label: 'Hair Type:', value: na(clientDetails.hairType) },
    { label: 'Goal:', value: na(clientDetails.goal) },
    { label: 'Diet Preference:', value: na(clientDetails.dietPreference) },
    { label: 'Date:', value: na(clientDetails.date) },
  ];

  for (let i = 0; i < pageCount; i++) {
    const originalPage = pdfDoc.getPage(i);
    const { width, height } = originalPage.getSize();
    const hasKyc = i === 0;
    const extraHeight = HEADER_HEIGHT + (hasKyc ? KYC_BOX_HEIGHT : 0);

    const embeddedPage = await pdfDoc.embedPage(originalPage);
    pdfDoc.removePage(i);
    const newPage = pdfDoc.insertPage(i, [width, height + extraHeight]);

    newPage.drawPage(embeddedPage, { x: 0, y: 0, width, height });

    // Logo/title band is always the very top of the page — headerBottom is
    // where it ends, with the KYC box (page 1 only) sitting directly below
    // it, and the original content below that. Previously the KYC box was
    // drawn above this band instead of below it.
    const pageTop = height + extraHeight;
    const headerBottom = pageTop - HEADER_HEIGHT;

    newPage.drawLine({
      start: { x: 0, y: headerBottom },
      end: { x: width, y: headerBottom },
      thickness: 1.5,
      color: BRAND_COLOR,
    });

    newPage.drawImage(logoImage, {
      x: (width - logoW) / 2,
      y: pageTop - logoH - 10,
      width: logoW,
      height: logoH,
    });

    if (hasKyc) {
      newPage.drawText(title, {
        x: Math.max(0, (width - titleWidth) / 2),
        y: headerBottom + 12,
        size: titleSize,
        font: titleFont,
        color: BRAND_COLOR,
      });

      // Client Details (KYC) box, directly below the logo/title band.
      const boxBottom = height;
      const boxTop = headerBottom;
      newPage.drawRectangle({
        x: MARGIN_X,
        y: boxBottom + 4,
        width: width - MARGIN_X * 2,
        height: KYC_BOX_HEIGHT - 8,
        color: KYC_FILL,
        borderColor: KYC_BORDER,
        borderWidth: 1,
      });

      const headingSize = 12;
      const headingBaseline = boxTop - 8 - headingSize;
      newPage.drawText('Client Details', {
        x: MARGIN_X + 12,
        y: headingBaseline,
        size: headingSize,
        font: titleFont,
        color: KYC_HEADING_COLOR,
      });

      const fieldSize = 9;
      const rowHeight = 22;
      const colWidth = (width - MARGIN_X * 2 - 20) / 3;
      let row0Baseline = headingBaseline - 18;
      fields.forEach((field, idx) => {
        const row = Math.floor(idx / 3);
        const col = idx % 3;
        const x = MARGIN_X + 12 + col * colWidth;
        const y = row0Baseline - row * rowHeight;
        newPage.drawText(field.label, { x, y, size: fieldSize, font: labelFont, color: KYC_LABEL_COLOR });
        const labelWidth = labelFont.widthOfTextAtSize(field.label, fieldSize);
        newPage.drawText(field.value, {
          x: x + labelWidth + 4,
          y,
          size: fieldSize,
          font: valueFont,
          color: KYC_VALUE_COLOR,
        });
      });
    }
  }

  return pdfDoc.save();
}
