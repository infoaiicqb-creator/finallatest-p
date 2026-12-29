import { Payment } from '../types';

export async function downloadInvoicePdf(
  payment: Payment,
  candidateName?: string,
  candidateEmail?: string,
  candidateId?: string,
  companyInfo?: { gstin?: string; verificationEmail?: string; boardName?: string }
) {
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const invoiceNum = payment.invoiceId || `INV-AIICQB-${new Date().getFullYear()}-${String(payment.id || '1001').slice(-4).toUpperCase()}`;
  const dateStr = payment.date || (payment.paidAt ? new Date(payment.paidAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }));
  const amountNum = Number(payment.amount) || 0;
  const currency = (payment.currency || 'INR').toUpperCase();
  const isUsd = currency === 'USD';
  const formattedAmount = isUsd
    ? `$${amountNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`
    : `INR ${amountNum.toLocaleString('en-IN')}`;
  const listedUsd = Number((payment as any).listedAmountUSD || 0);
  const exchangeRate = Number((payment as any).exchangeRate || 85);
  const certName = payment.certificationName || payment.description || 'AIICQB International Certification Assessment';
  const certLevel = payment.certificationLevel || (payment as any).examLevel || (payment as any).level || 'Professional Level';
  const cName = candidateName || payment.candidateName || 'Candidate';
  const cEmail = candidateEmail || payment.candidateEmail || 'candidate@aiicqb.org';
  const cId = candidateId || payment.candidateId || 'AIICQB-CANDIDATE';

  // 1. Header Background Banner
  doc.setFillColor(16, 38, 75); // #10264B
  doc.rect(0, 0, 210, 36, 'F');

  // Accent Line
  doc.setFillColor(244, 119, 22); // #F47716
  doc.rect(0, 36, 210, 2.5, 'F');

  // Header Text
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.text('AIICQB', 14, 17);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(companyInfo?.boardName || 'AI International Certification & Qualification Board', 14, 24);
  const gstinLine = companyInfo?.gstin ? `GSTIN: ${companyInfo.gstin} | ` : '';
  doc.text(`${gstinLine}${companyInfo?.verificationEmail || 'verification@aiicqb.org'} | www.aiicqb.org`, 14, 30);

  // Right Side Header (TAX INVOICE)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(244, 119, 22); // Orange
  doc.text('TAX INVOICE', 196, 17, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(220, 230, 245);
  doc.text(`Invoice No: ${invoiceNum}`, 196, 24, { align: 'right' });
  doc.text(`Issue Date: ${dateStr}`, 196, 30, { align: 'right' });

  // 2. Info Boxes
  // Box 1: Billed To
  doc.setFillColor(248, 250, 252); // #F8FAFC
  doc.setDrawColor(226, 232, 240); // #E2E8F0
  doc.roundedRect(14, 45, 88, 38, 2, 2, 'FD');

  doc.setTextColor(16, 38, 75);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('BILLED TO (CANDIDATE)', 18, 52);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(30, 41, 59);
  doc.text(cName, 18, 60);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Candidate ID: ${cId}`, 18, 66);
  doc.text(`Email: ${cEmail}`, 18, 72);
  doc.text(`Country: ${payment.country || 'India'}`, 18, 78);

  // Box 2: Payment Details
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(108, 45, 88, 38, 2, 2, 'FD');

  doc.setTextColor(16, 38, 75);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('PAYMENT DETAILS', 112, 52);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Payment ID: ${payment.razorpayPaymentId || payment.paymentId || payment.id || 'N/A'}`, 112, 60);
  doc.text(`Payment Gateway: Razorpay Secure (256-bit SSL)`, 112, 66);
  doc.text(`Payment Method: ${payment.paymentMethod || 'Online (UPI / Cards / NetBanking)'}`, 112, 72);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(22, 101, 52); // Green
  doc.text(`Payment Status: SUCCESSFUL / PAID`, 112, 78);

  // 3. Table Header
  const tableY = 92;
  doc.setFillColor(16, 38, 75); // Header navy
  doc.rect(14, tableY, 182, 10, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('ITEM DESCRIPTION', 18, tableY + 6.5);
  doc.text('EXAM LEVEL', 115, tableY + 6.5);
  doc.text('QTY', 152, tableY + 6.5, { align: 'center' });
  doc.text(`AMOUNT (${currency})`, 192, tableY + 6.5, { align: 'right' });

  // Table Row
  const rowY = tableY + 10;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(226, 232, 240);
  doc.rect(14, rowY, 182, 18, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(16, 38, 75);
  doc.text(certName, 18, rowY + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`AIICQB Global Examination Registration Seat & Evaluation`, 18, rowY + 13);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text(certLevel, 115, rowY + 9);
  doc.text('1', 152, rowY + 9, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(formattedAmount, 192, rowY + 9, { align: 'right' });

  // Calculation Summary Rows
  let summaryY = rowY + 18;
  const drawSummaryLine = (label: string, value: string, isTotal = false) => {
    doc.setFillColor(isTotal ? 248 : 255, isTotal ? 250 : 255, isTotal ? 252 : 255);
    doc.setDrawColor(226, 232, 240);
    doc.rect(14, summaryY, 182, 9, 'FD');

    doc.setFont('helvetica', isTotal ? 'bold' : 'normal');
    doc.setFontSize(isTotal ? 11 : 9);
    doc.setTextColor(isTotal ? 16 : 71, isTotal ? 38 : 85, isTotal ? 75 : 105);
    doc.text(label, 140, summaryY + 6, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(isTotal ? 244 : 30, isTotal ? 119 : 41, isTotal ? 22 : 59);
    doc.text(value, 192, summaryY + 6, { align: 'right' });
    summaryY += 9;
  };

  if (!isUsd && listedUsd > 0) {
    drawSummaryLine(
      `Listed Fee ($${listedUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD @ 1 USD = INR ${exchangeRate}):`,
      formattedAmount
    );
  }
  drawSummaryLine('Subtotal:', formattedAmount);
  drawSummaryLine(isUsd ? 'Taxes (Included):' : 'GST (18% inclusive):', isUsd ? '$0.00 (Included)' : 'INR 0.00 (Included)');
  drawSummaryLine('TOTAL PAID:', formattedAmount, true);

  // 4. Verification & Terms Box
  const noteY = summaryY + 10;
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(14, noteY, 182, 26, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(16, 38, 75);
  doc.text('OFFICIAL VERIFICATION & CANDIDATE ADMITTANCE:', 18, noteY + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('1. This payment invoice confirms your examination seat and portal candidate access.', 18, noteY + 11.5);
  doc.text('2. Candidates can launch or review scheduled examinations directly from their candidate portal dashboard.', 18, noteY + 16.5);
  doc.text('3. For institutional billing support or corporate sponsorship, contact verification@aiicqb.org or visit https://www.aiicqb.org.', 18, noteY + 21.5);

  // 5. Seal & Signature Stamp Placeholder
  const stampY = noteY + 36;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(16, 38, 75);
  doc.text('AI International Certification & Qualification Board', 14, stampY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Authorized Finance & Examination Operations', 14, stampY + 4.5);
  doc.text('Digitally signed and generated via AIICQB Cloud System.', 14, stampY + 9);

  // 6. Footer
  doc.setDrawColor(226, 232, 240);
  doc.line(14, 282, 196, 282);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text('AIICQB Global Headquarters | Berlin, Mitte, Federal State of Berlin, Germany | support@aiicqb.org', 105, 287, { align: 'center' });
  doc.text('This is a computer-generated tax invoice. No physical signature is required under Information Technology Act, 2000.', 105, 291, { align: 'center' });

  // Save PDF directly to user's downloads
  doc.save(`${invoiceNum}.pdf`);
}
