'use strict';

/**
 * plugins/productivity/splitBill.js — Split Bill & Struk Nongkrong (.splitbill / .patungan)
 * - Manual itemized mode with tax/service/delivery/discount & @mentions
 * - Quick even split mode
 * - OCR receipt scanning (reuses plugins/ocr.js)
 * - Debt simplification (minimum transfers)
 * - Aesthetic torn-edge thermal receipt PNG with Apple Color Emojis
 */

const sharp = require('sharp');
const db = require('../../database/db');
const { section, kvLines } = require('../../lib/formatter');
const { generateId } = require('../../lib/helpers');
const { getAttachedMedia, downloadMediaBuffer } = require('../../lib/mediaInput');
const { injectAppleEmojisInSvg } = require('../../lib/appleEmoji');

const FONT_FAMILY = 'DejaVu Sans, Arial, sans-serif';
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

function esc(str) {
  return String(str || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatRp(amount) {
  const n = Math.round(Number(amount) || 0);
  const sign = n < 0 ? '-' : '';
  return `${sign}Rp${Math.abs(n).toLocaleString('id-ID')}`;
}

function parseMoney(raw) {
  if (!raw) return null;
  let s = String(raw).trim().toLowerCase().replace(/^rp\.?\s*/i, '');
  let mult = 1;
  if (/(?:rb|ribu|k)$/i.test(s)) {
    mult = 1000;
    s = s.replace(/(?:rb|ribu|k)$/i, '').trim();
  } else if (/(?:jt|juta|m)$/i.test(s)) {
    mult = 1_000_000;
    s = s.replace(/(?:jt|juta|m)$/i, '').trim();
  }
  if (mult > 1) {
    s = s.replace(',', '.');
    const v = parseFloat(s);
    if (!Number.isFinite(v) || v < 0) return null;
    return Math.round(v * mult);
  }
  // Remove thousand separators like 25.000 or 25,000
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) {
    s = s.replace(/[.,]/g, '');
  } else {
    s = s.replace(/[^\d.-]/g, '');
  }
  const v = parseFloat(s);
  if (!Number.isFinite(v) || v < 0) return null;
  return Math.round(v);
}

function normalizePersonName(token) {
  const clean = String(token || '').replace(/^@+/, '').replace(/[,;:]+$/, '').trim();
  if (!clean) return '';
  if (/^\d{8,}$/.test(clean)) return clean.slice(-4);
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function parseSplitBillInput(rawText, defaultPayer = 'Aku') {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return null;

  let title = 'Patungan Nongkrong';
  const items = [];
  let taxPct = 0;
  let taxFlat = 0;
  let servicePct = 0;
  let deliveryFee = 0;
  let discountPct = 0;
  let discountFlat = 0;
  const payers = new Map(); // name -> amount (0 means full payer marker)
  const mentionedPeople = new Set();

  // Check if single-line quick even split: e.g. "bagi 4 185k Ngopi" or "185k @Budi @Siti @Ani Ngopi"
  if (lines.length === 1) {
    const evenMatch = lines[0].match(/^(?:bagi|even)\s+(\d+)\s+(?:rp\.?\s*)?([\d.,]+(?:k|rb|ribu|jt)?)(?:\s+(.+))?$/i);
    if (evenMatch) {
      const count = Math.max(2, Math.min(30, Number(evenMatch[1])));
      const total = parseMoney(evenMatch[2]);
      if (total && total > 0) {
        const billTitle = (evenMatch[3] || 'Patungan Rata').trim();
        const people = Array.from({ length: count }, (_, i) => `Orang ${i + 1}`);
        return {
          title: billTitle,
          items: [{ name: billTitle, price: total, people }],
          taxPct: 0,
          taxFlat: 0,
          servicePct: 0,
          deliveryFee: 0,
          discountPct: 0,
          discountFlat: 0,
          payers: new Map([[defaultPayer, total]]),
          allPeople: people,
          isEvenSplit: true,
        };
      }
    }

    const tagEven = lines[0].match(/^(?:rp\.?\s*)?([\d.,]+(?:k|rb|ribu|jt)?)\s+((?:@\S+\s*){2,})(.*)$/i);
    if (tagEven) {
      const total = parseMoney(tagEven[1]);
      const names = (tagEven[2].match(/@\S+/g) || []).map(normalizePersonName).filter(Boolean);
      const uniqueNames = [...new Set(names)];
      if (total && total > 0 && uniqueNames.length >= 2) {
        const billTitle = (tagEven[3] || 'Patungan Rata').trim() || 'Patungan Rata';
        return {
          title: billTitle,
          items: [{ name: billTitle, price: total, people: uniqueNames }],
          taxPct: 0,
          taxFlat: 0,
          servicePct: 0,
          deliveryFee: 0,
          discountPct: 0,
          discountFlat: 0,
          payers: new Map([[defaultPayer, total]]),
          allPeople: uniqueNames,
          isEvenSplit: true,
        };
      }
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Title override
    const titleMatch = line.match(/^(?:judul|title|tempat|nama)\s*[:=]\s*(.+)$/i);
    if (titleMatch) {
      title = titleMatch[1].trim().slice(0, 38);
      continue;
    }

    // Tax / PPN / PB1
    const taxMatch = line.match(/^(?:pajak|tax|ppn|pb1)\s*[:=]?\s*(?:rp\.?\s*)?([\d.,]+(?:k|rb|jt)?)(%?)$/i);
    if (taxMatch) {
      const val = taxMatch[2] === '%' ? parseFloat(taxMatch[1].replace(',', '.')) : parseMoney(taxMatch[1]);
      if (taxMatch[2] === '%' && Number.isFinite(val)) taxPct += val;
      else if (val) taxFlat += val;
      continue;
    }

    // Service charge
    const svcMatch = line.match(/^(?:servis|service|svc)\s*[:=]?\s*([\d.,]+)(%?)$/i);
    if (svcMatch) {
      const val = parseFloat(svcMatch[1].replace(',', '.'));
      if (Number.isFinite(val)) servicePct += val;
      continue;
    }

    // Ongkir / Delivery
    const delMatch = line.match(/^(?:ongkir|delivery|kirim|biaya)\s*[:=]?\s*(?:rp\.?\s*)?([\d.,]+(?:k|rb|jt)?)$/i);
    if (delMatch) {
      const val = parseMoney(delMatch[1]);
      if (val) deliveryFee += val;
      continue;
    }

    // Discount / Promo
    const discMatch = line.match(/^(?:diskon|discount|disc|promo|voucher)\s*[:=]?\s*-?(?:rp\.?\s*)?([\d.,]+(?:k|rb|jt)?)(%?)$/i);
    if (discMatch) {
      const val = discMatch[2] === '%' ? parseFloat(discMatch[1].replace(',', '.')) : parseMoney(discMatch[1]);
      if (discMatch[2] === '%' && Number.isFinite(val)) discountPct += val;
      else if (val) discountFlat += val;
      continue;
    }

    // Payer line: e.g. "bayar @Budi" or "talang @Budi 100k"
    const payMatch = line.match(/^(?:bayar|dibayar|talang|payer)\s+(@?\S+)(?:\s+(?:rp\.?\s*)?([\d.,]+(?:k|rb|jt)?))?$/i);
    if (payMatch) {
      const pName = normalizePersonName(payMatch[1]);
      const pAmt = payMatch[2] ? parseMoney(payMatch[2]) : null;
      if (pName) {
        mentionedPeople.add(pName);
        payers.set(pName, pAmt || 0);
      }
      continue;
    }

    // Line item with optional qty & price & @people or "semua"
    const priceTokenRe = /(?:^|\s)(?:rp\.?\s*)?(\d+(?:[.,]\d{3})+|\d+(?:[.,]\d+)?(?:k|rb|ribu|jt)|\d{4,})(?=\s|$)/i;
    const pm = line.match(priceTokenRe);
    if (pm) {
      const unitOrTotal = parseMoney(pm[1]);
      if (unitOrTotal && unitOrTotal > 0) {
        const idx = line.indexOf(pm[0]);
        let before = line.slice(0, idx).trim();
        const after = line.slice(idx + pm[0].length).trim();

        // Check leading quantity e.g. "2x Kopi"
        let qty = 1;
        const qtyMatch = before.match(/^(\d+)\s*[xX×]\s+(.+)$/);
        if (qtyMatch) {
          qty = Math.max(1, Math.min(50, Number(qtyMatch[1])));
          before = qtyMatch[2].trim();
        }
        const itemName = (before || 'Menu').slice(0, 34);

        const isAll = /\b(?:semua|all|bareng|rata)\b/i.test(after);
        const tagMatches = after.match(/@[^\s,]+/g) || [];
        const people = tagMatches.map(normalizePersonName).filter(Boolean);
        people.forEach((p) => mentionedPeople.add(p));

        items.push({
          name: qty > 1 ? `${qty}x ${itemName}` : itemName,
          price: qty > 1 && before ? unitOrTotal * qty : unitOrTotal,
          people: people.length > 0 ? [...new Set(people)] : isAll ? ['__ALL__'] : [],
        });
        continue;
      }
    }

    // First unmatched line without a price becomes the receipt title
    if (i === 0 && items.length === 0) {
      title = line.slice(0, 38);
    }
  }

  if (items.length === 0) return null;

  const allPeople = [...mentionedPeople];
  if (allPeople.length === 0) {
    allPeople.push(defaultPayer);
  }

  // Resolve __ALL__ and unassigned items
  for (const item of items) {
    if (item.people.length === 0 || item.people.includes('__ALL__')) {
      item.people = [...allPeople];
    }
  }

  return {
    title,
    items,
    taxPct,
    taxFlat,
    servicePct,
    deliveryFee,
    discountPct,
    discountFlat,
    payers,
    allPeople,
    isEvenSplit: false,
  };
}

function parseReceiptTextFromOcr(ocrText) {
  const lines = String(ocrText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 3);

  const items = [];
  let title = 'Struk Belanja';
  let taxFlat = 0;
  let serviceFlat = 0;
  let discountFlat = 0;
  let detectedTotal = 0;

  const ignoreRe = /^(?:total|subtotal|sub\s*total|grand\s*total|tunai|cash|kembali|change|kembalian|qris|debit|card|bca|mandiri|bri|ovo|gopay|dana|tanggal|date|kasir|cashier|table|meja|order|no\.|telp|jl\.|terima\s*kasih|thank)/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i <= 2 && !/\d{3,}/.test(line) && /^[A-Za-z0-9\s.&'-]{3,36}$/.test(line)) {
      title = line.slice(0, 34);
      continue;
    }

    const priceMatch = line.match(/(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{4,6})\s*$/i);
    if (!priceMatch) continue;
    const price = parseMoney(priceMatch[1]);
    if (!price || price < 500 || price > 25_000_000) continue;

    const label = line.slice(0, priceMatch.index).replace(/[:\-]+$/, '').trim();
    if (!label) continue;

    if (/(?:grand\s*total|^total\b)/i.test(label)) {
      detectedTotal = Math.max(detectedTotal, price);
      continue;
    }
    if (/(?:pajak|tax|ppn|pb1)/i.test(label)) {
      taxFlat += price;
      continue;
    }
    if (/(?:servis|service|svc)/i.test(label)) {
      serviceFlat += price;
      continue;
    }
    if (/(?:diskon|disc|promo|potongan)/i.test(label)) {
      discountFlat += price;
      continue;
    }
    if (ignoreRe.test(label)) continue;

    items.push({
      name: label.replace(/\s+/g, ' ').slice(0, 32),
      price,
    });
  }

  return { title, items, taxFlat, serviceFlat, discountFlat, detectedTotal };
}

function computeSplitBill(parsed, defaultPayer = 'Aku') {
  const subtotal = parsed.items.reduce((sum, it) => sum + Number(it.price || 0), 0);
  const serviceAmount = Math.round(subtotal * (Number(parsed.servicePct || 0) / 100));
  const taxBase = subtotal + serviceAmount;
  const taxAmount = Math.round(taxBase * (Number(parsed.taxPct || 0) / 100)) + Number(parsed.taxFlat || 0);
  const deliveryAmount = Number(parsed.deliveryFee || 0);
  const discountAmount = Math.round(subtotal * (Number(parsed.discountPct || 0) / 100)) + Number(parsed.discountFlat || 0);
  const grandTotal = Math.max(0, subtotal + serviceAmount + taxAmount + deliveryAmount - discountAmount);

  // Base shares per person
  const personSub = new Map();
  for (const p of parsed.allPeople) personSub.set(p, 0);

  for (const item of parsed.items) {
    const shareCount = Math.max(1, item.people.length);
    const each = item.price / shareCount;
    for (const p of item.people) {
      personSub.set(p, (personSub.get(p) || 0) + each);
    }
  }

  // Distribute extras/discounts proportionally to each person's subtotal
  const ratioBase = subtotal > 0 ? subtotal : 1;
  const personFinal = new Map();
  let runningTotal = 0;
  const orderedPeople = [...personSub.keys()];

  orderedPeople.forEach((p, idx) => {
    const base = personSub.get(p) || 0;
    const weight = subtotal > 0 ? base / ratioBase : 1 / Math.max(1, orderedPeople.length);
    const rawTotal = base + (serviceAmount + taxAmount + deliveryAmount - discountAmount) * weight;
    const rounded = idx === orderedPeople.length - 1 ? Math.max(0, grandTotal - runningTotal) : Math.max(0, Math.round(rawTotal));
    personFinal.set(p, rounded);
    runningTotal += rounded;
  });

  // Resolve payers
  const paidMap = new Map();
  for (const p of orderedPeople) paidMap.set(p, 0);

  if (!parsed.payers || parsed.payers.size === 0) {
    paidMap.set(defaultPayer, grandTotal);
    if (!personFinal.has(defaultPayer)) personFinal.set(defaultPayer, 0);
  } else {
    let explicitSum = 0;
    const unmarked = [];
    for (const [payer, amt] of parsed.payers.entries()) {
      if (!personFinal.has(payer)) personFinal.set(payer, 0);
      if (amt > 0) {
        paidMap.set(payer, amt);
        explicitSum += amt;
      } else {
        unmarked.push(payer);
      }
    }
    if (unmarked.length > 0) {
      const rem = Math.max(0, grandTotal - explicitSum);
      const eachPaid = Math.round(rem / unmarked.length);
      unmarked.forEach((u, i) => {
        paidMap.set(u, i === unmarked.length - 1 ? Math.max(0, rem - eachPaid * (unmarked.length - 1)) : eachPaid);
      });
    }
  }

  // Net balance & Debt Simplification (greedy min transfers)
  const debtors = [];
  const creditors = [];
  const allParticipants = [...new Set([...personFinal.keys(), ...paidMap.keys()])];

  for (const p of allParticipants) {
    const net = Math.round((paidMap.get(p) || 0) - (personFinal.get(p) || 0));
    if (net < -10) debtors.push({ name: p, amt: -net });
    else if (net > 10) creditors.push({ name: p, amt: net });
  }

  debtors.sort((a, b) => b.amt - a.amt);
  creditors.sort((a, b) => b.amt - a.amt);

  const transfers = [];
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const pay = Math.min(debtors[di].amt, creditors[ci].amt);
    if (pay > 0) {
      transfers.push({ from: debtors[di].name, to: creditors[ci].name, amount: pay });
    }
    debtors[di].amt -= pay;
    creditors[ci].amt -= pay;
    if (debtors[di].amt <= 10) di++;
    if (creditors[ci].amt <= 10) ci++;
  }

  return {
    title: parsed.title,
    items: parsed.items,
    subtotal,
    serviceAmount,
    servicePct: parsed.servicePct || 0,
    taxAmount,
    taxPct: parsed.taxPct || 0,
    deliveryAmount,
    discountAmount,
    grandTotal,
    perPerson: allParticipants.map((name) => ({
      name,
      share: personFinal.get(name) || 0,
      paid: paidMap.get(name) || 0,
    })),
    transfers,
  };
}

function zigzagPath(width, y, step = 18, depth = 10, flip = false) {
  let d = `M 0 ${flip ? y - depth : y + depth}`;
  for (let x = 0; x < width; x += step) {
    const mx = x + step / 2;
    const nx = Math.min(width, x + step);
    const tipY = flip ? y + depth : y - depth;
    const baseY = flip ? y - depth : y + depth;
    d += ` L ${mx} ${tipY} L ${nx} ${baseY}`;
  }
  return d;
}

async function renderSplitBillReceiptPng(bill) {
  const paperW = 580;
  const padX = 56;
  const width = paperW + padX * 2;
  const itemRows = bill.items.slice(0, 14);
  const personRows = bill.perPerson.slice(0, 12);
  const transferRows = bill.transfers.slice(0, 10);

  let curY = 128;
  const headerBottomY = curY + 58;
  const itemsStartY = headerBottomY + 34;
  const itemsH = itemRows.length * 44;
  const totalsStartY = itemsStartY + itemsH + 22;

  const extraLines = [];
  if (bill.serviceAmount > 0) extraLines.push({ label: `Servis${bill.servicePct ? ` (${bill.servicePct}%)` : ''}`, val: formatRp(bill.serviceAmount) });
  if (bill.taxAmount > 0) extraLines.push({ label: `Pajak/PB1${bill.taxPct ? ` (${bill.taxPct}%)` : ''}`, val: formatRp(bill.taxAmount) });
  if (bill.deliveryAmount > 0) extraLines.push({ label: 'Ongkir / Biaya', val: formatRp(bill.deliveryAmount) });
  if (bill.discountAmount > 0) extraLines.push({ label: 'Diskon / Promo', val: `-${formatRp(bill.discountAmount)}` });

  const totalsH = 44 + extraLines.length * 26 + 56;
  const peopleHeaderY = totalsStartY + totalsH + 34;
  const peopleH = personRows.length * 30;
  const transferBoxY = peopleHeaderY + peopleH + 26;
  const transferBoxH = Math.max(74, 48 + Math.max(1, transferRows.length) * 30);
  const footerY = transferBoxY + transferBoxH + 44;
  const paperH = footerY + 26;
  const height = paperH + 92;
  const paperTop = 44;

  const dateLabel = new Date().toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const itemsSvg = itemRows
    .map((it, i) => {
      const y = itemsStartY + i * 44;
      const peopleStr = it.people.length > 4 ? `${it.people.slice(0, 3).join(', ')} +${it.people.length - 3}` : it.people.join(', ');
      return `
        <text x="${padX + 28}" y="${y}" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#1c1917">${esc(it.name)}</text>
        <text x="${width - padX - 28}" y="${y}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#1c1917">${esc(formatRp(it.price))}</text>
        <text x="${padX + 28}" y="${y + 18}" font-family="${FONT_FAMILY}" font-size="12" font-weight="500" fill="#78716c">↳ ${esc(peopleStr)}</text>
      `;
    })
    .join('\n');

  const extrasSvg = extraLines
    .map((ex, i) => {
      const y = totalsStartY + 42 + i * 26;
      const col = ex.val.startsWith('-') ? '#059669' : '#57534e';
      return `
        <text x="${padX + 28}" y="${y}" font-family="${FONT_FAMILY}" font-size="14" font-weight="600" fill="#57534e">${esc(ex.label)}</text>
        <text x="${width - padX - 28}" y="${y}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="${col}">${esc(ex.val)}</text>
      `;
    })
    .join('\n');

  const grandTotalY = totalsStartY + 42 + extraLines.length * 26 + 26;

  const peopleSvg = personRows
    .map((p, i) => {
      const y = peopleHeaderY + 12 + i * 30;
      const paidBadge = p.paid > 0 ? `  (bayar ${formatRp(p.paid)})` : '';
      return `
        <text x="${padX + 28}" y="${y}" font-family="${FONT_FAMILY}" font-size="15" font-weight="700" fill="#292524">${esc(p.name)}<tspan font-size="11" font-weight="500" fill="#78716c">${esc(paidBadge)}</tspan></text>
        <text x="${width - padX - 28}" y="${y}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="15" font-weight="800" fill="#0f766e">${esc(formatRp(p.share))}</text>
      `;
    })
    .join('\n');

  const transfersSvg = transferRows.length > 0
    ? transferRows
        .map((t, i) => {
          const y = transferBoxY + 52 + i * 30;
          return `
            <text x="${padX + 44}" y="${y}" font-family="${FONT_FAMILY}" font-size="15" font-weight="700" fill="#1e293b">${esc(t.from)} → ${esc(t.to)}</text>
            <text x="${width - padX - 44}" y="${y}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="15" font-weight="800" fill="#b45309">${esc(formatRp(t.amount))}</text>
          `;
        })
        .join('\n')
    : `<text x="${width / 2}" y="${transferBoxY + 54}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="600" fill="#059669">✅ Semua sudah impas, tidak ada transfer!</text>`;

  // Build crisp paper polygon path with serrated top & bottom edges
  const step = 18;
  const tooth = 9;
  let paperD = `M ${padX} ${paperTop + tooth}`;
  for (let x = 0; x < paperW; x += step) {
    const mx = padX + Math.min(paperW, x + step / 2);
    const nx = padX + Math.min(paperW, x + step);
    paperD += ` L ${mx} ${paperTop} L ${nx} ${paperTop + tooth}`;
  }
  paperD += ` L ${padX + paperW} ${paperTop + paperH - tooth}`;
  for (let x = paperW; x > 0; x -= step) {
    const mx = padX + Math.max(0, x - step / 2);
    const nx = padX + Math.max(0, x - step);
    paperD += ` L ${mx} ${paperTop + paperH} L ${nx} ${paperTop + paperH - tooth}`;
  }
  paperD += ' Z';

  const svg = `
<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="deskBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1e293b"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
    <filter id="paperShadow" x="-10%" y="-5%" width="120%" height="115%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#000000" flood-opacity="0.45"/>
    </filter>
  </defs>

  <rect width="${width}" height="${height}" fill="url(#deskBg)"/>
  <circle cx="80" cy="100" r="140" fill="#f59e0b" opacity="0.08"/>
  <circle cx="${width - 60}" cy="${height - 80}" r="180" fill="#14b8a6" opacity="0.08"/>

  <!-- Torn thermal receipt paper -->
  <path d="${paperD}" fill="#fffdf7" filter="url(#paperShadow)"/>

  <!-- Receipt Header -->
  <text x="${width / 2}" y="94" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="14" font-weight="800" fill="#b45309" letter-spacing="2.5">🧾 NEARA SPLIT BILL</text>
  <text x="${width / 2}" y="130" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="26" font-weight="800" fill="#1c1917">${esc(bill.title)}</text>
  <text x="${width / 2}" y="156" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="13" font-weight="500" fill="#78716c">${esc(dateLabel)}  •  ID: ${esc(bill.id || 'SB')}</text>

  <line x1="${padX + 24}" y1="${headerBottomY}" x2="${width - padX - 24}" y2="${headerBottomY}" stroke="#d6d3d1" stroke-width="1.5" stroke-dasharray="6 5"/>

  <!-- Items -->
  ${itemsSvg}

  <line x1="${padX + 24}" y1="${totalsStartY - 8}" x2="${width - padX - 24}" y2="${totalsStartY - 8}" stroke="#d6d3d1" stroke-width="1.5" stroke-dasharray="6 5"/>

  <!-- Subtotal & Adjustments -->
  <text x="${padX + 28}" y="${totalsStartY + 16}" font-family="${FONT_FAMILY}" font-size="14" font-weight="600" fill="#57534e">Subtotal</text>
  <text x="${width - padX - 28}" y="${totalsStartY + 16}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="14" font-weight="700" fill="#292524">${esc(formatRp(bill.subtotal))}</text>
  ${extrasSvg}

  <rect x="${padX + 22}" y="${grandTotalY - 22}" width="${paperW - 44}" height="38" rx="8" fill="#1c1917"/>
  <text x="${padX + 36}" y="${grandTotalY + 3}" font-family="${FONT_FAMILY}" font-size="16" font-weight="800" fill="#fde68a">TOTAL AKHIR</text>
  <text x="${width - padX - 36}" y="${grandTotalY + 3}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="18" font-weight="800" fill="#ffffff">${esc(formatRp(bill.grandTotal))}</text>

  <!-- Per Person Breakdown -->
  <text x="${padX + 28}" y="${peopleHeaderY - 14}" font-family="${FONT_FAMILY}" font-size="13" font-weight="800" fill="#78716c" letter-spacing="1.5">👥 BAGIAN PER ORANG</text>
  ${peopleSvg}

  <!-- Transfer Summary Box -->
  <rect x="${padX + 24}" y="${transferBoxY}" width="${paperW - 48}" height="${transferBoxH}" rx="12" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.5"/>
  <text x="${padX + 44}" y="${transferBoxY + 26}" font-family="${FONT_FAMILY}" font-size="12" font-weight="800" fill="#b45309" letter-spacing="1">💸 CARA TRANSFER PALING SIMPEL</text>
  ${transfersSvg}

  <!-- Footer -->
  <line x1="${padX + 24}" y1="${footerY - 16}" x2="${width - padX - 24}" y2="${footerY - 16}" stroke="#d6d3d1" stroke-width="1.2" stroke-dasharray="4 4"/>
  <text x="${width / 2}" y="${footerY + 6}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="12" font-weight="700" fill="#a8a29e" letter-spacing="1.5">TERIMA KASIH • NEARA BOT ✨</text>
  <text x="${width / 2}" y="${footerY + 24}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="11" font-weight="500" fill="#a8a29e">Jangan lupa bayar tepat waktu biar nongkrong tetap asik</text>
</svg>`.trim();

  const enriched = await injectAppleEmojisInSvg(svg);
  return sharp(Buffer.from(enriched)).png().toBuffer();
}

module.exports = {
  name: 'splitbill',
  description: 'Kalkulator patungan & struk nongkrong otomatis (manual, bagi rata, atau scan foto struk via OCR) dengan penyederhanaan transfer.',
  command: ['splitbill'],
  alias: ['patungan', 'sb', 'split'],
  category: 'Utilities',
  permission: 'public',
  usage: {
    splitbill: '`.splitbill` (lihat panduan), `.splitbill bagi 4 180k Kopi`, `.splitbill` multi-baris item + pajak/diskon, atau reply foto struk.',
  },
  parseSplitBillInput,
  parseReceiptTextFromOcr,
  computeSplitBill,
  renderSplitBillReceiptPng,
  async execute(ctx) {
    const { args, text, prefix, chatId, senderName, rawMessage } = ctx;
    const sub = String(args[0] || '').toLowerCase();
    const defaultPayer = String(senderName || 'Aku').split(/\s+/)[0].slice(0, 16) || 'Aku';

    // 1. Bill history
    if (sub === 'riwayat' || sub === 'history' || sub === 'list') {
      const bills = (Array.isArray(db.read('split_bills')) ? db.read('split_bills') : [])
        .filter((b) => b.chatId === chatId)
        .slice(-8)
        .reverse();
      if (bills.length === 0) {
        return section('🧾 RIWAYAT SPLIT BILL', 'Belum ada riwayat struk patungan di obrolan ini.');
      }
      const lines = bills.map((b, i) => `${i + 1}. *${b.id}* — ${b.title} (*${formatRp(b.grandTotal)}*, ${b.perPerson.length} org)`);
      return section('🧾 RIWAYAT SPLIT BILL', [
        ...lines,
        '',
        `Cetak ulang struk: \`${prefix}splitbill cek <id>\``,
      ].join('\n'));
    }

    // 2. Reprint bill receipt
    if (sub === 'cek' || sub === 'lihat' || sub === 'struk') {
      const targetId = String(args[1] || '').trim().toUpperCase();
      const bills = Array.isArray(db.read('split_bills')) ? db.read('split_bills') : [];
      const found = bills.find((b) => b.chatId === chatId && b.id.toUpperCase() === targetId);
      if (!found) return `Struk dengan ID *${targetId}* tidak ditemukan di obrolan ini.`;
      const png = await renderSplitBillReceiptPng(found);
      return {
        media: {
          type: 'image',
          buffer: png,
          mimeType: 'image/png',
          caption: `🧾 Struk ulang *${found.id}* — *${found.title}* (${formatRp(found.grandTotal)})`,
        },
      };
    }

    // 3. Check for attached/quoted receipt photo (OCR mode!)
    const attachedImg = getAttachedMedia(rawMessage, ['image']);
    if (attachedImg && (!text || sub === 'scan' || sub === 'ocr' || /^bagi\s+\d+/i.test(text) || /^@\S+/.test(text))) {
      let ocrMod = null;
      try {
        ocrMod = require('../ocr');
      } catch {
        ocrMod = null;
      }
      if (!ocrMod || typeof ocrMod.extractTextFromImageBuffer !== 'function') {
        return 'Modul OCR tidak tersedia untuk membaca foto struk.';
      }
      try {
        const buf = await downloadMediaBuffer(attachedImg, MAX_IMAGE_BYTES);
        const ocrText = await ocrMod.extractTextFromImageBuffer(buf, 'both');
        const scanned = parseReceiptTextFromOcr(ocrText);

        if (scanned.items.length === 0) {
          return section('🧾 SCAN STRUK OCR', 'Gagal mendeteksi daftar harga dari foto struk.\nPastikan foto terang, lurus, dan angka harganya jelas — atau input manual pakai format multi-baris `.splitbill`.');
        }

        // If user supplied "bagi N" or @mentions while replying to receipt, generate receipt immediately!
        const evenMatch = text.match(/bagi\s+(\d+)/i);
        const mentionPeople = (text.match(/@[^\s,]+/g) || []).map(normalizePersonName).filter(Boolean);
        if (evenMatch || mentionPeople.length >= 2) {
          const people = evenMatch
            ? Array.from({ length: Math.max(2, Math.min(25, Number(evenMatch[1]))) }, (_, i) => `Orang ${i + 1}`)
            : [...new Set(mentionPeople)];
          const parsedFromOcr = {
            title: scanned.title,
            items: scanned.items.map((it) => ({ ...it, people })),
            taxPct: 0,
            taxFlat: scanned.taxFlat,
            servicePct: 0,
            deliveryFee: scanned.serviceFlat,
            discountPct: 0,
            discountFlat: scanned.discountFlat,
            payers: new Map([[defaultPayer, 0]]),
            allPeople: people,
          };
          const bill = computeSplitBill(parsedFromOcr, defaultPayer);
          bill.id = generateId('SB').slice(0, 9).toUpperCase();
          bill.chatId = chatId;
          bill.createdAt = new Date().toISOString();

          const allBills = Array.isArray(db.read('split_bills')) ? db.read('split_bills') : [];
          allBills.push(bill);
          if (allBills.length > 100) allBills.splice(0, allBills.length - 100);
          db.write('split_bills', allBills);

          const png = await renderSplitBillReceiptPng(bill);
          return {
            media: {
              type: 'image',
              buffer: png,
              mimeType: 'image/png',
              caption: `🧾 *Struk Berhasil Discan & Dibagi!*\nID: *${bill.id}* • Total: *${formatRp(bill.grandTotal)}*\n\n_Hasil baca OCR otomatis — cek ulang item sebelum transfer._`,
            },
          };
        }

        // Otherwise return ready-to-edit template so user can tag who ate what!
        const template = [
          `${prefix}splitbill ${scanned.title}`,
          ...scanned.items.map((it) => `${it.name} ${it.price} semua`),
          scanned.taxFlat > 0 ? `pajak ${scanned.taxFlat}` : '',
          scanned.serviceFlat > 0 ? `ongkir ${scanned.serviceFlat}` : '',
          scanned.discountFlat > 0 ? `diskon ${scanned.discountFlat}` : '',
          `bayar @${defaultPayer}`,
        ].filter(Boolean).join('\n');

        return section('🧾 HASIL SCAN STRUK OCR', [
          `Terbaca *${scanned.items.length} item* dari struk *${scanned.title}*.`,
          'Salin teks di bawah lalu ganti kata `semua` dengan `@Nama` yang pesan:',
          '',
          template,
          '',
          `_Tips: Reply foto struk dengan \`${prefix}splitbill bagi 4\` atau \`${prefix}splitbill @Budi @Siti\` untuk langsung jadi struk._`,
        ].join('\n'));
      } catch (err) {
        return `Gagal memproses foto struk: ${err.message}`;
      }
    }

    // 4. Show guide if empty
    if (!text) {
      return section('🧾 SPLIT BILL & STRUK NONGKRONG', [
        '*1. Bagi Cepat (Rata):*',
        `\`${prefix}splitbill bagi 4 185k Ngopi\``,
        `\`${prefix}splitbill 185k @Budi @Siti @Ani Ngopi\``,
        '',
        '*2. Bagi Detail Per Item:*',
        '```',
        `${prefix}splitbill Kopi Kenangan`,
        'Es Kopi 25k @Budi @Siti',
        'Roti Bakar 30k semua',
        'pajak 10%',
        'servis 5%',
        'diskon 10k',
        'bayar @Budi',
        '```',
        '',
        '*3. Scan Foto Struk (OCR):*',
        `Kirim/balas foto struk dengan \`${prefix}splitbill\` atau \`${prefix}splitbill bagi 4\``,
        '',
        `Riwayat: \`${prefix}splitbill riwayat\``,
      ].join('\n'));
    }

    // 5. Parse manual split bill
    const parsed = parseSplitBillInput(text, defaultPayer);
    if (!parsed) {
      return section('🧾 SPLIT BILL', `Format belum terbaca. Pastikan ada harga item (contoh: \`25k\`, \`25000\`, \`25.000\`).\n\nKetik \`${prefix}splitbill\` untuk melihat contoh lengkap.`);
    }

    const bill = computeSplitBill(parsed, defaultPayer);
    bill.id = generateId('SB').slice(0, 9).toUpperCase();
    bill.chatId = chatId;
    bill.createdAt = new Date().toISOString();

    const allBills = Array.isArray(db.read('split_bills')) ? db.read('split_bills') : [];
    allBills.push(bill);
    if (allBills.length > 100) allBills.splice(0, allBills.length - 100);
    db.write('split_bills', allBills);

    const png = await renderSplitBillReceiptPng(bill);
    const transferSummary = bill.transfers.length > 0
      ? bill.transfers.map((t) => `• *${t.from}* → *${t.to}*: ${formatRp(t.amount)}`).join('\n')
      : '• Semua sudah impas!';

    return {
      media: {
        type: 'image',
        buffer: png,
        mimeType: 'image/png',
        caption: [
          `🧾 *${bill.title}* (${bill.id})`,
          ...kvLines([
            ['Total', formatRp(bill.grandTotal)],
            ['Peserta', `${bill.perPerson.length} orang`],
          ]),
          '',
          '*Ringkasan Transfer:*',
          transferSummary,
        ].join('\n'),
      },
    };
  },
};
