'use strict';

/**
 * config.js — Environment-driven configuration for Neara Downloader Engine
 * Reads COBALT_API_URL, COBALT_API_KEY, DOWNLOAD_MAX_MB, DOWNLOAD_TIMEOUT, DOWNLOAD_CONCURRENT_LIMIT
 */

const path = require('path');
const coreConfig = require('../../config');

function parsePositiveInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

const HOST_ALLOWLISTS = Object.freeze({
  youtube: ['youtube.com', 'youtu.be', 'music.youtube.com', 'm.youtube.com'],
  tiktok: ['tiktok.com', 'vt.tiktok.com', 'vm.tiktok.com', 'm.tiktok.com'],
  instagram: ['instagram.com', 'instagr.am'],
  facebook: ['facebook.com', 'fb.watch', 'fb.com', 'm.facebook.com', 'web.facebook.com'],
  pinterest: ['pinterest.com', 'pin.it', 'id.pinterest.com', 'www.pinterest.com'],
  twitter: ['twitter.com', 'x.com', 'fxtwitter.com', 'vxtwitter.com', 'mobile.twitter.com', 'mobile.x.com'],
  mediafire: ['mediafire.com'],
});

const PLATFORM_LABELS = Object.freeze({
  youtube: 'YouTube',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook',
  pinterest: 'Pinterest',
  twitter: 'Twitter/X',
  mediafire: 'MediaFire',
});

const MANUAL_WEB_REFERENCES = Object.freeze({
  ytmp3: [
    'https://vidssave.com/youtube-audio-downloader-6ev',
    'https://savefrom.co.id/youtube-music-downloader',
  ],
  ytmp4: [
    'https://savefrom.co.id/youtube-to-mp4-2cw',
    'https://youtubemp4.one/id/',
  ],
  youtube: [
    'https://savefrom.co.id/youtube-to-mp4-2cw',
    'https://vidssave.com/youtube-audio-downloader-6ev',
  ],
  tiktok: ['https://tiktokio.com/'],
  instagram: ['https://fastdl.app/en5IW'],
  facebook: ['https://fdown.net/'],
  pinterest: ['https://ssspin.io/'],
  mediafire: ['https://izoomer.app/mediafire-downloader'],
  twitter: ['https://ssstwitter.com/'],
});

const ALLOWED_MEDIA_PREFIXES = ['audio/', 'video/', 'image/', 'application/'];

function getRuntimeConfig() {
  const maxMb = parsePositiveInt(process.env.DOWNLOAD_MAX_MB, 25, 1, 50);
  const timeoutMs = parsePositiveInt(process.env.DOWNLOAD_TIMEOUT, 60_000, 5_000, 120_000);
  const concurrentLimit = parsePositiveInt(process.env.DOWNLOAD_CONCURRENT_LIMIT, 2, 1, 10);
  const cobaltUrl = String(process.env.COBALT_API_URL || '').trim().replace(/\/+$/, '');
  const cobaltKey = String(process.env.COBALT_API_KEY || '').trim();

  return {
    maxMb,
    maxBytes: maxMb * 1024 * 1024,
    timeoutMs,
    concurrentLimit,
    cobaltUrl: cobaltUrl || null,
    cobaltKey: cobaltKey || null,
    cacheTtlMs: 5 * 60_000, // 5 minutes metadata-only cache
    tempStaleMs: 10 * 60_000, // 10 minutes stale temp file sweep
    tempDir: path.resolve(coreConfig.paths.temp),
    userCooldownMs: 8_000, // Standard user cooldown
    premiumCooldownMs: 3_000, // Premium user shorter cooldown
  };
}

module.exports = {
  HOST_ALLOWLISTS,
  PLATFORM_LABELS,
  MANUAL_WEB_REFERENCES,
  ALLOWED_MEDIA_PREFIXES,
  getRuntimeConfig,
};
