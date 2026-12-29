export interface QuestionPdfItem {
  id?: string;
  certificationCode?: string;
  certificationName?: string;
  level?: string;
  examLevel?: string;
  questionType?: string;
  type?: string;
  question?: string;
  options?: string[];
  correctAnswer?: number;
  correctOptionIndex?: number;
  points?: number;
  difficulty?: string;
  rubric?: string;
  explanation?: string;
  sampleCode?: string;
}

export interface QuestionsPdfMeta {
  certificationFilter: string;
  certificationLabel?: string;
  levelFilter: string;
  searchQuery?: string;
}

/**
 * Normalize Unicode characters unsupported by built-in jsPDF Helvetica (WinAnsi)
 * so question prompts and answers never render garbled glyphs.
 */
function sanitizePdfText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/[\u2192\u2794]/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/[\u2713\u2714]/g, '[OK]')
    .replace(/[\u2715\u2716\u2717]/g, '[X]')
    .replace(/\u20B9/g, 'INR ')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '');
}

export async function downloadQuestionsPdf(questions: QuestionPdfItem[], meta: QuestionsPdfMeta) {
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new Error('No questions available to export.');
  }

  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210
  const pageHeight = doc.internal.pageSize.getHeight(); // 297
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 182
  const bottomLimit = pageHeight - 16;

  const totalMarks = questions.reduce((sum, q) => sum + (Number(q.points) || 2), 0);
  const certLabel = sanitizePdfText(meta.certificationLabel || (meta.certificationFilter === 'All' ? 'All Certifications' : meta.certificationFilter));
  const levelLabel = sanitizePdfText(meta.levelFilter === 'All' ? 'All Exam Levels' : meta.levelFilter);
  const generatedStr = new Date().toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  // Cover Header Banner on Page 1
  doc.setFillColor(16, 38, 75); // #10264B
  doc.rect(0, 0, pageWidth, 30, 'F');
  doc.setFillColor(244, 119, 22); // #F47716
  doc.rect(0, 30, pageWidth, 2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('AIICQB Question Bank - Questions & Answers', marginX, 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(219, 234, 254);
  doc.text('AI International Certification & Qualification Board | Confidential Assessment Key', marginX, 20);
  doc.text(`Generated: ${sanitizePdfText(generatedStr)}`, marginX, 26);

  // Summary Info Bar
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(marginX, 36, contentWidth, 16, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(16, 38, 75);
  doc.text(`Program: ${certLabel}`, marginX + 4, 42.5);
  doc.text(`Level: ${levelLabel}`, marginX + 4, 48.5);

  doc.text(`Total Questions: ${questions.length}`, pageWidth - marginX - 58, 42.5);
  doc.setTextColor(244, 119, 22);
  doc.text(`Total Marks: ${totalMarks}`, pageWidth - marginX - 58, 48.5);

  let y = 59;

  const startNewPage = () => {
    doc.addPage();
    doc.setFillColor(16, 38, 75);
    doc.rect(0, 0, pageWidth, 12, 'F');
    doc.setFillColor(244, 119, 22);
    doc.rect(0, 12, pageWidth, 1.2, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(`AIICQB Question Bank (${certLabel} - ${levelLabel})`, marginX, 8);
    y = 20;
  };

  for (let idx = 0; idx < questions.length; idx++) {
    if (idx > 0 && idx % 40 === 0) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }
    const q = questions[idx];
    const qMarks = Number(q.points) || 2;
    const promptText = sanitizePdfText(q.question || '');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    const promptLines: string[] = doc.splitTextToSize(`Q${idx + 1}. ${promptText}`, contentWidth - 26);

    const rawOptions = Array.isArray(q.options) && q.options.length > 0 ? q.options : [];
    const correctIdx =
      typeof q.correctAnswer === 'number'
        ? q.correctAnswer
        : typeof q.correctOptionIndex === 'number'
          ? q.correctOptionIndex
          : 0;

    doc.setFontSize(8.8);
    const preparedOptions = rawOptions.map((opt, optIdx) => {
      const letter = String.fromCharCode(65 + optIdx);
      const isCorrect = optIdx === correctIdx;
      doc.setFont('helvetica', isCorrect ? 'bold' : 'normal');
      const prefix = isCorrect ? `${letter}) [CORRECT] ` : `${letter}) `;
      const lines: string[] = doc.splitTextToSize(`${prefix}${sanitizePdfText(opt)}`, contentWidth - 12);
      return { letter, isCorrect, text: sanitizePdfText(opt), lines };
    });

    const correctOptText = sanitizePdfText(rawOptions[correctIdx] ?? '');
    const correctLetter = String.fromCharCode(65 + Math.max(0, correctIdx));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    const answerLines: string[] = doc.splitTextToSize(
      `Answer Key: Option ${correctLetter}${correctOptText ? ` - ${correctOptText}` : ''}`,
      contentWidth - 8
    );

    const explanationRaw = sanitizePdfText(q.rubric || q.explanation || '').trim();
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    const explanationLines: string[] = explanationRaw
      ? doc.splitTextToSize(`Explanation: ${explanationRaw}`, contentWidth - 8)
      : [];

    // Estimate block height to keep questions intact when possible
    const estHeight =
      promptLines.length * 4.8 +
      preparedOptions.reduce((h, o) => h + o.lines.length * 4.4 + 1.5, 2) +
      answerLines.length * 4.4 +
      (explanationLines.length > 0 ? explanationLines.length * 4.2 + 2 : 0) +
      7;

    if (y + estHeight > bottomLimit && estHeight < bottomLimit - 22) {
      startNewPage();
    } else if (y + 18 > bottomLimit) {
      startNewPage();
    }

    // Prompt + right-aligned marks label on first line
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(244, 119, 22);
    doc.text(`+${qMarks} Marks`, pageWidth - marginX - 2, y, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    promptLines.forEach((line) => {
      if (y + 5 > bottomLimit) startNewPage();
      doc.text(line, marginX + 2, y);
      y += 4.7;
    });
    y += 1.5;

    // Options
    doc.setFontSize(8.8);
    preparedOptions.forEach((opt) => {
      const optBlockH = opt.lines.length * 4.4 + 1.5;
      if (y + optBlockH > bottomLimit) startNewPage();

      if (opt.isCorrect) {
        doc.setFillColor(236, 253, 245); // emerald-50
        doc.setDrawColor(167, 243, 208); // emerald-200
        doc.roundedRect(marginX + 3, y - 3.4, contentWidth - 6, optBlockH, 1, 1, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(4, 120, 87); // emerald-700
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(51, 65, 85); // slate-700
      }

      opt.lines.forEach((line) => {
        doc.text(line, marginX + 5, y);
        y += 4.4;
      });
      y += 1.2;
    });

    // Answer Key Summary Line
    if (y + answerLines.length * 4.4 + 2 > bottomLimit) startNewPage();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(6, 95, 70);
    answerLines.forEach((line) => {
      doc.text(line, marginX + 3, y);
      y += 4.3;
    });

    // Explanation (if any)
    if (explanationLines.length > 0) {
      if (y + explanationLines.length * 4.2 + 2 > bottomLimit) startNewPage();
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      explanationLines.forEach((line) => {
        doc.text(line, marginX + 3, y);
        y += 4.1;
      });
    }

    // Divider line
    y += 1.5;
    if (y < bottomLimit) {
      doc.setDrawColor(226, 232, 240);
      doc.line(marginX, y, pageWidth - marginX, y);
    }
    y += 5;
  }

  // Footer page numbering on all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('AIICQB Official Question & Answer Bank', marginX, pageHeight - 7);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 7, { align: 'right' });
  }

  const slugify = (s: string) =>
    s
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'All';
  const fileName = `AIICQB_${slugify(meta.certificationFilter)}_${slugify(meta.levelFilter)}_QA.pdf`;
  doc.save(fileName);
  return { fileName, count: questions.length, totalMarks, pages: totalPages };
}
