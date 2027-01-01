'use strict';

/**
 * formatter.js — Standardized response formatting for Neara Downloader Engine
 */

const { formatBytes } = require('../../../lib/httpSafe');
const { PLATFORM_LABELS, MANUAL_WEB_REFERENCES } = require('../config');

function detectFormatLabel(mimeType, fileName, fallbackType) {
  const name = String(fileName || '').toLowerCase();
  const extMatch = name.match(/\.([a-z0-9]{2,5})$/);
  if (extMatch) return extMatch[1].toUpperCase();
  const mime = String(mimeType || '').toLowerCase();
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'MP3';
  if (mime.includes('mp4')) return 'MP4';
  if (mime.includes('webm')) return 'WEBM';
  if (mime.includes('png')) return 'PNG';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'JPG';
  if (mime.includes('webp')) return 'WEBP';
  if (fallbackType === 'audio') return 'AUDIO';
  if (fallbackType === 'video') return 'VIDEO';
  if (fallbackType === 'image') return 'IMAGE';
  return 'FILE';
}

function formatSuccess({ platform, title, mimeType, fileName, type, sizeBytes, provider, slideCount = 0, totalSlides = 0 }) {
  const label = PLATFORM_LABELS[platform] || platform || 'Media';
  const cleanTitle = String(title || 'Media Publik').trim().slice(0, 120);
  const baseFormat = detectFormatLabel(mimeType, fileName, type);
  const format =
    slideCount > 1
      ? totalSlides > slideCount
        ? `${baseFormat} (${slideCount} dari ${totalSlides} Foto)`
        : `${baseFormat} (${slideCount} Foto)`
      : baseFormat;
  const lines = [
    '「 NEARA DOWNLOADER 」',
    `Platform : ${label}`,
    'Status   : Berhasil',
    `Judul    : ${cleanTitle}`,
    `Format   : ${format}`,
    `Ukuran   : ${formatBytes(sizeBytes)}`,
  ];
  if (provider) {
    lines.push(`Sumber   : ${provider}`);
  }
  lines.push('', 'Sedang mengirim media...');
  return lines.join('\n');
}

function formatError(platform, reason, options = {}) {
  const label = PLATFORM_LABELS[platform] || platform || 'Umum';
  const lines = [
    '「 NEARA DOWNLOADER 」',
    `Platform : ${label}`,
    'Status   : Gagal',
    `Penyebab : ${String(reason || 'Tidak dapat memproses tautan tersebut.').trim()}`,
  ];
  const refKey = options.refKey || platform;
  const refs = options.showManualRefs !== false ? MANUAL_WEB_REFERENCES[refKey] || [] : [];
  if (refs.length > 0) {
    lines.push('', 'Alternatif unduh manual lewat browser:');
    for (const ref of refs) {
      lines.push(`• ${ref}`);
    }
  }
  return lines.join('\n');
}

function formatSearchInfo({ title, author, duration, views, url, note, manualRefs = [] }) {
  const lines = [
    '「 NEARA DOWNLOADER 」',
    'Platform : YouTube',
    'Status   : Ditemukan',
    `Judul    : ${String(title || '-').trim().slice(0, 120)}`,
    `Channel  : ${author || '-'}`,
    `Durasi   : ${duration || '-'}`,
    `Tayangan : ${views ? Number(views).toLocaleString('id-ID') : '-'}`,
    `Tautan   : ${url}`,
  ];
  if (note) {
    lines.push('', note);
  }
  if (Array.isArray(manualRefs) && manualRefs.length > 0) {
    lines.push('', 'Alternatif unduh audio lewat browser:');
    for (const ref of manualRefs) {
      lines.push(`• ${ref}`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  detectFormatLabel,
  formatSuccess,
  formatError,
  formatSearchInfo,
};
