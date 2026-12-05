import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  PageBreak,
  PageNumber,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  ShadingType,
  TextRun,
  WidthType,
  convertInchesToTwip,
} from "docx";
import type { MonthlyReportInput } from "./monthlyReportPdf";
import { createMonthlyReportPhotoRows, loadMonthlyReportLogo } from "./monthlyReportImages";

function inferImageType(file: File): "jpg" | "png" | "gif" | "bmp" {
  if (file.type.includes("png")) return "png";
  if (file.type.includes("gif")) return "gif";
  if (file.type.includes("bmp")) return "bmp";
  return "jpg";
}

// Cell paragraphs sit tight inside their cell; the cell's own margins supply the padding.
const CELL_PARAGRAPH = { spacing: { before: 0, after: 0 } };

function tableFrom(headers: string[], rows: string[][], subtleStyle = false): Table {
  // For a label + number table the label column gets most of the width.
  const columnWidth = (index: number) =>
    ({ size: headers.length === 2 ? (index === 0 ? 72 : 28) : Math.floor(100 / headers.length), type: WidthType.PERCENTAGE }) as const;
  const headerRow = new TableRow({
    cantSplit: true,
    tableHeader: true,
    children: headers.map(
      (h, index) => new TableCell({
        width: columnWidth(index),
        ...(subtleStyle ? { shading: { fill: "F8FAFC", type: ShadingType.CLEAR } } : {}),
        children: [new Paragraph({ ...CELL_PARAGRAPH, children: [new TextRun({ text: h, bold: true })] })],
      }),
    ),
  });
  const dataRows = rows.map((row, rowIndex) =>
    new TableRow({
      cantSplit: true,
      children: row.map((cell, index) =>
        new TableCell({
          width: columnWidth(index),
          children: [
            new Paragraph({
              ...CELL_PARAGRAPH,
              children: [new TextRun({ text: cell, bold: subtleStyle && rowIndex === rows.length - 1 })],
            }),
          ],
        }),
      ),
    }),
  );
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    margins: { top: 100, bottom: 100, left: 160, right: 160 },
    rows: [headerRow, ...dataRows],
    ...(subtleStyle
      ? {
          borders: {
            top: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0" },
            bottom: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0" },
            left: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0" },
            right: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0" },
            insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0" },
            insideVertical: { style: BorderStyle.SINGLE, size: 4, color: "E2E8F0" },
          },
        }
      : {}),
  });
}

