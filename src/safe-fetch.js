'use strict';

const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');

const MAX_BYTES = 1_500_000;
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_REDIRECTS = 4;

function ipv4ToInt(ip) {
  return ip.split('.').reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
}

function inCidr(ip, base, bits) {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

function isPublicIPv4(ip) {
  if (net.isIP(ip) !== 4) return false;
  const blocked = [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10],
    ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
    ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
    ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]
  ];
  return !blocked.some(([base, bits]) => inCidr(ip, base, bits));
}

function validatePublicUrl(input) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new Error('Enter a valid website URL, such as https://example.com.');
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only http:// and https:// website URLs are supported.');
  }
  if (url.username || url.password) {
    throw new Error('Website URLs must not contain login credentials.');
  }
  if (url.port && !((url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80'))) {
    throw new Error('Only standard website ports (80 and 443) are supported.');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error('Please enter a publicly accessible website.');
  }
  const ipVersion = net.isIP(hostname);
  if (ipVersion === 6) {
    throw new Error('IPv6 literal addresses are not supported. Enter the website domain instead.');
  }
  if (ipVersion === 4 && !isPublicIPv4(hostname)) {
    throw new Error('Private or reserved IP addresses cannot be scanned.');
  }
  url.hash = '';
  return url;
}

function secureLookup(hostname, options, callback) {
  const normalized = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(normalized) === 4) {
    if (!isPublicIPv4(normalized)) return callback(new Error('Private or reserved IP address blocked.'));
    if (options && options.all) return callback(null, [{ address: normalized, family: 4 }]);
    return callback(null, normalized, 4);
  }
  if (net.isIP(normalized) === 6) return callback(new Error('IPv6 destinations are not supported.'));

  dns.lookup(normalized, { all: true, family: 4, verbatim: true }, (error, records) => {
    if (error) return callback(error);
    if (!records || records.length === 0) return callback(new Error('The website domain did not resolve to a public IPv4 address.'));
    if (records.some((record) => !isPublicIPv4(record.address))) {
      return callback(new Error('The website domain resolves to a private or reserved address and cannot be scanned.'));
    }
    if (options && options.all) return callback(null, records);
    return callback(null, records[0].address, 4);
  });
}

function requestOnce(url) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(url, {
      method: 'GET',
      lookup: secureLookup,
      servername: net.isIP(url.hostname) ? undefined : url.hostname,
      headers: {
        'User-Agent': 'AdvisorGrowthAudit/1.0 (+public website metadata audit)',
        'Accept': 'text/html, text/plain, application/xml;q=0.9, */*;q=0.5',
        'Accept-Encoding': 'identity',
        'Connection': 'close'
      }
    }, (response) => {
      const status = response.statusCode || 0;
      const location = response.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        response.resume();
        return resolve({ redirect: location, status });
      }

      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          request.destroy(new Error('The website response is larger than the 1.5 MB scan limit.'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve({
        status,
        headers: response.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }));
    });

    request.setTimeout(REQUEST_TIMEOUT_MS, () => request.destroy(new Error('The website took too long to respond.')));
    request.on('error', reject);
    request.end();
  });
}

async function safeFetchText(input, options = {}) {
  const maxRedirects = options.maxRedirects ?? MAX_REDIRECTS;
  let url = validatePublicUrl(input);
  for (let redirectCount = 0; redirectCount <= maxRedirects; redirectCount += 1) {
    const result = await requestOnce(url);
    if (!result.redirect) {
      return { ...result, finalUrl: url.toString() };
    }
    if (redirectCount === maxRedirects) throw new Error('The website redirected too many times.');
    url = validatePublicUrl(new URL(result.redirect, url).toString());
  }
  throw new Error('Unable to fetch the website.');
}

module.exports = { isPublicIPv4, validatePublicUrl, safeFetchText };
