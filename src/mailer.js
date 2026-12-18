// Optional e-mail notifications. Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM to enable.
let transporter = null;
let ready = false;

async function getTransporter() {
  if (ready) return transporter;
  ready = true;
  if (!process.env.SMTP_HOST) return null;
  try {
    const nodemailer = (await import('nodemailer')).default;
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || '') === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  } catch (e) {
    console.warn('E-mail transport is not available:', e.message);
    transporter = null;
  }
  return transporter;
}

export async function sendMail(to, subject, text) {
  try {
    const t = await getTransporter();
    if (!t) return;
    await t.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, text });
  } catch (e) {
    console.warn('E-mail send failed:', e.message);
  }
}
