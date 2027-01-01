/**
 * Reliable file downloader that works inside sandboxed iframes and handles
 * large PNG/PDF files (>2 MB) where `<a href="data:...">` fails silently in Chromium.
 */
import { adminFetch } from './adminFetch';

export async function downloadFile(url: string, fileName: string): Promise<void> {
  if (!url) throw new Error('Tautan file tidak tersedia.');

  let blob: Blob;
  if (url.startsWith('data:')) {
    const commaIdx = url.indexOf(',');
    if (commaIdx === -1) throw new Error('Format data file tidak valid.');
    const meta = url.slice(5, commaIdx);
    const body = url.slice(commaIdx + 1);
    const mimeMatch = meta.match(/^([^;]+)/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
    const isBase64 = meta.includes(';base64');

    if (isBase64) {
      const bin = atob(body.replace(/\s+/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      blob = new Blob([bytes], { type: mimeType });
    } else {
      blob = new Blob([decodeURIComponent(body)], { type: mimeType });
    }
  } else {
    const res = await adminFetch(url);
    if (!res.ok) throw new Error('Gagal mengunduh file dari server.');
    blob = await res.blob();
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName || 'download';
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();

  window.setTimeout(() => {
    document.body.removeChild(link);
    URL.revokeObjectURL(objectUrl);
  }, 1500);
}
