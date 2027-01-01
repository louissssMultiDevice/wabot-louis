'use strict';

/**
 * httpSafe.js — Safe outbound HTTP utility for Neara Bot
 * Features: URL scheme validation, private/loopback IP blocking (including DNS check),
 * redirect hop validation, AbortController timeouts, and streaming max-byte limits.
 */

const dns = require('dns').promises;
const net = require('net');

const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_BYTES = Math.max(1, Number(process.env.DOWNLOAD_MAX_MB || 25)) * 1024 * 1024;
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function isPrivateOrLoopbackIp(ip) {
  if (!ip) return true;
  const normalized = String(ip).trim().toLowerCase().replace(/^\[|\]$/g, '');

  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrLoopbackIp(normalized.slice(7));
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (version === 6) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    if (normalized.startsWith('ff')) return true;
    return false;
  }

  return true;
}

function hostMatchesAllowlist(hostname, allowedHosts) {
  if (!allowedHosts || allowedHosts.length === 0) return true;
  const lower = String(hostname || '').toLowerCase();
  return allowedHosts.some((allowed) => {
    const target = String(allowed || '').toLowerCase();
    return lower === target || lower.endsWith('.' + target);
  });
}

function parseAndValidateUrl(rawUrl, { allowedHosts = null } = {}) {
  const input = String(rawUrl || '').trim();
  if (!input) {
    throw new Error('URL tidak boleh kosong.');
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error('Format URL tidak valid. Pastikan diawali https:// atau http://');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Hanya URL dengan protokol http:// atau https:// yang diizinkan.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Akses ke alamat lokal atau internal ditolak.');
  }
  if (net.isIP(hostname) && isPrivateOrLoopbackIp(hostname)) {
    throw new Error('Akses ke alamat IP privat atau loopback ditolak.');
  }
  if (allowedHosts && !hostMatchesAllowlist(hostname, allowedHosts)) {
    throw new Error(`Domain "${hostname}" tidak didukung untuk perintah ini.`);
  }
  return parsed;
}

async function assertPublicHost(parsedUrl) {
  const hostname = parsedUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(hostname)) {
    if (isPrivateOrLoopbackIp(hostname)) {
      throw new Error('Akses ke alamat IP privat atau loopback ditolak.');
    }
    return;
  }
  let records;
  try {
    records = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error(`Gagal menyelesaikan domain "${hostname}".`);
  }
  if (!Array.isArray(records) || records.length === 0) {
    throw new Error(`Domain "${hostname}" tidak dapat dijangkau.`);
  }
  for (const rec of records) {
    if (isPrivateOrLoopbackIp(rec.address)) {
      throw new Error('Akses ke tujuan jaringan privat atau internal ditolak.');
    }
  }
}

async function readStreamWithLimit(response, maxBytes) {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > 0 && contentLength > maxBytes) {
    const mb = (contentLength / (1024 * 1024)).toFixed(1);
    const limitMb = (maxBytes / (1024 * 1024)).toFixed(0);
    throw new Error(`Ukuran file (${mb} MB) melebihi batas maksimal ${limitMb} MB.`);
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > maxBytes) {
      const limitMb = (maxBytes / (1024 * 1024)).toFixed(0);
      throw new Error(`Ukuran file melebihi batas maksimal ${limitMb} MB.`);
    }
    return buf;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      const limitMb = (maxBytes / (1024 * 1024)).toFixed(0);
      throw new Error(`Ukuran file melebihi batas maksimal ${limitMb} MB.`);
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/**
 * Perform a validated outbound HTTP request with redirect checks, timeout, and size cap.
 */
async function safeFetch(rawUrl, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body = undefined,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    allowedHosts = null,
    redirectAllowedHosts = null,
    maxRedirects = 5,
    followRedirects = true,
  } = options;

  let currentUrl = parseAndValidateUrl(rawUrl, { allowedHosts });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('TIMEOUT')), timeoutMs);

  try {
    let redirects = 0;
    while (true) {
      await assertPublicHost(currentUrl);
      const res = await fetch(currentUrl.toString(), {
        method,
        headers: {
          'User-Agent': DEFAULT_UA,
          ...headers,
        },
        body: redirects === 0 ? body : undefined,
        redirect: 'manual',
        signal: controller.signal,
      });

      const isRedirect = res.status >= 300 && res.status < 400;
      if (isRedirect && followRedirects) {
        const location = res.headers.get('location');
        if (!location) return { response: res, finalUrl: currentUrl.toString() };
        if (redirects >= maxRedirects) {
          throw new Error('Terlalu banyak pengalihan (redirect) pada URL tersebut.');
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = parseAndValidateUrl(nextUrl, {
          allowedHosts: redirectAllowedHosts,
        });
        redirects++;
        continue;
      }

      return { response: res, finalUrl: currentUrl.toString() };
    }
  } catch (err) {
    if (err?.name === 'AbortError' || String(err?.message || '').includes('TIMEOUT')) {
      throw new Error(`Waktu koneksi habis (${Math.round(timeoutMs / 1000)} detik). Silakan coba lagi.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(rawUrl, options = {}) {
  const maxBytes = options.maxBytes || 2 * 1024 * 1024;
  const { response, finalUrl } = await safeFetch(rawUrl, {
    ...options,
    headers: { Accept: 'application/json', ...(options.headers || {}) },
  });
  if (!response.ok) {
    throw new Error(`Permintaan ke layanan gagal (HTTP ${response.status}).`);
  }
  const buf = await readStreamWithLimit(response, maxBytes);
  try {
    return { data: JSON.parse(buf.toString('utf8')), finalUrl, status: response.status };
  } catch {
    throw new Error('Respons dari layanan tidak berupa JSON yang valid.');
  }
}

async function fetchText(rawUrl, options = {}) {
  const maxBytes = options.maxBytes || 3 * 1024 * 1024;
  const { response, finalUrl } = await safeFetch(rawUrl, options);
  if (!response.ok) {
    throw new Error(`Permintaan ke layanan gagal (HTTP ${response.status}).`);
  }
  const buf = await readStreamWithLimit(response, maxBytes);
  return { text: buf.toString('utf8'), finalUrl, status: response.status, headers: response.headers };
}

async function fetchBuffer(rawUrl, options = {}) {
  const maxBytes = options.maxBytes || DEFAULT_MAX_BYTES;
  const { response, finalUrl } = await safeFetch(rawUrl, options);
  if (!response.ok) {
    throw new Error(`Gagal mengunduh file (HTTP ${response.status}).`);
  }
  const buffer = await readStreamWithLimit(response, maxBytes);
  return {
    buffer,
    finalUrl,
    status: response.status,
    contentType: response.headers.get('content-type') || 'application/octet-stream',
    contentDisposition: response.headers.get('content-disposition') || '',
  };
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_BYTES,
  isPrivateOrLoopbackIp,
  parseAndValidateUrl,
  assertPublicHost,
  safeFetch,
  fetchJson,
  fetchText,
  fetchBuffer,
  formatBytes,
};
