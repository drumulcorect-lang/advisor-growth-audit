'use strict';

const form = document.getElementById('audit-form');
const formPanel = document.getElementById('form-panel');
const loadingPanel = document.getElementById('loading-panel');
const reportPanel = document.getElementById('report-panel');
const submitButton = document.getElementById('submit-button');
const formError = document.getElementById('form-error');
const CATEGORY_LABELS = {
  seo: 'SEO foundations',
  aiSearch: 'AI search readiness',
  conversion: 'Conversion experience',
  trust: 'Trust & transparency'
};
let currentReport = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showError(message) {
  formError.textContent = message;
  formError.setAttribute('role', 'alert');
}

function readableDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

function cleanFilename(value) {
  return String(value || 'website').toLowerCase().replace(/^https?:\/\//, '').replace(/[^a-z0-9.-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'website';
}

function createCategoryCard(category) {
  const card = el('article', 'category-card');
  const top = el('div', 'category-card-top');
  top.append(el('h4', '', category.label));
  top.append(el('strong', 'category-score', `${category.score}`));
  card.append(top);
  card.append(el('p', '', `${category.weight}% of your total score`));
  const progress = el('progress', 'category-progress');
  progress.max = 100;
  progress.value = category.score;
  progress.setAttribute('aria-label', `${category.label}: ${category.score} out of 100`);
  card.append(progress);
  return card;
}

function createOpportunity(item, index) {
  const card = el('article', 'opportunity');
  card.append(el('span', 'opportunity-number', String(index + 1).padStart(2, '0')));
  const body = el('div', '');
  body.append(el('h4', '', item.title));
  body.append(el('p', '', item.recommendation || item.detail));
  card.append(body);
  const impact = el('span', `impact${item.impact === 'Medium' ? ' medium' : ''}`, `${item.impact} impact`);
  card.append(impact);
  return card;
}

function createCheckRow(check) {
  const row = el('div', 'check-row-report');
  const statusLabel = check.status === 'good' ? 'Looks good' : check.status === 'partial' ? 'Partially detected' : 'Needs attention';
  row.append(el('div', `check-status ${check.status}`, statusLabel));
  const content = el('div', 'check-content');
  content.append(el('strong', '', check.title));
  content.append(el('p', '', check.detail));
  if (check.recommendation) content.append(el('p', 'fix-line', `Suggested fix: ${check.recommendation}`));
  row.append(content);
  return row;
}

function renderChecks(report) {
  const container = document.getElementById('check-groups');
  container.replaceChildren();
  report.categories.forEach((category, index) => {
    const group = document.createElement('details');
    group.className = 'check-group';
    if (index === 0) group.open = true;
    const summary = document.createElement('summary');
    const left = el('span', 'group-left');
    left.append(el('span', 'group-arrow', '›'));
    left.append(el('span', 'group-title', category.label));
    summary.append(left);
    summary.append(el('span', 'group-score', `${category.score}/100 · ${category.weight}% weight`));
    group.append(summary);
    const list = el('div', 'check-list');
    report.checks.filter((check) => check.category === category.id).forEach((check) => list.append(createCheckRow(check)));
    group.append(list);
    container.append(group);
  });
}

function renderReport(report) {
  currentReport = report;
  document.getElementById('report-site').textContent = report.website;
  document.getElementById('report-date').textContent = `Generated ${readableDate(report.generatedAt)} · Scan ID ${report.id.slice(0, 8)}`;
  document.getElementById('overall-score').textContent = report.overallScore;
  document.getElementById('grade-label').textContent = report.grade;
  document.getElementById('score-summary').textContent = `${report.summary.good} of ${report.summary.totalChecks} checks look good`;
  document.getElementById('score-progress').setAttribute('stroke-dashoffset', String(320 - (report.overallScore / 100) * 320));

  let headline = 'There are meaningful opportunities to improve your digital first impression.';
  if (report.overallScore >= 80) headline = 'Your website has a strong foundation. Now focus on the details that compound.';
  else if (report.overallScore >= 65) headline = 'You have a promising foundation — a few focused improvements could strengthen it.';
  else if (report.overallScore < 50) headline = 'Your website has several foundational opportunities worth addressing first.';
  document.getElementById('report-headline').textContent = headline;

  const stats = document.getElementById('mini-stats');
  stats.replaceChildren();
  const statItems = [
    ['good', report.summary.good, 'looks good'],
    ['partial', report.summary.partial, 'partially detected'],
    ['needsWork', report.summary.needsWork, 'need attention']
  ];
  statItems.forEach(([key, value, label]) => {
    const item = el('span');
    item.append(el('b', '', String(value)));
    item.append(document.createTextNode(label));
    stats.append(item);
  });

  const categoryGrid = document.getElementById('category-grid');
  categoryGrid.replaceChildren(...report.categories.map(createCategoryCard));

  const opportunityList = document.getElementById('opportunity-list');
  opportunityList.replaceChildren();
  if (report.actionItems.length) {
    report.actionItems.forEach((item, index) => opportunityList.append(createOpportunity(item, index)));
  } else {
    opportunityList.append(el('p', 'no-opportunities', 'All scanned checks passed. Continue monitoring the full site and keep educational content current.'));
  }

  renderChecks(report);
  const disclaimer = document.getElementById('report-disclaimer');
  disclaimer.replaceChildren();
  disclaimer.append(el('strong', '', 'How to interpret this report: '));
  disclaimer.append(document.createTextNode(report.limitations.join(' ')));

  formPanel.classList.add('hidden');
  loadingPanel.classList.add('hidden');
  reportPanel.classList.remove('hidden');
  reportPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  formError.textContent = '';
  if (!form.reportValidity()) return;

  const payload = {
    website: document.getElementById('website').value.trim(),
    fullName: document.getElementById('fullName').value.trim(),
    firmName: document.getElementById('firmName').value.trim(),
    email: document.getElementById('email').value.trim(),
    privacyAccepted: document.getElementById('privacyAccepted').checked,
    marketingOptIn: document.getElementById('marketingOptIn').checked
  };
  if (!payload.privacyAccepted) return showError('Please accept the privacy notice to continue.');

  submitButton.disabled = true;
  submitButton.querySelector('span').textContent = 'Running your audit…';
  formPanel.classList.add('hidden');
  loadingPanel.classList.remove('hidden');
  loadingPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });

  try {
    const response = await fetch('/api/audit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The audit could not be completed.');
    renderReport(result.report);
  } catch (error) {
    loadingPanel.classList.add('hidden');
    formPanel.classList.remove('hidden');
    submitButton.disabled = false;
    submitButton.querySelector('span').textContent = 'Run my free website audit';
    showError(error.message || 'Something went wrong. Please try again.');
    formPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
});

