/**
 * Confirmation Email Notification Service for AIICQB.
 * Supports Resend HTTPS API (`RESEND_API_KEY`), custom Webhook (`EMAIL_WEBHOOK_URL`),
 * and safe audit-logged fallback when email credentials are not provisioned.
 * Never logs SMTP keys, API keys, or secrets.
 */

export async function sendPaymentConfirmationEmail({
  candidateName,
  candidateEmail,
  candidateId,
  certificationName,
  examLevel,
  registrationId,
  enrollmentId,
  invoiceId,
  amount,
  currency = 'INR',
  razorpayOrderId,
  razorpayPaymentId,
  examDate,
} = {}) {
  const cleanEmail = String(candidateEmail || '').trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@') || cleanEmail.endsWith('@aicqb.org') || cleanEmail.startsWith('guest@')) {
    return { sent: false, skipped: true, reason: 'No valid candidate email' };
  }

  const subject = `AIICQB Enrollment Confirmed – ${certificationName || 'Certification'} (${examLevel || 'Professional Level'}) [${candidateId || ''}]`;
  const textBody = [
    `Dear ${candidateName || 'Candidate'},`,
    '',
    'Your payment has been verified and your AIICQB certification exam enrollment is now ACTIVE.',
    '',
    `Candidate ID: ${candidateId || 'Assigned'}`,
    `Registration ID: ${registrationId || 'Pending'}`,
    `Enrollment ID: ${enrollmentId || 'Pending'}`,
    `Certification: ${certificationName || 'AIICQB Certification'} (${examLevel || 'Professional Level'})`,
    `Amount Paid: ${currency} ${amount}`,
    `Razorpay Payment ID: ${razorpayPaymentId || 'N/A'}`,
    `Razorpay Order ID: ${razorpayOrderId || 'N/A'}`,
    `Invoice ID: ${invoiceId || 'N/A'}`,
    `Available Exam Window: ${examDate || 'Immediate Access in My Exams'}`,
    '',
    'Sign in to your Candidate Portal -> My Exams to launch your proctored examination (up to 3 allowed attempts).',
    '',
    'Regards,',
    'AIICQB – AI International Certification & Qualification Board',
    'https://aiicqb.org',
  ].join('\n');

  const htmlBody = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#0B2545;color:#fff;padding:20px 24px;">
        <h2 style="margin:0;font-size:18px;">AIICQB Payment & Exam Enrollment Confirmed</h2>
        <p style="margin:4px 0 0;font-size:12px;color:#cbd5e1;">AI International Certification & Qualification Board</p>
      </div>
      <div style="padding:24px;color:#1e293b;font-size:14px;line-height:1.6;">
        <p>Dear <strong>${candidateName || 'Candidate'}</strong>,</p>
        <p>Your examination fee has been verified and your certification enrollment is now <strong>ACTIVE</strong>.</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
          <tr><td style="padding:6px 0;color:#64748b;">Candidate ID</td><td style="padding:6px 0;font-weight:700;">${candidateId || 'Assigned'}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Registration ID</td><td style="padding:6px 0;font-weight:600;">${registrationId || 'Pending'}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Enrollment ID</td><td style="padding:6px 0;font-weight:600;">${enrollmentId || 'Pending'}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Program & Level</td><td style="padding:6px 0;font-weight:600;">${certificationName || ''} (${examLevel || ''})</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Amount Paid</td><td style="padding:6px 0;font-weight:600;">${currency} ${amount}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Payment ID</td><td style="padding:6px 0;">${razorpayPaymentId || 'N/A'}</td></tr>
          <tr><td style="padding:6px 0;color:#64748b;">Invoice ID</td><td style="padding:6px 0;">${invoiceId || 'N/A'}</td></tr>
        </table>
        <p>Visit <strong>My Exams</strong> in your portal to launch your proctored examination.</p>
      </div>
    </div>
  `;

  if (Array.isArray(globalThis.__AIICQB_TEST_EMAILS__)) {
    globalThis.__AIICQB_TEST_EMAILS__.push({
      to: cleanEmail,
      subject,
      candidateId,
      registrationId,
      enrollmentId,
      razorpayPaymentId,
      sentAt: new Date().toISOString(),
    });
    return { sent: true, provider: 'test_capture' };
  }

  try {
    if (process.env.RESEND_API_KEY) {
      const fromAddress = process.env.EMAIL_FROM || 'AIICQB <noreply@aiicqb.org>';
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [cleanEmail],
          subject,
          text: textBody,
          html: htmlBody,
        }),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        console.warn(`[EmailService] Resend non-2xx (${resp.status}): ${errText.slice(0, 120)}`);
        return { sent: false, provider: 'resend', error: `HTTP ${resp.status}` };
      }
      return { sent: true, provider: 'resend' };
    }

    if (process.env.EMAIL_WEBHOOK_URL) {
      const resp = await fetch(process.env.EMAIL_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: cleanEmail, subject, text: textBody, html: htmlBody, candidateId, registrationId }),
      });
      return { sent: resp.ok, provider: 'webhook' };
    }

    console.log(`[EmailService] Queued notification summary -> ${cleanEmail} (${candidateId || 'no-cid'}) [configure RESEND_API_KEY or EMAIL_WEBHOOK_URL for live SMTP dispatch]`);
    return { sent: false, skipped: true, reason: 'No external mail provider configured' };
  } catch (err) {
    console.warn('[EmailService] Dispatch notice:', err.message);
    return { sent: false, error: err.message };
  }
}
