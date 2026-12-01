'use strict';

const crypto = require('node:crypto');
const { safeFetchText } = require('./safe-fetch');

const CATEGORY_WEIGHTS = {
  seo: 25,
  aiSearch: 25,
  conversion: 30,
  trust: 20
};

function decodeEntities(value = '') {
  return String(value)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([\da-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function stripTags(html = '') {
  return decodeEntities(String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')).trim();
}

function getAttribute(tag, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = String(tag).match(pattern);
  return decodeEntities(match ? (match[1] ?? match[2] ?? match[3] ?? '') : '').trim();
}

function metaContent(html, key, value) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const attr = getAttribute(tag, key).toLowerCase();
    if (attr === value.toLowerCase()) return getAttribute(tag, 'content');
  }
  return '';
}

function linkHref(html, rel) {
  const tags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of tags) {
    const relValue = getAttribute(tag, 'rel').toLowerCase().split(/\s+/);
    if (relValue.includes(rel.toLowerCase())) return getAttribute(tag, 'href');
  }
  return '';
}

function textMatches(text, regex) {
  return regex.test(text.toLowerCase());
}

function getJsonLdTypes(html) {
  const types = new Set();
  const scripts = html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script\s*>/gi) || [];
  function visit(value) {
    if (!value) return;
    if (Array.isArray(value)) return value.forEach(visit);
    if (typeof value !== 'object') return;
    const type = value['@type'];
    if (Array.isArray(type)) type.forEach((item) => types.add(String(item).toLowerCase()));
    else if (type) types.add(String(type).toLowerCase());
    if (value['@graph']) visit(value['@graph']);
    for (const [key, nested] of Object.entries(value)) {
      if (key !== '@graph' && nested && typeof nested === 'object') visit(nested);
    }
  }
  for (const script of scripts) {
    const content = script.replace(/^<script\b[^>]*>/i, '').replace(/<\/script\s*>$/i, '');
    try { visit(JSON.parse(content)); } catch { /* malformed structured data is not counted */ }
  }
  return [...types];
}

function getLinks(html) {
  const tags = html.match(/<a\b[^>]*>/gi) || [];
  return tags.map((tag) => ({
    href: getAttribute(tag, 'href'),
    text: stripTags(tag.replace(/<a\b[^>]*>/i, '').replace(/>$/, ''))
  })).filter((item) => item.href);
}

function addCheck(checks, category, id, title, passed, points, detail, fix, partial = false) {
  const status = passed ? 'good' : partial ? 'partial' : 'needs_work';
  checks.push({
    id, category, title, status, points,
    earned: passed ? points : (partial ? points * 0.5 : 0),
    detail,
    recommendation: passed ? '' : fix
  });
}

function gradeFor(score) {
  if (score >= 90) return 'Excellent';
  if (score >= 80) return 'Strong';
  if (score >= 65) return 'Promising';
  if (score >= 50) return 'Needs attention';
  return 'High opportunity';
}

