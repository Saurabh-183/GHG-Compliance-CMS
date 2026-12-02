import nodemailer, { type SendMailOptions, type SentMessageInfo } from 'nodemailer';

function getTransport() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    throw new Error('SMTP is not configured. Set SMTP_HOST, SMTP_USER and SMTP_PASS.');
  }

  return nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user, pass },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

function getFromAddress(): string {
  const fromEmail = process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER;
  if (!fromEmail) throw new Error('Set SMTP_FROM_EMAIL or SMTP_USER.');
  return `"Carbon Crunch" <${fromEmail}>`;
}

async function deliver(options: Omit<SendMailOptions, 'from'>): Promise<SentMessageInfo> {
  const transport = getTransport();
  return transport.sendMail({ ...options, from: getFromAddress() });
}

/** Existing client account welcome email. */
export async function sendWelcomeEmail(email: string): Promise<SentMessageInfo> {
  return deliver({
    to: email,
    subject: 'Welcome to Carbon Crunch',
    text: 'Hello from Carbon Crunch. Your account has been created successfully.',
    html: '<h2>Welcome to Carbon Crunch!</h2><p>Your account has been created successfully.</p>',
  });
}

/** Backwards-compatible default export used by the existing account route. */
export default sendWelcomeEmail;

export interface NotificationMailContent {
  title: string;
  message: string;
  linkUrl: string;
}

export async function sendNotificationEmail(
  email: string,
  notification: NotificationMailContent
): Promise<SentMessageInfo> {
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3001').replace(/\/$/, '');
  const safePath = notification.linkUrl.startsWith('/') ? notification.linkUrl : `/${notification.linkUrl}`;
  const actionUrl = `${appUrl}${safePath}`;
  const escapeHtml = (value: string) => value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

  return deliver({
    to: email,
    subject: `Carbon Crunch: ${notification.title}`,
    text: `${notification.title}\n\n${notification.message}\n\nOpen Carbon Crunch: ${actionUrl}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1f2937;line-height:1.6">
        <h2 style="color:#166534">${escapeHtml(notification.title)}</h2>
        <p>${escapeHtml(notification.message).replace(/\n/g, '<br>')}</p>
        <p><a href="${escapeHtml(actionUrl)}" style="display:inline-block;padding:10px 18px;background:#166534;color:#fff;text-decoration:none;border-radius:6px">View notification</a></p>
        <p style="font-size:12px;color:#6b7280">This is an automated notification from Carbon Crunch.</p>
      </div>`,
  });
}
