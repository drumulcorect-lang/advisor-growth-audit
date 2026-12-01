# Financial Advisor Growth Audit

A small, dependency-free Node.js web app that acts as a lead magnet for financial advisory firms. A visitor submits a public firm website and contact details, then receives a scored, page-level review of:

1. **SEO foundations** — title, description, headings, indexability, sitemap, image alt attributes, internal links, and content depth.
2. **AI-search readiness signals** — structured data, question-led content, firm/service clarity, authorship, and contact identity.
3. **Conversion experience** — CTA clarity, contact and booking paths, mobile viewport, social proof, service clarity, and enquiry forms.
4. **Trust & transparency signals** — professional credentials, fiduciary language, regulatory references, privacy link, team information, contact details, and HTTPS.

The report includes a weighted score, individual check results, and up to six prioritized recommendations. It can be exported as JSON.

> **Important:** this is a heuristic marketing scan of one public page and standard discovery files. It is not a full-site SEO crawl, Lighthouse/PageSpeed test, accessibility audit, legal review, investment recommendation, or regulatory compliance assessment. In particular, detection of words such as “fiduciary”, “CFP”, “SEC”, or “Form ADV” does not establish that a firm is compliant.

## Run locally

Requirements: Node.js 20 or newer. No npm dependencies are required.

```bash
cp .env.example .env
# Edit .env with your branding and webhook/booking settings
node server.js
```

On Windows PowerShell, use `Copy-Item .env.example .env` instead of `cp`.

Open <http://localhost:3000>.

The server includes a small `.env` reader, so you can edit the copied file and run the app directly. Hosting providers can set the same values through their environment-variable settings.

## Configuration

| Variable | Purpose |
|---|---|
| `PORT` | Port to listen on. Defaults to `3000`. |
| `BRAND_NAME` | Brand name in the header/footer. |
| `CTA_LABEL` | Text for the optional report CTA. |
| `CTA_URL` | Optional HTTPS booking/contact URL shown below the report. |
| `LEAD_WEBHOOK_URL` | Optional HTTPS endpoint that receives each lead and score summary as JSON. |
| `LEAD_STORAGE_PATH` | Optional JSONL file path. Defaults to `./data/leads.jsonl`. |

Example:

```bash
BRAND_NAME="Teqstrive" \
CTA_LABEL="Discuss your growth opportunities" \
CTA_URL="https://YOUR-BOOKING-LINK" \
LEAD_WEBHOOK_URL="https://YOUR-WEBHOOK-ENDPOINT" \
node server.js
```

The webhook payload contains the submitted contact fields, consent choices, audit ID, score, category scores, and the prioritized action items. It does not contain the scanned page's raw HTML. Configure the receiving system to handle personal data appropriately.

## Lead storage and deployment notes

- Without a webhook, leads are appended to `data/leads.jsonl` on the server. The `data/` directory is ignored by Git.
- Many serverless hosts use ephemeral filesystems. Configure `LEAD_WEBHOOK_URL` to send leads to a persistent destination; local JSONL storage is attempted as a fallback and may not survive restarts or redeploys.
- Use HTTPS in production. Put the app behind a maintained reverse proxy or hosting platform that handles TLS, updates, backups, and monitoring.
- Review and customize `public/privacy.html` before launch. It contains placeholders and is not a publication-ready legal notice. Set the actual controller identity, address, contact, legal basis, recipients/processors, retention period, international transfer information, and rights details applicable to your business.
- Keep the optional marketing checkbox optional and unchecked by default. Only send marketing to contacts who opted in or where you have another valid basis under the laws that apply.
- Define a retention and deletion process for local data, webhook destinations, and backups. Restrict access to lead records.
- Consider adding bot protection, persistent rate limiting, a database, and email delivery for a higher-traffic production launch.

## Security design

The scan endpoint accepts only HTTP/HTTPS URLs on standard ports. It rejects localhost, private/reserved IPv4 addresses, IPv6 literals, credentials in URLs, and non-standard ports. DNS resolution is revalidated by the HTTP client's lookup callback and the resolved IPv4 destination is pinned for the connection. Redirects are manually followed and revalidated. Response size, request time, redirect count, request body size, and per-process request rate are limited.

These controls reduce server-side request forgery risk but are not a substitute for an independent security review before a public launch. The app does not expose a generic proxy or arbitrary fetch endpoint.

## Tests

```bash
npm test
```

Tests use Node's built-in test runner and need no third-party packages.

## Suggested repository setup

1. Create a public GitHub repository named `financial-advisor-growth-audit`.
2. Add this project, keeping the MIT license and README.
3. Run `npm test` and launch it locally.
4. Replace the privacy-notice placeholders and set your real booking URL, brand name, and lead webhook.
5. Deploy to a Node.js host with persistent storage or a configured webhook.
6. Add a clear issue template and invite real users to report bugs or contribute checks. Do not manufacture downloads, contributors, or activity to satisfy any open-source program threshold.

## Project structure

```text
.
├── public/
│   ├── app.js
│   ├── index.html
│   ├── privacy.html
│   └── styles.css
├── src/
│   ├── audit.js
│   └── safe-fetch.js
├── test/
│   ├── audit.test.js
│   └── safe-fetch.test.js
├── .env.example
├── .gitignore
├── LICENSE
├── Dockerfile
├── package.json
├── README.md
└── server.js
```

## License

MIT. See [LICENSE](./LICENSE).
