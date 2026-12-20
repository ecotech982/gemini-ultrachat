import { Document, Packer, Paragraph, TextRun, HeadingLevel, ExternalHyperlink, UnderlineType, AlignmentType, convertInchesToTwip } from 'docx';
import { Message, Conversation } from '../types';
import { cleanAiResponseText } from './textFormatter';

/**
 * Downloads a Blob as a file with the specified filename
 */
export const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

/**
 * Sanitizes a string to be used safely as a filename
 */
const sanitizeFilename = (title: string, fallback: string = 'dokumen_gemini'): string => {
  const clean = title.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().replace(/\s+/g, '_');
  return clean.length > 0 ? clean.substring(0, 40) : fallback;
};

/**
 * Formats a single AI response content into docx paragraphs
 */
const formatContentToParagraphs = (content: string): Paragraph[] => {
  const lines = cleanAiResponseText(content).split('\n');
  const paragraphs: Paragraph[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      // Empty line spacing
      paragraphs.push(new Paragraph({ spacing: { after: 120 } }));
      continue;
    }

    // Numbered list item like "1. Item" or "1) Item"
    const numberMatch = line.match(/^(\d+[\.\)])\s+(.*)$/);
    if (numberMatch) {
      paragraphs.push(
        new Paragraph({
          children: [
            new TextRun({
              text: numberMatch[1] + ' ',
              bold: true,
              color: '1E293B',
              font: 'Calibri',
              size: 24, // 12pt
            }),
            new TextRun({
              text: numberMatch[2],
              color: '334155',
              font: 'Calibri',
              size: 24,
            }),
          ],
          indent: { left: convertInchesToTwip(0.3) },
          spacing: { after: 100, line: 280 },
        })
      );
      continue;
    }

    // Bullet list item like "- item" or "• item"
    if (line.startsWith('- ') || line.startsWith('• ') || line.startsWith('* ')) {
      const itemText = line.substring(2).trim();
      paragraphs.push(
        new Paragraph({
          children: [
            new TextRun({
              text: '• ',
              bold: true,
              color: '2563EB', // Blue bullet
              font: 'Calibri',
              size: 24,
            }),
            new TextRun({
              text: itemText,
              color: '334155',
              font: 'Calibri',
              size: 24,
            }),
          ],
          indent: { left: convertInchesToTwip(0.3) },
          spacing: { after: 100, line: 280 },
        })
      );
      continue;
    }

    // Check if line looks like a header (e.g., ends with ':' or short bold-like line)
    if (line.endsWith(':') && line.length < 80) {
      paragraphs.push(
        new Paragraph({
          children: [
            new TextRun({
              text: line,
              bold: true,
              color: '1E3A8A', // Dark blue
              font: 'Calibri',
              size: 26, // 13pt
            }),
          ],
          spacing: { before: 200, after: 120 },
        })
      );
      continue;
    }

    // Standard paragraph
    paragraphs.push(
      new Paragraph({
        children: [
          new TextRun({
            text: line,
            color: '334155',
            font: 'Calibri',
            size: 24, // 12pt
          }),
        ],
        spacing: { after: 140, line: 280 },
      })
    );
  }

  return paragraphs;
};

/**
 * Creates DOCX paragraphs for references & URLs
 */
const formatReferencesToParagraphs = (groundingUrls?: { uri: string; title: string }[]): Paragraph[] => {
  if (!groundingUrls || groundingUrls.length === 0) {
    return [];
  }

  const refParagraphs: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [
        new TextRun({
          text: '🌐 Sumber & Referensi URL',
          bold: true,
          color: '1D4ED8', // Blue
          font: 'Calibri',
          size: 28, // 14pt
        }),
      ],
      spacing: { before: 360, after: 160 },
    }),
    new Paragraph({
      children: [
        new TextRun({
          text: 'Berikut adalah tautan sumber dan referensi yang digunakan oleh AI untuk menghasilkan jawaban ini:',
          italics: true,
          color: '64748B',
          font: 'Calibri',
          size: 20, // 10pt
        }),
      ],
      spacing: { after: 160 },
    }),
  ];

  groundingUrls.forEach((link, idx) => {
    refParagraphs.push(
      new Paragraph({
        children: [
          new TextRun({
            text: `${idx + 1}. `,
            bold: true,
            color: '1E293B',
            font: 'Calibri',
            size: 22,
          }),
          new TextRun({
            text: `${link.title || 'Sumber Web'} — `,
            bold: true,
            color: '334155',
            font: 'Calibri',
            size: 22,
          }),
          new ExternalHyperlink({
            children: [
              new TextRun({
                text: link.uri,
                underline: { type: UnderlineType.SINGLE },
                color: '2563EB',
                font: 'Calibri',
                size: 22,
              }),
            ],
            link: link.uri,
          }),
        ],
        indent: { left: convertInchesToTwip(0.2) },
        spacing: { after: 120, line: 260 },
      })
    );
  });

  return refParagraphs;
};

/**
 * Export a single AI response message to DOCX format
 */
