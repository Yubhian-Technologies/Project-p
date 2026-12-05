import { jsPDF } from "jspdf";
import type { ReportSection } from "../types/report";
import type { CampusMonthlyAnalytics, MonthlySessionData } from "./monthlyReportData";
import { createMonthlyReportPhotoRows, loadMonthlyReportLogo } from "./monthlyReportImages";

export interface MonthlyReportHeaderInfo {
  monthLabel: string; // "AUGUST 2026"
  nextMonthLabel: string; // "September 2026"
  preparedByName: string;
  roleTitle: string;
  institutionName: string;
}

export interface MonthlyReportInput {
  header: MonthlyReportHeaderInfo;
  sections: ReportSection[];
  goals: string[];
  sessionData: MonthlySessionData;
  photos: File[];
  campusAnalytics?: CampusMonthlyAnalytics;
}

function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// Page layout. Everything below is measured in points (A4 = 595 × 842) and sized
// for comfortable reading; the content flows onto as many pages as it needs.
const MARGIN = 56;
const TOP_MARGIN = 56;
const BOTTOM_MARGIN = 56;
const BODY_SIZE = 11;
const LINE_HEIGHT = 16;
const ITEM_GAP = 8;
const BULLET_INDENT = 20;
const TABLE_ROW_HEIGHT = 28;
const HEADING_GAP_BEFORE = 22;
const HEADING_SIZE = 14;
/** Room a heading needs above its content: its own height plus the gap around it. */
const HEADING_BLOCK = HEADING_SIZE + HEADING_GAP_BEFORE + 10;

