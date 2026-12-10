// GoHighLevel API (v2). Leads and the daily report go straight into the
// Shea Land Management sub-account using a Private Integration token.
// Scopes needed on the token: contacts.write, contacts.readonly, conversations/message.write.
const BASE = 'https://services.leadconnectorhq.com';
const LOCATION_ID = process.env.GHL_LOCATION_ID || 'ru496ygp3O8vzPCikxMg';
const token = () => (process.env.GHL_API_KEY || '').trim();
const enabled = () => !!token();

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${token()}`, Version: '2021-07-28', 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* non-JSON error body */ }
  if (!res.ok) throw new Error(`GHL ${method} ${path} ${res.status}: ${text.slice(0, 300)}`);
  return json;
}

// US numbers to E.164 so GHL matches existing contacts by phone.
function e164(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10) return '+1' + d;
  if (d.length === 11 && d[0] === '1') return '+' + d;
  return phone || undefined;
}

const tagify = (s) => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Contact field in the sub-account that holds the full text of the latest
// request. The "Website request alert" workflow puts it in the email and
// notification that go to the team.
const DETAILS_FIELD_KEY = process.env.GHL_DETAILS_FIELD_KEY || 'latest_website_request';
// Added on every request and removed by the workflow when it finishes, so a
// repeat request from the same person alerts the team again.
const ALERT_TAG = 'new-website-request';

function requestSummary(lead, siteUrl) {
  const when = new Date().toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' });
  return [
    lead.estimate ? 'Instant estimate request' : 'Website quote request',
    `Received: ${when}`,
    `Name: ${lead.name}`,
    `Phone: ${lead.phone || 'not given'}`,
    `Email: ${lead.email || 'not given'}`,
    `Service: ${lead.service || 'not chosen'}`,
    `Town: ${lead.town || 'not chosen'}`,
    ...(lead.estimate ? [`Estimate shown: ${lead.estimate}`] : []),
    `Page: ${siteUrl}${lead.page || ''}`,
    '',
    'Message:',
    lead.message || '(no message)'
  ].join('\n');
}

// Creates or updates the contact, tags it, saves the request on the contact,
// adds it as a note, then adds the tag that starts the team alert.
async function createLead(lead, siteUrl) {
  const [firstName, ...rest] = lead.name.split(/\s+/);
  const tags = ['website-lead'];
  if (lead.service) tags.push('service-' + tagify(lead.service));
  if (lead.town) tags.push('town-' + tagify(lead.town));
  if (lead.estimate) tags.push('instant-estimate');
  const summary = requestSummary(lead, siteUrl);
  const contact = {
    locationId: LOCATION_ID,
    firstName, lastName: rest.join(' ') || undefined,
    name: lead.name,
    phone: e164(lead.phone), email: lead.email || undefined,
    city: lead.town && lead.town !== 'Other' ? lead.town : undefined,
    state: 'MA', country: 'US',
    source: 'Website quote form',
    tags
  };
  let out;
  try {
    out = await call('POST', '/contacts/upsert', { ...contact, customFields: [{ key: DETAILS_FIELD_KEY, field_value: summary }] });
  } catch (e) {
    // Never lose a lead over the details field: retry without it.
    console.error('[ghl] upsert with details field failed, retrying without it:', e.message);
    out = await call('POST', '/contacts/upsert', contact);
  }
  const id = out.contact && out.contact.id;
  if (id) {
    await call('POST', `/contacts/${id}/notes`, { body: summary }).catch((e) => console.error('[ghl] note failed', e.message));
    await call('POST', `/contacts/${id}/tags`, { tags: [ALERT_TAG] }).catch((e) => console.error('[ghl] alert tag failed', e.message));
    console.log('[lead] sent to GHL contact', id);
  }
  return id;
}

// Emails the daily report through the sub-account to REPORT_EMAIL.
async function emailReport(toEmail, subject, html) {
  const out = await call('POST', '/contacts/upsert', { locationId: LOCATION_ID, email: toEmail, tags: ['website-report-recipient'] });
  const contactId = out.contact && out.contact.id;
  if (!contactId) throw new Error('GHL did not return a contact for ' + toEmail);
  return call('POST', '/conversations/messages', { type: 'Email', contactId, subject, html });
}

module.exports = { enabled, createLead, emailReport, LOCATION_ID };