function analyzePage(html, pageUrl, auxiliary = {}) {
  const checks = [];
  const text = stripTags(html);
  const lowerText = text.toLowerCase();
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : '';
  const description = metaContent(html, 'name', 'description');
  const canonical = linkHref(html, 'canonical');
  const robotsMeta = metaContent(html, 'name', 'robots').toLowerCase();
  const viewport = metaContent(html, 'name', 'viewport');
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi) || [];
  const h2 = html.match(/<h2\b[^>]*>/gi) || [];
  const images = html.match(/<img\b[^>]*>/gi) || [];
  const imagesWithAlt = images.filter((tag) => /(?:^|\s)alt\s*=/i.test(tag)).length;
  const links = getLinks(html);
  const host = new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, '');
  const internalLinks = links.filter((item) => {
    try {
      const parsed = new URL(item.href, pageUrl);
      return parsed.hostname.toLowerCase().replace(/^www\./, '') === host;
    } catch { return false; }
  });
  const jsonLdTypes = getJsonLdTypes(html);
  const hasIdentitySchema = jsonLdTypes.some((type) => [
    'organization', 'financialservice', 'localbusiness', 'professionalservice', 'person'
  ].includes(type));
  const hasFaqSchema = jsonLdTypes.includes('faqpage');
  const visibleFaq = /frequently asked questions|\bfaqs\b|common questions/.test(lowerText)
    || (html.match(/<h[2-4]\b[^>]*>[^<]*\?[^<]*<\/h[2-4]>/gi) || []).length >= 2;
  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const emailPresent = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(html);
  const phonePresent = /(?:tel:|\+?\d[\d\s().-]{7,}\d)/i.test(html);
  const hasContactLink = links.some((item) => /contact|schedule|appointment|book|consult/i.test(`${item.href} ${item.text}`));
  const hasAboutLink = links.some((item) => /about|our-team|team|who-we-are/i.test(`${item.href} ${item.text}`));
  const hasPrivacyLink = links.some((item) => /privacy|data-protection/i.test(`${item.href} ${item.text}`));
  const formCount = (html.match(/<form\b/gi) || []).length;
  const firstText = stripTags(html.slice(0, 18_000)).toLowerCase();
  const cta = /book (a |your )?(call|consultation|meeting)|schedule (a |your )?(call|consultation|meeting)|request (a |your )?(consultation|meeting)|get started|contact us|talk to an advisor|speak with (an )?advisor|let'?s talk/.test(firstText);
  const hasBookingTech = /calendly|acuity|hubspot|scheduleonce|savvycal|bookings|youcanbookme/i.test(html);
  const hasProof = /testimonials?|client stories|case studies|reviews|what clients say|success stories|trusted by/i.test(lowerText);
  const financialServices = /financial advisor|financial adviser|wealth management|financial planning|retirement planning|investment management|investment advisor|investment adviser|portfolio management|ria\b/.test(lowerText);
  const credentials = /\b(cfp|cfa|cpa|chfc|cima|aif|ricp)\b/.test(lowerText);
  const fiduciary = /fiduciary/.test(lowerText);
  const regulatory = /form adv|form crs|brokercheck|sec\.gov|finra|registered investment adviser|registered investment advisor|investment adviser public disclosure|\bcrd\b/.test(lowerText);
  const authorSignals = /author|written by|by [A-Z][a-z]+ [A-Z][a-z]+/.test(text)
    || /<meta\b[^>]*name=["']author["']/i.test(html);
  const schemaAddress = jsonLdTypes.includes('postaladdress');
  const robotsText = auxiliary.robots?.body || '';
  const sitemapText = auxiliary.sitemap?.body || '';
  const robotsBlocksAll = /^\s*disallow:\s*\/\s*$/im.test(robotsText);
  const sitemapFound = auxiliary.sitemap?.status >= 200 && auxiliary.sitemap?.status < 300
    && /<urlset|<sitemapindex/i.test(sitemapText);
  const robotsAllows = !robotsBlocksAll && !/noindex/.test(robotsMeta);
  const hasCanonical = Boolean(canonical);
  const titleLengthGood = title.length >= 25 && title.length <= 65;
  const descriptionLengthGood = description.length >= 70 && description.length <= 165;

  // Search engine optimization: 30 internal points, normalized to 25% of the total.
  addCheck(checks, 'seo', 'https', 'Secure HTTPS connection', pageUrl.startsWith('https:'), 5,
    pageUrl.startsWith('https:') ? 'The scanned page uses HTTPS.' : 'The scanned page is served over HTTP.',
    'Install a valid TLS certificate and redirect all HTTP traffic to HTTPS.');
  addCheck(checks, 'seo', 'title', 'Descriptive page title', titleLengthGood, 4,
    title ? `Found a ${title.length}-character title: “${title.slice(0, 110)}”.` : 'No HTML title tag was found.',
    'Write a unique title around 25–65 characters that clearly states the firm, audience, and primary service.', Boolean(title));
  addCheck(checks, 'seo', 'description', 'Search result description', descriptionLengthGood, 4,
    description ? `Found a ${description.length}-character meta description.` : 'No meta description was found.',
    'Add a useful 70–165-character description explaining who the firm helps and what visitors can do next.', Boolean(description));
  addCheck(checks, 'seo', 'canonical', 'Canonical URL', hasCanonical, 2,
    hasCanonical ? `Canonical URL detected: ${canonical}` : 'No canonical link was detected.',
    'Add a self-referencing canonical URL to help search engines identify the preferred page.');
  addCheck(checks, 'seo', 'h1', 'Clear main page heading', h1.length === 1, 3,
    `Found ${h1.length} H1 heading(s).`,
    'Use one clear H1 that describes the main service or value proposition.', h1.length > 1);
  addCheck(checks, 'seo', 'headings', 'Scannable heading structure', h2.length >= 2, 2,
    `Found ${h2.length} H2 headings.`,
    'Organize the page with descriptive H2 sections that make services and answers easy to scan.', h2.length === 1);
  addCheck(checks, 'seo', 'indexability', 'No obvious noindex or site-wide block', robotsAllows, 4,
    robotsBlocksAll ? 'robots.txt contains a site-wide Disallow: / rule.' : (robotsMeta.includes('noindex') ? 'The page has a noindex directive.' : 'No obvious page-level noindex or site-wide robots block was detected.'),
    'Review robots.txt and meta robots settings to ensure important public pages can be crawled.');
  addCheck(checks, 'seo', 'robots', 'robots.txt available', auxiliary.robots?.status >= 200 && auxiliary.robots?.status < 300, 2,
    auxiliary.robots ? `robots.txt returned HTTP ${auxiliary.robots.status}.` : 'robots.txt could not be retrieved.',
    'Publish a valid /robots.txt file with sensible crawl guidance and your sitemap location.', Boolean(auxiliary.robots && auxiliary.robots.status === 404));
  addCheck(checks, 'seo', 'sitemap', 'XML sitemap detected', sitemapFound, 2,
    sitemapFound ? 'A readable XML sitemap was found.' : 'A standard XML sitemap was not detected at /sitemap.xml or via robots.txt.',
    'Publish an XML sitemap and reference it in robots.txt.');
  addCheck(checks, 'seo', 'image-alt', 'Image alternative text', images.length === 0 || imagesWithAlt / images.length >= 0.9, 2,
    images.length ? `${imagesWithAlt} of ${images.length} image tags include an alt attribute.` : 'No image tags were detected.',
    'Add meaningful alt text to informative images and empty alt attributes to purely decorative images.', images.length > 0 && imagesWithAlt / images.length >= 0.6);
  addCheck(checks, 'seo', 'internal-links', 'Internal navigation links', internalLinks.length >= 5, 2,
    `Found ${internalLinks.length} same-domain links on the scanned page.`,
    'Add clear internal links to core service, about, resource, and contact pages.', internalLinks.length >= 2);
  addCheck(checks, 'seo', 'content-depth', 'Substantive page content', wordCount >= 400, 2,
    `Detected approximately ${wordCount} words of visible page text.`,
    'Explain the firm’s audience, services, approach, and next steps in enough detail to answer visitor questions.', wordCount >= 200);

  // AI answer engine readiness: signals that help systems identify and contextualize the firm.
  addCheck(checks, 'aiSearch', 'identity-schema', 'Organization or professional service schema', hasIdentitySchema, 5,
    jsonLdTypes.length ? `Detected schema types: ${jsonLdTypes.slice(0, 8).join(', ')}.` : 'No supported JSON-LD identity schema was detected.',
    'Add accurate Organization, FinancialService, or ProfessionalService structured data with the firm’s real name and contact details.');
  addCheck(checks, 'aiSearch', 'visible-faq', 'Question-led answers on the page', visibleFaq, 3,
    visibleFaq ? 'FAQ-style headings or question-led sections were detected.' : 'No clear FAQ section or repeated question-led headings were detected.',
    'Answer the real questions prospective clients ask about planning, fees, services, and the advisory process.');
  addCheck(checks, 'aiSearch', 'faq-schema', 'FAQ structured data', hasFaqSchema, 2,
    hasFaqSchema ? 'FAQPage JSON-LD was detected.' : 'FAQPage JSON-LD was not detected.',
    'Where appropriate and eligible under search-engine policies, add structured data that accurately describes visible page content.');
  addCheck(checks, 'aiSearch', 'firm-identity', 'Financial advisory topic clarity', financialServices, 3,
    financialServices ? 'Financial advisory or wealth-management terminology was detected in the page text.' : 'The scanned text does not clearly identify financial advisory services.',
    'State who the firm serves and which financial planning or advisory services it provides in plain language.');
  addCheck(checks, 'aiSearch', 'authorship', 'Author or expert attribution', authorSignals, 2,
    authorSignals ? 'An author or byline signal was detected.' : 'No clear author/byline signal was detected.',
    'Show who created educational content, with relevant professional background and a link to a detailed bio.');
  addCheck(checks, 'aiSearch', 'topical-depth', 'Useful depth for a prospective client', wordCount >= 700, 3,
    `Detected approximately ${wordCount} words of visible page text on this URL.`,
    'Build helpful, focused pages that explain planning topics and the firm’s process rather than relying on broad claims.', wordCount >= 400);
  addCheck(checks, 'aiSearch', 'contact-identity', 'Machine-readable contact or address signal', emailPresent || phonePresent || schemaAddress, 2,
    schemaAddress ? 'PostalAddress schema was detected.' : (emailPresent || phonePresent ? 'A phone number or email address was detected in the page markup.' : 'No clear phone, email, or postal-address signal was detected.'),
    'Make the firm’s contact details consistent and easy to find; include structured address details where appropriate.');

  // Conversion: the cues that help a qualified visitor take a next step.
  addCheck(checks, 'conversion', 'primary-cta', 'Clear next-step call to action', cta, 6,
    cta ? 'A consultation, meeting, booking, or contact call to action was detected near the top of the page.' : 'No clear consultation or contact call to action was detected near the top of the page.',
    'Place one specific primary CTA near the top, such as “Schedule an introductory call,” and repeat it after key sections.');
  addCheck(checks, 'conversion', 'contact-channel', 'Direct contact path', emailPresent || phonePresent, 4,
    `Email: ${emailPresent ? 'detected' : 'not detected'}; phone: ${phonePresent ? 'detected' : 'not detected'}.`,
    'Make a monitored phone number or contact email easy to find, including on mobile.');
  addCheck(checks, 'conversion', 'booking-path', 'Contact or booking destination', hasContactLink || hasBookingTech, 4,
    hasBookingTech ? 'A recognizable appointment-booking platform was detected.' : (hasContactLink ? 'A contact, booking, or consultation link was detected.' : 'No obvious booking or contact destination link was detected.'),
    'Link the primary CTA to a short contact form or an easy-to-use meeting scheduler.');
  addCheck(checks, 'conversion', 'mobile-viewport', 'Mobile viewport configuration', Boolean(viewport), 2,
    viewport ? `Viewport metadata found: ${viewport}.` : 'No viewport meta tag was detected.',
    'Add a responsive viewport meta tag and test the actual page on common mobile screen sizes.');
  addCheck(checks, 'conversion', 'social-proof', 'Client proof or experience signals', hasProof, 3,
    hasProof ? 'A testimonial, review, case-study, or client-story signal was detected.' : 'No clear testimonial, review, or case-study signal was detected.',
    'Add compliant, appropriately qualified proof of experience, such as team credentials, process examples, or approved client feedback.');
  addCheck(checks, 'conversion', 'service-clarity', 'Specific financial services explained', financialServices && wordCount >= 250, 3,
    financialServices ? 'Financial advisory services are referenced in the page content.' : 'Service-specific financial advisory wording was not clearly detected.',
    'Create focused pages for the firm’s core services and explain which client situations each service is designed to address.', financialServices);
  addCheck(checks, 'conversion', 'lead-form', 'On-page enquiry form', formCount > 0, 2,
    `Found ${formCount} HTML form(s) on the scanned page.`,
    'Offer a short, privacy-conscious enquiry form with only the fields needed to start a conversation.', formCount === 0 && hasBookingTech);

  // Trust: presence of transparency and professional context, not a compliance determination.
  addCheck(checks, 'trust', 'credentials', 'Professional credentials mentioned', credentials, 4,
    credentials ? 'One or more credential abbreviations (for example CFP, CFA, CPA) were detected.' : 'No common professional credential abbreviation was detected.',
    'Introduce the actual qualifications and experience of the people responsible for advice. Do not display credentials that are not held.');
  addCheck(checks, 'trust', 'fiduciary', 'Fiduciary standard explained', fiduciary, 4,
    fiduciary ? 'The word “fiduciary” was detected in the page text.' : 'No fiduciary statement was detected.',
    'Where accurate and legally appropriate, explain the firm’s fiduciary obligations and how conflicts are handled.');
  addCheck(checks, 'trust', 'disclosures', 'Regulatory disclosure references', regulatory, 4,
    regulatory ? 'A reference to a regulatory disclosure, regulator, or adviser record was detected.' : 'No common regulatory disclosure reference was detected.',
    'Make required disclosures and official adviser-record links easy to locate. Have qualified compliance counsel review their accuracy and completeness.');
  addCheck(checks, 'trust', 'privacy', 'Privacy policy link', hasPrivacyLink, 3,
    hasPrivacyLink ? 'A privacy-policy link was detected.' : 'No privacy-policy link was detected in the scanned page links.',
    'Add a clear privacy notice explaining what information is collected, why, how it is used, and how visitors can contact the firm.');
  addCheck(checks, 'trust', 'about-team', 'About or team information', hasAboutLink, 3,
    hasAboutLink ? 'An about, team, or firm-background link was detected.' : 'No obvious about or team page link was detected.',
    'Help visitors understand who they may work with by linking to a detailed firm and team page.');
  addCheck(checks, 'trust', 'contact-details', 'Visible business contact details', emailPresent || phonePresent || schemaAddress, 3,
    emailPresent || phonePresent || schemaAddress ? 'At least one contact-detail signal was detected.' : 'No phone, email, or structured postal address was detected.',
    'Show consistent business contact details and location information where relevant.');
  addCheck(checks, 'trust', 'security', 'Secure page delivery', pageUrl.startsWith('https:'), 3,
    pageUrl.startsWith('https:') ? 'The scanned page uses HTTPS.' : 'The scanned page does not use HTTPS.',
    'Use HTTPS across the entire site, including forms and resource pages.');

  const categories = Object.entries(CATEGORY_WEIGHTS).map(([id, weight]) => {
    const categoryChecks = checks.filter((check) => check.category === id);
    const possible = categoryChecks.reduce((sum, check) => sum + check.points, 0);
    const earned = categoryChecks.reduce((sum, check) => sum + check.earned, 0);
    const score = possible ? Math.round((earned / possible) * 100) : 0;
    return { id, label: ({ seo: 'SEO foundations', aiSearch: 'AI search readiness', conversion: 'Conversion experience', trust: 'Trust & transparency' })[id], weight, score, earned: Math.round(earned * 10) / 10, possible };
  });
  const overallScore = Math.round(categories.reduce((sum, category) => sum + (category.score * category.weight / 100), 0));
  const actionItems = checks
    .filter((check) => check.status !== 'good')
    .sort((a, b) => (b.points - a.points) || a.title.localeCompare(b.title))
    .slice(0, 6)
    .map(({ id, category, title, detail, recommendation, points }) => ({ id, category, title, detail, recommendation, impact: points >= 4 ? 'High' : 'Medium' }));

  return {
    id: crypto.randomUUID(),
    generatedAt: new Date().toISOString(),
    website: pageUrl,
    overallScore,
    grade: gradeFor(overallScore),
    categories,
    checks,
    actionItems,
    summary: {
      totalChecks: checks.length,
      good: checks.filter((item) => item.status === 'good').length,
      partial: checks.filter((item) => item.status === 'partial').length,
      needsWork: checks.filter((item) => item.status === 'needs_work').length
    },
    limitations: [
      'This is an automated, heuristic scan of one publicly accessible page and a small number of standard site files. It is not a full-site crawl.',
      'The scan does not measure Core Web Vitals, real-world page speed, backlinks, rankings, analytics, accessibility conformance, or actual AI-search citations.',
      'Detected credentials, fiduciary wording, and regulatory references are presence signals only. This is not a legal, regulatory, investment, or compliance review.'
    ]
  };
}

