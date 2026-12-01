'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzePage, gradeFor } = require('../src/audit');

const strongHtml = `<!doctype html><html><head>
<title>Independent Financial Planning | Example Advisory</title>
<meta name="description" content="Independent financial planning and wealth management for families and business owners. Schedule an introductory consultation with our advisory team today.">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="canonical" href="https://example.com/">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"FinancialService","name":"Example Advisory","address":{"@type":"PostalAddress","streetAddress":"1 Main Street"}}</script>
</head><body><header><nav><a href="/about">About</a><a href="/contact">Contact</a><a href="/privacy-policy">Privacy</a><a href="/services">Services</a><a href="/resources">Resources</a></nav></header>
<h1>Financial planning for the life you want</h1><h2>Wealth management</h2><h2>Retirement planning</h2><h2>Frequently asked questions</h2>
<p>Our financial advisory firm provides wealth management, investment management, and retirement planning. We are fiduciary financial advisors. Our CFP and CFA professionals help families plan for the future. Contact our team at advisor@example.com or +1 555 555 5555. Read our Form ADV and Form CRS disclosures. Schedule a consultation today. ${'Helpful planning information for families and business owners. '.repeat(30)}</p>
<form><input name="email"></form><img src="team.jpg" alt="Our advisory team"><a href="/contact">Schedule a consultation</a>
</body></html>`;

test('analyzes a page and returns weighted categories and checks', () => {
  const report = analyzePage(strongHtml, 'https://example.com/', {
    robots: { status: 200, body: 'User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml' },
    sitemap: { status: 200, body: '<urlset><url><loc>https://example.com/</loc></url></urlset>' }
  });
  assert.equal(report.categories.length, 4);
  assert.equal(report.checks.length, 33);
  assert.ok(report.overallScore >= 0 && report.overallScore <= 100);
  assert.ok(report.categories.every((item) => item.score >= 0 && item.score <= 100));
  assert.equal(report.website, 'https://example.com/');
  assert.ok(report.checks.some((item) => item.id === 'identity-schema' && item.status === 'good'));
});

test('grades scores with stable labels', () => {
  assert.equal(gradeFor(95), 'Excellent');
  assert.equal(gradeFor(83), 'Strong');
  assert.equal(gradeFor(70), 'Promising');
  assert.equal(gradeFor(55), 'Needs attention');
  assert.equal(gradeFor(20), 'High opportunity');
});