export async function generateMonthlyReportPdf(input: MonthlyReportInput): Promise<Blob> {
  const { header, sections, goals, sessionData, photos, campusAnalytics } = input;
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - MARGIN * 2;

  const logo = await loadMonthlyReportLogo();
  const logoDataUrl = await fileToDataUrl(logo);
  const logoWidth = 90;
  const logoHeight = logoWidth * (379 / 447);
  doc.addImage(logoDataUrl, "JPEG", (pageWidth - logoWidth) / 2, 36, logoWidth, logoHeight);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.6);
  doc.line(MARGIN, 128, pageWidth - MARGIN, 128);
  let y = 160;

  /** Starts a new page when `needed` points won't fit below the cursor.
      Returns true when it did, so callers can skip space meant for mid-page. */
  function ensureSpace(needed: number): boolean {
    if (y + needed > pageHeight - BOTTOM_MARGIN) {
      doc.addPage();
      y = TOP_MARGIN;
      return true;
    }
    return false;
  }

  /** A section heading, kept together with the lines that follow it. Pass
      `onFreshPage` when the caller has just started a page, so no gap is added above. */
  function heading(text: string, onFreshPage = false) {
    const freshPage = onFreshPage || ensureSpace(HEADING_SIZE + 60);
    if (!freshPage) y += HEADING_GAP_BEFORE;
    doc.setFontSize(HEADING_SIZE).setFont("helvetica", "bold").text(text, MARGIN, y);
    y += HEADING_SIZE + 10;
    doc.setFontSize(BODY_SIZE).setFont("helvetica", "normal");
  }

  /** Body text, wrapped to the width and paginated line by line, so a long
      paragraph carries over to the next page instead of running off the bottom.
      With a marker (a bullet or a number) wrapped lines hang under the text. */
  function paragraph(text: string, marker?: string) {
    const indent = marker ? BULLET_INDENT : 0;
    const lines = doc.splitTextToSize(text, contentWidth - indent) as string[];
    doc.setFontSize(BODY_SIZE).setFont("helvetica", "normal");
    lines.forEach((line, index) => {
      // Never strand one line alone: keep the first two lines together at the
      // bottom of a page, and the last two together at the top of the next.
      const keepWithNext = lines.length > 1 && (index === 0 || index === lines.length - 2);
      ensureSpace(keepWithNext ? LINE_HEIGHT * 2 : LINE_HEIGHT);
      if (marker && index === 0) doc.text(marker, MARGIN + 4, y);
      doc.text(line, MARGIN + indent, y);
      y += LINE_HEIGHT;
    });
    y += ITEM_GAP;
  }

  /** A two-column table with a shaded header row; kept on one page. */
  function table(title: string, headers: [string, string], rows: [string, string][], boldLastRow: boolean) {
    const tableHeight = TABLE_ROW_HEIGHT * (rows.length + 1);
    const freshPage = ensureSpace(HEADING_BLOCK + tableHeight);
    heading(title, freshPage);
    const tableY = y - 4;
    // The number column is as wide as its heading needs (e.g. "Number of Sessions").
    doc.setFontSize(BODY_SIZE).setFont("helvetica", "bold");
    const valueColumnWidth = Math.max(contentWidth * 0.2, doc.getTextWidth(headers[1]) + 28);
    const labelColumnWidth = contentWidth - valueColumnWidth;

    doc.setFillColor(248, 250, 252);
    doc.rect(MARGIN, tableY, contentWidth, TABLE_ROW_HEIGHT, "F");
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.6);
    doc.rect(MARGIN, tableY, contentWidth, tableHeight, "S");
    doc.line(MARGIN + labelColumnWidth, tableY, MARGIN + labelColumnWidth, tableY + tableHeight);
    for (let rowIndex = 1; rowIndex <= rows.length; rowIndex += 1) {
      doc.line(MARGIN, tableY + TABLE_ROW_HEIGHT * rowIndex, MARGIN + contentWidth, tableY + TABLE_ROW_HEIGHT * rowIndex);
    }

    const textOffset = TABLE_ROW_HEIGHT / 2 + 4;
    doc.setFontSize(BODY_SIZE).setFont("helvetica", "bold");
    doc.text(headers[0], MARGIN + 10, tableY + textOffset);
    doc.text(headers[1], MARGIN + labelColumnWidth + 10, tableY + textOffset);
    rows.forEach(([label, value], rowIndex) => {
      const rowY = tableY + TABLE_ROW_HEIGHT * (rowIndex + 1) + textOffset;
      doc.setFont("helvetica", boldLastRow && rowIndex === rows.length - 1 ? "bold" : "normal");
      doc.text(label, MARGIN + 10, rowY);
      doc.text(value, MARGIN + labelColumnWidth + 10, rowY);
    });
    doc.setFont("helvetica", "normal");
    y = tableY + tableHeight + 20;
  }

  doc.setFontSize(20).setFont("helvetica", "bold").text(`MONTHLY REPORT – ${header.monthLabel}`, MARGIN, y);
  y += 12;

  if (campusAnalytics) {
    table(
      "Sessions and Activity",
      ["Activity", "Count"],
      [
        ["Individual counselling sessions", String(campusAnalytics.individualSessions)],
        ["Follow-up sessions", String(campusAnalytics.followUpSessions)],
        ["Crisis SOS cases", String(campusAnalytics.crisisSosCases)],
        ["Events & programs", String(campusAnalytics.eventsAndPrograms)],
        ["Group sessions", String(campusAnalytics.groupSessions)],
        ["Total sessions (including SOS)", String(campusAnalytics.totalSessions)],
      ],
      true,
    );
  }

  for (const section of sections) {
    if (!section.heading.trim() && section.items.every((it) => !it.details.trim())) continue;
    heading(section.heading || "Untitled Section");
    for (const item of section.items) {
      if (!item.details.trim() && !item.title.trim()) continue;
      paragraph(item.title.trim() ? `${item.title.trim()}: ${item.details.trim()}` : item.details.trim(), "•");
    }
  }

  if (!campusAnalytics) {
    table(
      "Sessions and Activity",
      ["Week", "Number of Sessions"],
      [
        ...sessionData.weeks.map((week) => [`${week.dateRangeLabel} (${week.label})`, String(week.sessions)] as [string, string]),
        ["Total", String(sessionData.total)],
      ],
      true,
    );
  }

  const filledGoals = goals.map((goal) => goal.trim()).filter(Boolean);
  if (filledGoals.length > 0) {
    heading(`Goals for the Upcoming Month – ${header.nextMonthLabel}`);
    filledGoals.forEach((goal, i) => paragraph(goal, `${i + 1}.`));
  }

  const preparedBy = campusAnalytics
    ? [
        `Prepared by: ${header.preparedByName}`,
        "Department: Vishnu Wellness Centre",
        `Campus: ${header.institutionName}`,
      ]
    : [
        `Prepared by: ${header.preparedByName}`,
        "Department: Vishnu Wellness Centre",
        `Role: ${header.roleTitle || "Wellness Counsellor"}`,
        `Institution: ${header.institutionName}`,
      ];
  // Keep the sign-off together on one page, with a clear gap above it.
  const preparedByHeight = 28 + preparedBy.length * 18;
  if (!ensureSpace(preparedByHeight)) y += 20;
  doc.setFontSize(BODY_SIZE).setFont("helvetica", "normal");
  for (const line of preparedBy) {
    doc.text(line, MARGIN, y);
    y += 18;
  }

  if (photos.length > 0) {
    const photoRows = await createMonthlyReportPhotoRows(photos);
    const rowGap = 18;
    const rowHeight = (pageHeight - MARGIN * 2 - rowGap) / 2;

    for (let pageStart = 0; pageStart < photoRows.length; pageStart += 2) {
      doc.addPage();
      const rowsOnPage = photoRows.slice(pageStart, pageStart + 2);

      for (const [rowIndex, row] of rowsOnPage.entries()) {
        const rowY = MARGIN + rowIndex * (rowHeight + rowGap);
        const isPairedPortrait = row.orientation === "portrait" && row.photos.length === 2;
        const tileWidth = isPairedPortrait ? (contentWidth - rowGap) / 2 : contentWidth;
        const startX = isPairedPortrait ? MARGIN : row.orientation === "portrait"
          ? MARGIN + (contentWidth - tileWidth) / 2
          : MARGIN;

        for (const [photoIndex, photo] of row.photos.entries()) {
          const dataUrl = await fileToDataUrl(photo.file);
          const imgProps = doc.getImageProperties(dataUrl);
          const boxX = startX + (isPairedPortrait ? photoIndex * (tileWidth + rowGap) : 0);
          const scale = Math.min(tileWidth / imgProps.width, rowHeight / imgProps.height, 1);
          const imageWidth = imgProps.width * scale;
          const imageHeight = imgProps.height * scale;
          doc.addImage(
            dataUrl,
            imgProps.fileType,
            boxX + (tileWidth - imageWidth) / 2,
            rowY + (rowHeight - imageHeight) / 2,
            imageWidth,
            imageHeight,
          );
        }
      }
    }
  }

  // Page numbers, now that the page count is known.
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setFontSize(9).setFont("helvetica", "normal").setTextColor(100, 116, 139);
    doc.text(`Page ${page} of ${pageCount}`, pageWidth / 2, pageHeight - 26, { align: "center" });
  }

  return doc.output("blob");
}
