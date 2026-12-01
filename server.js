'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');
const { runAudit } = require('./src/audit');
const { validatePublicUrl } = require('./src/safe-fetch');

// A tiny .env reader keeps the project dependency-free for local setup.
function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  let content;
  try { content = fs.readFileSync(envPath, 'utf8'); } catch { return; }
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match || Object.prototype.hasOwnProperty.call(process.env, match[1])) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    process.env[match[1]] = value;
  }
}
loadEnvFile();

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const MAX_BODY_BYTES = 16 * 1024;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT = 12;
const rateBuckets = new Map();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8'
};

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  response.end(JSON.stringify(payload));
}

function setSecurityHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      size += Buffer.byteLength(chunk);
      if (size > MAX_BODY_BYTES) {
        reject(new Error('Request is too large.'));
        request.destroy();
        return;
      }
      body += chunk;
    });
    request.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); }
      catch { reject(new Error('Request body must be valid JSON.')); }
    });
    request.on('error', reject);
  });
}

function validateLead(input) {
  const fullName = String(input.fullName || '').trim().slice(0, 100);
  const email = String(input.email || '').trim().toLowerCase().slice(0, 254);
  const firmName = String(input.firmName || '').trim().slice(0, 120);
  const website = String(input.website || '').trim().slice(0, 2048);
  const privacyAccepted = input.privacyAccepted === true;
  const marketingOptIn = input.marketingOptIn === true;

  if (fullName.length < 2) throw new Error('Please enter your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Please enter a valid email address.');
  if (!privacyAccepted) throw new Error('Please review and accept the privacy notice to continue.');
  validatePublicUrl(website);

  return { fullName, email, firmName, website, privacyAccepted, marketingOptIn };
}

async function saveLead(lead, report) {
  const record = {
    createdAt: new Date().toISOString(),
    name: lead.fullName,
    email: lead.email,
    firmName: lead.firmName,
    website: lead.website,
    privacyAccepted: lead.privacyAccepted,
    marketingOptIn: lead.marketingOptIn,
    audit: {
      id: report.id,
      overallScore: report.overallScore,
      grade: report.grade,
      categories: report.categories,
      actionItems: report.actionItems
    }
  };

  const webhookUrl = process.env.LEAD_WEBHOOK_URL;
  let parsedWebhook = null;
  if (webhookUrl) {
    try {
      parsedWebhook = new URL(webhookUrl);
      if (parsedWebhook.protocol !== 'https:') parsedWebhook = null;
    } catch { parsedWebhook = null; }
    if (!parsedWebhook) console.error('LEAD_WEBHOOK_URL must be a valid HTTPS URL.');
  }

  let storedLocally = false;
  const storageFile = path.resolve(process.env.LEAD_STORAGE_PATH || path.join(ROOT, 'data', 'leads.jsonl'));
  try {
    await fs.promises.mkdir(path.dirname(storageFile), { recursive: true, mode: 0o700 });
    await fs.promises.appendFile(storageFile, `${JSON.stringify(record)}\n`, { mode: 0o600 });
    await fs.promises.chmod(storageFile, 0o600).catch(() => {});
    storedLocally = true;
  } catch (error) {
    console.error('Local lead storage failed:', error.message);
  }

  let webhookDelivered = false;
  if (parsedWebhook) {
    try {
      const response = await fetch(parsedWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
        signal: AbortSignal.timeout(5_000)
      });
      webhookDelivered = response.ok;
      if (!response.ok) console.error(`Lead webhook returned HTTP ${response.status}.`);
    } catch (error) {
      console.error('Lead webhook delivery failed:', error.message);
    }
  }

  if (!storedLocally && !webhookDelivered) {
    throw new Error('The audit completed, but the lead could not be saved. Configure writable lead storage or a working HTTPS webhook and try again.');
  }
  return { storedLocally, webhookConfigured: Boolean(webhookUrl), webhookDelivered };
}

function isRateLimited(request) {
  const key = request.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.startedAt > RATE_WINDOW_MS) {
    rateBuckets.set(key, { startedAt: now, count: 1 });
    return false;
  }
  bucket.count += 1;
  return bucket.count > RATE_LIMIT;
}

async function serveStatic(request, response, pathname) {
  let requested;
  try { requested = pathname === '/' ? '/index.html' : decodeURIComponent(pathname); }
  catch { response.writeHead(400); return response.end('Invalid URL'); }
  const filePath = path.resolve(PUBLIC, `.${requested}`);
  if (!filePath.startsWith(`${PUBLIC}${path.sep}`)) {
    response.writeHead(403);
    return response.end('Forbidden');
  }
  let content;
  try { content = await fs.promises.readFile(filePath); }
  catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return response.end('Not found');
  }
  response.writeHead(200, {
    'Content-Type': MIME_TYPES[path.extname(filePath)] || 'application/octet-stream',
    'Cache-Control': path.extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=3600'
  });
  response.end(content);
}

const server = http.createServer(async (request, response) => {
  setSecurityHeaders(response);
  const requestUrl = new URL(request.url, `http://${request.headers.host || 'localhost'}`);

  if (request.method === 'GET' && requestUrl.pathname === '/api/health') {
    return sendJson(response, 200, { ok: true, service: 'advisor-growth-audit' });
  }

  if (request.method === 'GET' && requestUrl.pathname === '/api/config') {
    return sendJson(response, 200, {
      brandName: process.env.BRAND_NAME || 'Advisor Growth Audit',
      ctaLabel: process.env.CTA_LABEL || 'Talk through your audit',
      ctaUrl: process.env.CTA_URL || ''
    });
  }

  if (request.method === 'POST' && requestUrl.pathname === '/api/audit') {
    if (isRateLimited(request)) return sendJson(response, 429, { error: 'Too many scans from this connection. Please try again later.' });
    try {
      const body = await readJson(request);
      const lead = validateLead(body);
      const report = await runAudit(lead.website);
      const leadStatus = await saveLead(lead, report);
      return sendJson(response, 200, { report, leadStatus });
    } catch (error) {
      const message = error.message || 'The audit could not be completed. Please try again.';
      const status = /valid|enter|accept|supported|public|private|reserved|credentials|port|IPv6|too large|JSON|login/i.test(message) ? 400 : 502;
      return sendJson(response, status, { error: message });
    }
  }

  if (request.method === 'GET' && !requestUrl.pathname.startsWith('/api/')) {
    return serveStatic(request, response, requestUrl.pathname);
  }

  return sendJson(response, 404, { error: 'Not found.' });
});

server.listen(PORT, () => {
  console.log(`Advisor Growth Audit running at http://localhost:${PORT}`);
});
