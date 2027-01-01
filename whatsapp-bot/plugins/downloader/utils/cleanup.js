'use strict';

/**
 * cleanup.js — Safe temporary file manager & expired file sweeper inside whatsapp-bot/temp/
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getRuntimeConfig } = require('../config');

function ensureTempDir() {
  const { tempDir } = getRuntimeConfig();
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }
  return tempDir;
}

function createTempFilePath(ext = 'bin') {
  const tempDir = ensureTempDir();
  const cleanExt = String(ext || 'bin').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'bin';
  const name = `dl-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${cleanExt}`;
  const fullPath = path.resolve(tempDir, name);
  if (!fullPath.startsWith(tempDir + path.sep)) {
    throw new Error('Path file sementara di luar direktori yang diizinkan.');
  }
  return fullPath;
}

async function removeTempFile(filePath) {
  if (!filePath) return;
  try {
    const { tempDir } = getRuntimeConfig();
    const resolved = path.resolve(filePath);
    if (resolved.startsWith(tempDir + path.sep) && fs.existsSync(resolved)) {
      await fs.promises.unlink(resolved);
    }
  } catch {
    // ignore cleanup error
  }
}

async function sweepStaleTempFiles() {
  try {
    const { tempDir, tempStaleMs } = getRuntimeConfig();
    if (!fs.existsSync(tempDir)) return 0;
    const now = Date.now();
    let removed = 0;
    for (const file of fs.readdirSync(tempDir)) {
      if (!file.startsWith('dl-')) continue;
      const full = path.resolve(tempDir, file);
      if (!full.startsWith(tempDir + path.sep)) continue;
      try {
        const st = fs.statSync(full);
        if (st.isFile() && now - st.mtimeMs > tempStaleMs) {
          await fs.promises.unlink(full);
          removed++;
        }
      } catch {
        // ignore transient file error
      }
    }
    return removed;
  } catch {
    return 0;
  }
}

module.exports = {
  ensureTempDir,
  createTempFilePath,
  removeTempFile,
  sweepStaleTempFiles,
};