export const exportMessageToDocx = async (
  message: Message,
  userPrompt?: string,
  chatTitle?: string
): Promise<void> => {
  const dateFormatted = new Date(message.timestamp).toLocaleString('id-ID', {
    dateStyle: 'full',
    timeStyle: 'short',
  });

  const children: Paragraph[] = [
    // Document Title
    new Paragraph({
      alignment: AlignmentType.CENTER,
      heading: HeadingLevel.TITLE,
      children: [
        new TextRun({
          text: 'Laporan Jawaban AI Gemini',
          bold: true,
          color: '0F172A',
          font: 'Calibri',
          size: 36, // 18pt
        }),
      ],
      spacing: { after: 80 },
    }),

    // Subtitle / Meta
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: `Mode: ${message.mode.toUpperCase()}  |  Tanggal: ${dateFormatted}`,
          color: '64748B',
          font: 'Calibri',
          size: 20, // 10pt
        }),
      ],
      spacing: { after: 300 },
    }),
  ];

  // User question prompt if provided
  if (userPrompt) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_2,
        children: [
          new TextRun({
            text: '❓ Pertanyaan / Prompt:',
            bold: true,
            color: '1E3A8A',
            font: 'Calibri',
            size: 26,
          }),
        ],
        spacing: { before: 160, after: 100 },
      }),
      new Paragraph({
        children: [
          new TextRun({
            text: `"${userPrompt}"`,
            italics: true,
            color: '334155',
            font: 'Calibri',
            size: 24,
          }),
        ],
        indent: { left: convertInchesToTwip(0.2) },
        spacing: { after: 260 },
      })
    );
  }

  // Answer section header
  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_2,
      children: [
        new TextRun({
          text: '💡 Jawaban AI:',
          bold: true,
          color: '1E3A8A',
          font: 'Calibri',
          size: 26,
        }),
      ],
      spacing: { before: 160, after: 140 },
    })
  );

  // Add formatted paragraphs
  children.push(...formatContentToParagraphs(message.content));

  // Add references if present
  if (message.groundingUrls && message.groundingUrls.length > 0) {
    children.push(...formatReferencesToParagraphs(message.groundingUrls));
  }

  // Footer note
  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: '____________________________________________________',
          color: 'CBD5E1',
          size: 18,
        }),
      ],
      spacing: { before: 400, after: 80 },
      alignment: AlignmentType.CENTER,
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: 'Dokumen dibuat secara otomatis melalui Gemini Ultra Chat Workspace.',
          italics: true,
          color: '94A3B8',
          font: 'Calibri',
          size: 18,
        }),
      ],
      spacing: { after: 100 },
    })
  );

  const doc = new Document({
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
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const baseName = chatTitle || userPrompt?.substring(0, 30) || 'jawaban_gemini';
  downloadBlob(blob, `${sanitizeFilename(baseName)}_jawaban_ai.docx`);
};

/**
 * Export an entire conversation to DOCX format
 */
export const exportConversationToDocx = async (conversation: Conversation): Promise<void> => {
  const dateFormatted = new Date(conversation.updatedAt).toLocaleString('id-ID', {
    dateStyle: 'full',
    timeStyle: 'short',
  });

  const children: Paragraph[] = [
    // Header
    new Paragraph({
      alignment: AlignmentType.CENTER,
      heading: HeadingLevel.TITLE,
      children: [
        new TextRun({
          text: conversation.title || 'Riwayat Percakapan AI Gemini',
          bold: true,
          color: '0F172A',
          font: 'Calibri',
          size: 36,
        }),
      ],
      spacing: { after: 80 },
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [
        new TextRun({
          text: `Total Pesan: ${conversation.messages.length}  |  Terakhir Diperbarui: ${dateFormatted}`,
          color: '64748B',
          font: 'Calibri',
          size: 20,
        }),
      ],
      spacing: { after: 360 },
    }),
  ];

  conversation.messages.forEach((msg, idx) => {
    const isUser = msg.role === 'user';
    const senderLabel = isUser ? '👤 Pengguna' : `🤖 Gemini Ultra (${msg.mode.toUpperCase()})`;
    const labelColor = isUser ? '2563EB' : '059669';

    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: `[${idx + 1}] ${senderLabel}`,
            bold: true,
            color: labelColor,
            font: 'Calibri',
            size: 24,
          }),
        ],
        spacing: { before: 240, after: 100 },
      })
    );

    children.push(...formatContentToParagraphs(msg.content));

    if (msg.groundingUrls && msg.groundingUrls.length > 0) {
      children.push(...formatReferencesToParagraphs(msg.groundingUrls));
    }

    // Divider line
    children.push(
      new Paragraph({
        children: [
          new TextRun({
            text: '--------------------------------------------------------------------------------',
            color: 'E2E8F0',
            size: 16,
          }),
        ],
        spacing: { before: 160, after: 160 },
      })
    );
  });

  const doc = new Document({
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
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const baseName = conversation.title || 'percakapan_gemini';
  downloadBlob(blob, `${sanitizeFilename(baseName)}_lengkap.docx`);
};

/**
 * Format message and references into plain text or markdown for clipboard copying
 */
export const formatMessageForCopy = (
  message: Message,
  includeReferences: boolean = true
): string => {
  let result = cleanAiResponseText(message.content);

  if (includeReferences && message.groundingUrls && message.groundingUrls.length > 0) {
    result += '\n\nSumber Referensi:\n';
    message.groundingUrls.forEach((link, i) => {
      result += `${i + 1}. ${cleanAiResponseText(link.title || 'Sumber Web')}: ${link.uri}\n`;
    });
  }

  return result;
};