document.getElementById('new-audit').addEventListener('click', () => {
  currentReport = null;
  form.reset();
  formError.textContent = '';
  reportPanel.classList.add('hidden');
  formPanel.classList.remove('hidden');
  submitButton.disabled = false;
  submitButton.querySelector('span').textContent = 'Run my free website audit';
  document.getElementById('website').focus();
  document.getElementById('workspace').scrollIntoView({ behavior: 'smooth' });
});

document.getElementById('download-report').addEventListener('click', () => {
  if (!currentReport) return;
  const blob = new Blob([JSON.stringify(currentReport, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `advisor-growth-audit-${cleanFilename(currentReport.website)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
});

document.getElementById('print-report').addEventListener('click', () => {
  window.print();
});

async function loadConfig() {
  try {
    const response = await fetch('/api/config');
    if (!response.ok) return;
    const config = await response.json();
    const brand = config.brandName || 'Advisor Growth Audit';
    document.getElementById('brand-name').textContent = brand.toUpperCase();
    document.getElementById('footer-brand').textContent = brand;
    const cta = document.getElementById('report-cta');
    const ctaLink = document.getElementById('cta-link');
    if (config.ctaUrl && /^https:\/\//i.test(config.ctaUrl)) {
      ctaLink.href = config.ctaUrl;
      ctaLink.querySelector('b').textContent = '↗';
      ctaLink.firstChild.textContent = config.ctaLabel || 'Talk through your audit';
      cta.classList.remove('hidden');
    }
  } catch { /* The audit remains usable with default branding. */ }
}

document.getElementById('year').textContent = new Date().getFullYear();
loadConfig();