export async function generateMonthlyReportDocx(input: MonthlyReportInput): Promise<Blob> {
  const { header, sections, goals, sessionData, photos, campusAnalytics } = input;
  const photoRows = await createMonthlyReportPhotoRows(photos);
  const photoParagraphs: Paragraph[] = [];
  const maxPhotoHeight = 320;
  const fullPhotoWidth = 600;
  const portraitPhotoWidth = 290;

  for (let pageStart = 0; pageStart < photoRows.length; pageStart += 2) {
    photoParagraphs.push(new Paragraph({ children: [new PageBreak()] }));
    const rowsOnPage = photoRows.slice(pageStart, pageStart + 2);

    for (const row of rowsOnPage) {
      const maxWidth = row.orientation === "landscape" ? fullPhotoWidth : portraitPhotoWidth;
      const imageRuns = await Promise.all(
        row.photos.map(async (photo) => {
          const scale = Math.min(maxWidth / photo.width, maxPhotoHeight / photo.height, 1);
          const buf = await photo.file.arrayBuffer();
          return new ImageRun({
            data: buf,
            transformation: {
              width: photo.width * scale,
              height: photo.height * scale,
            },
            type: inferImageType(photo.file),
          });
        }),
      );
      const rowChildren = imageRuns.flatMap((run, index) =>
        index === 0 ? [run] : [new TextRun("   "), run],
      );
      photoParagraphs.push(new Paragraph({ alignment: AlignmentType.CENTER, children: rowChildren }));
    }
  }

  const logo = await loadMonthlyReportLogo();
  const logoParagraph = new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 160 },
    children: [
      new ImageRun({
        data: await logo.arrayBuffer(),
        transformation: { width: 90, height: 76 },
        type: "jpg",
      }),
    ],
  });

  const sectionParagraphs = sections.flatMap((section) => {
    if (!section.heading.trim() && section.items.every((it) => !it.details.trim())) return [];
    return [
      new Paragraph({ text: section.heading || "Untitled Section", heading: HeadingLevel.HEADING_2 }),
      ...section.items
        .filter((it) => it.details.trim() || it.title.trim())
        .map(
          (it) =>
            new Paragraph({
              bullet: { level: 0 },
              children: it.title.trim()
                ? [new TextRun({ text: `${it.title.trim()}: `, bold: true }), new TextRun(it.details.trim())]
                : [new TextRun(it.details.trim())],
            }),
        ),
    ];
  });

  const goalParagraphs =
    goals.filter((g) => g.trim()).length > 0
      ? [
          new Paragraph({ text: `Goals for the Upcoming Month – ${header.nextMonthLabel}`, heading: HeadingLevel.HEADING_2 }),
          ...goals.filter((g) => g.trim()).map((g, i) => new Paragraph(`${i + 1}. ${g.trim()}`)),
        ]
      : [];

  const campusAnalyticsParagraphs = campusAnalytics
    ? [
        new Paragraph({ text: "Sessions and Activity", heading: HeadingLevel.HEADING_2 }),
        tableFrom(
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
        ),
        new Paragraph({ spacing: { after: 200 } }),
      ]
    : [];

  const monthlySessionParagraphs = campusAnalytics
    ? []
    : [
        new Paragraph({ text: "Sessions and Activity", heading: HeadingLevel.HEADING_2 }),
        tableFrom(
          ["Week", "Number of Sessions"],
          [
            ...sessionData.weeks.map((w) => [`${w.dateRangeLabel} (${w.label})`, String(w.sessions)]),
            ["Total", String(sessionData.total)],
          ],
          true,
        ),
        new Paragraph({ spacing: { after: 200 } }),
      ];

  const preparedByLines = campusAnalytics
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
  // A clear gap above the sign-off, and its lines stay together on one page.
  const preparedByDetails = preparedByLines.map(
    (line, index) =>
      new Paragraph({
        keepNext: index < preparedByLines.length - 1,
        keepLines: true,
        spacing: { before: index === 0 ? 360 : 0, after: 60 },
        children: [new TextRun(line)],
      }),
  );

  const doc = new Document({
    // Comfortable defaults: a readable font and size, 1.3 line spacing, and room
    // between paragraphs, bullets and headings. Content flows onto more pages as needed.
    styles: {
      default: {
        document: {
          run: { font: "Calibri", size: 22 },
          paragraph: { spacing: { line: 312, after: 120 } },
        },
        heading1: {
          run: { font: "Calibri", size: 34, bold: true, color: "1E3A8A" },
          paragraph: { spacing: { before: 240, after: 200 }, keepNext: true, keepLines: true },
        },
        heading2: {
          run: { font: "Calibri", size: 27, bold: true, color: "1E3A8A" },
          paragraph: { spacing: { before: 360, after: 140 }, keepNext: true, keepLines: true },
        },
      },
    },
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: convertInchesToTwip(1),
              bottom: convertInchesToTwip(1),
              left: convertInchesToTwip(1),
              right: convertInchesToTwip(1),
            },
          },
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES],
                    size: 18,
                    color: "64748B",
                  }),
                ],
              }),
            ],
          }),
        },
        children: [
          logoParagraph,
          new Paragraph({
            spacing: { after: 240 },
            border: {
              bottom: {
                style: BorderStyle.SINGLE,
                size: 4,
                color: "E2E8F0",
                space: 5,
              },
            },
            children: [new TextRun("")],
          }),
          new Paragraph({
            text: `MONTHLY REPORT – ${header.monthLabel}`,
            heading: HeadingLevel.HEADING_1,
          }),
          ...campusAnalyticsParagraphs,
          ...sectionParagraphs,
          ...monthlySessionParagraphs,
          ...goalParagraphs,
          new Paragraph(""),
          ...preparedByDetails,
          ...photoParagraphs,
        ],
      },
    ],
  });

  return Packer.toBlob(doc);
}
