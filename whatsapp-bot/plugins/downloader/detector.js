'use strict';

/**
 * detector.js — Platform detector delegating to each adapter's canHandle(url)
 */

const youtube = require('./adapters/youtube');
const tiktok = require('./adapters/tiktok');
const instagram = require('./adapters/instagram');
const facebook = require('./adapters/facebook');
const pinterest = require('./adapters/pinterest');
const twitter = require('./adapters/twitter');
const mediafire = require('./adapters/mediafire');

const ADAPTERS = [youtube, tiktok, instagram, facebook, pinterest, twitter, mediafire];

function detectAdapter(url) {
  const input = String(url || '').trim();
  if (!input) return null;
  for (const adapter of ADAPTERS) {
    try {
      if (adapter.canHandle(input)) return adapter;
    } catch {
      // skip invalid URLs gracefully
    }
  }
  return null;
}

function getAdapterByPlatform(platform) {
  const key = String(platform || '').toLowerCase().trim();
  return ADAPTERS.find((a) => a.platform === key) || null;
}

function listPlatforms() {
  return ADAPTERS.map((a) => a.platform);
}

module.exports = {
  ADAPTERS,
  detectAdapter,
  getAdapterByPlatform,
  listPlatforms,
};
