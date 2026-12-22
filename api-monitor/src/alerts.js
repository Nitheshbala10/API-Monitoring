const nodemailer = require('nodemailer');

async function sendAlert(subject, body) {
  const { ALERT_WEBHOOK_URL: hook, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, ALERT_TO } = process.env;
  console.log(`[ALERT] ${subject} | ${body}`);
  const jobs = [];
  if (hook) {
    const message = `${subject}\n${body}`;
    jobs.push(fetch(hook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: message, content: message }),
      signal: AbortSignal.timeout(10000),
    }).then((r) => { if (!r.ok) throw new Error(`Webhook returned ${r.status}`); }));
  }
  if (SMTP_HOST && ALERT_TO) {
    const mail = nodemailer.createTransport({
      host: SMTP_HOST,
      port: Number(SMTP_PORT || 587),
      secure: Number(SMTP_PORT) === 465,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });
    jobs.push(mail.sendMail({ from: SMTP_USER, to: ALERT_TO, subject, text: body }));
  }
  for (const r of await Promise.allSettled(jobs)) {
    if (r.status === 'rejected') console.error('Alert delivery failed:', r.reason.message);
  }
}
function emailSettings(){const {SMTP_HOST,SMTP_PORT,SMTP_USER,SMTP_PASS,ALERT_TO}=process.env;return {host:SMTP_HOST||'',port:Number(SMTP_PORT||587),user:SMTP_USER||'',to:ALERT_TO||'',hasPassword:!!SMTP_PASS};}
async function sendTestEmail(){const {host,port,user,to,hasPassword}=emailSettings();if(!host||!user||!to||!hasPassword)throw new Error('Missing SMTP settings');const mail=nodemailer.createTransport({host,port,secure:port===465,auth:{user,pass:process.env.SMTP_PASS},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000});await mail.sendMail({from:user,to,subject:'API Monitor test',text:'Your API Monitor email configuration works.'});}
module.exports = { sendAlert, emailSettings, sendTestEmail };
