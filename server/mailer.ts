/**
 * Email. Default: through the Accounts-sheet Apps Script link (Gmail of the account that deployed it, over HTTPS —
 * Hugging Face blocks SMTP ports). Set MAIL_VIA=smtp to use an SMTP server instead (SMTP_HOST/USER/PASS).
 * With neither, emails are logged to the console.
 */
export function smtpConfigured() {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}
async function scriptUrl() {
  if (process.env.MAIL_VIA === 'smtp') return null;
  const { accountsSheetConnection } = await import('@/server/integrations/accounts-sheet');
  return (await accountsSheetConnection()).url;
}
/** How emails go out, for Settings. */
export async function mailMode(): Promise<'google' | 'smtp' | 'none'> {
  if (await scriptUrl()) return 'google';
  return smtpConfigured() ? 'smtp' : 'none';
}
const fromName = () => (process.env.MAIL_FROM || 'Board OS').replace(/\s*<.*>\s*$/, '').trim() || 'Board OS';

async function sendViaScript(url: string, to: string[], subject: string, html: string) {
  const res = await fetch(url, {
    method: 'POST', redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'mail', to: to.join(','), subject, html, name: fromName() }),
    signal: AbortSignal.timeout(45_000),
  });
  const text = await res.text();
  let body: { ok?: boolean; error?: string } = {};
  try { body = JSON.parse(text); } catch {
    throw new Error(/doPost|Script function not found/i.test(text)
      ? 'The Apps Script link needs its latest version (email support) — publish a new deployment version'
      : `Apps Script email failed (HTTP ${res.status})`);
  }
  if (body.error) throw new Error(`Apps Script email: ${body.error}`);
  return { sent: true, info: `sent to ${to.length} via Google` };
}

export async function sendMail(to: string[], subject: string, html: string): Promise<{ sent: boolean; info: string }> {
  const recipients = Array.from(new Set(to.map((t) => t.trim()).filter(Boolean)));
  if (!recipients.length) return { sent: false, info: 'no recipients' };
  const url = await scriptUrl();
  if (url) return sendViaScript(url, recipients, subject, html);
  if (!smtpConfigured()) {
    console.log(`[mail:dry-run] to=${recipients.join(',')} subject="${subject}"`);
    return { sent: false, info: 'SMTP not configured (dry run)' };
  }
  const nodemailer = (await import('nodemailer')).default;
  const port = Number(process.env.SMTP_PORT || 465);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
  });
  await transport.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to: recipients.join(','), subject, html });
  return { sent: true, info: `sent to ${recipients.length}` };
}

export const boardEmails = () => (process.env.BOARD_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean);
export const appUrl = () => (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');

export function emailShell(title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;background:#0b0d10;font-family:Poppins,Segoe UI,Arial,sans-serif;color:#e8eaed">
  <div style="max-width:680px;margin:0 auto;padding:24px">
    <div style="font-size:12px;letter-spacing:2px;color:#3fd6c8;text-transform:uppercase">Andreal · Anderson Board OS</div>
    <h1 style="font-size:20px;margin:6px 0 18px;color:#fff">${title}</h1>
    ${body}
    <p style="font-size:12px;color:#8a929c;margin-top:24px">Open the dashboard: <a style="color:#3fd6c8" href="${appUrl()}">${appUrl()}</a></p>
  </div></body></html>`;
}