async function runAudit(website) {
  const page = await safeFetchText(website);
  if (page.status < 200 || page.status >= 400) {
    throw new Error(`The website returned HTTP ${page.status}. Check the URL and try again.`);
  }
  const contentType = String(page.headers?.['content-type'] || '').toLowerCase();
  if (contentType && !/(text\/html|application\/xhtml\+xml|text\/plain)/.test(contentType)) {
    throw new Error('That URL does not appear to serve a public web page. Enter the main website page instead.');
  }

  const pageUrl = new URL(page.finalUrl);
  const robotsUrl = new URL('/robots.txt', pageUrl).toString();
  let robots = null;
  try { robots = await safeFetchText(robotsUrl, { maxRedirects: 2 }); } catch { /* report as unavailable */ }

  let sitemap = null;
  const robotsBody = robots?.body || '';
  const sitemapDirective = robotsBody.match(/^\s*sitemap:\s*(\S+)/im);
  const sitemapUrl = sitemapDirective ? sitemapDirective[1] : new URL('/sitemap.xml', pageUrl).toString();
  try { sitemap = await safeFetchText(sitemapUrl, { maxRedirects: 2 }); } catch { /* report as unavailable */ }

  return analyzePage(page.body, page.finalUrl, { robots, sitemap });
}

module.exports = { analyzePage, runAudit, gradeFor, CATEGORY_WEIGHTS };
