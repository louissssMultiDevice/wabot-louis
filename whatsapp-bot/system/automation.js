'use strict';

const db = require('../database/db');
const config = require('../config');
const logger = require('./logger');
const { toJid } = require('../lib/helpers');

class AutomationManager {
  constructor() {
    this.timers = [];
    this.socket = null;
  }

  attachSocket(sock) {
    this.socket = sock;
  }

  start() {
    this.stop();

    const reminderTimer = setInterval(() => {
      this.checkDueReminders().catch((err) => {
        logger.error('AUTOMATION', `Gagal memeriksa pengingat: ${err.message}`);
      });
    }, config.automation.reminderIntervalMs);

    const orderTimer = setInterval(() => {
      this.expireOldOrders();
    }, config.automation.orderExpiryIntervalMs);

    const scheduleTimer = setInterval(() => {
      this.checkGroupSchedules().catch((err) => {
        logger.error('AUTOMATION', `Gagal memeriksa jadwal grup: ${err.message}`);
      });
    }, 60_000);

    if (typeof reminderTimer.unref === 'function') reminderTimer.unref();
    if (typeof orderTimer.unref === 'function') orderTimer.unref();
    if (typeof scheduleTimer.unref === 'function') scheduleTimer.unref();

    this.timers.push(reminderTimer, orderTimer, scheduleTimer);
    logger.info('AUTOMATION', 'Penjadwal pengingat, jadwal grup, & kedaluwarsa pesanan aktif.');
  }

  stop() {
    for (const timer of this.timers) {
      clearInterval(timer);
    }
    this.timers = [];
  }

  async checkDueReminders() {
    const now = Date.now();
    const reminders = db.read('reminders');
    const due = [];
    let modified = false;

    for (const r of reminders) {
      if (r.status === 'pending' && new Date(r.dueAt).getTime() <= now) {
        r.status = 'triggered';
        r.triggeredAt = new Date().toISOString();
        due.push(r);
        modified = true;

        if (this.socket && typeof this.socket.sendMessage === 'function') {
          try {
            await this.socket.sendMessage(toJid(r.userNumber), {
              text: `*Pengingat Neara Bot*\n\n${r.message}\n\n_ID: ${r.id}_`,
            });
          } catch (err) {
            logger.warn('AUTOMATION', `Tidak dapat mengirim WA pengingat ${r.id}: ${err.message}`);
          }
        }
      }
    }

    if (modified) {
      db.write('reminders', reminders);
    }
    return due;
  }

  expireOldOrders() {
    const expiryMs = (config.paymentGateway.orderExpiryHours || 24) * 60 * 60 * 1000;
    const now = Date.now();
    const orders = db.read('orders');
    let expiredCount = 0;

    for (const order of orders) {
      if (
        order.status === 'Menunggu Pembayaran' &&
        order.paymentStatus === 'Belum Dibayar' &&
        now - new Date(order.createdAt).getTime() > expiryMs
      ) {
        order.status = 'Kedaluwarsa';
        order.paymentStatus = 'Kedaluwarsa';
        order.updatedAt = new Date().toISOString();
        expiredCount++;

        // Return reserved stock
        const products = db.read('products');
        const prod = products.find((p) => p.id === order.productId);
        if (prod) {
          prod.stock = Math.max(0, Number(prod.stock || 0) + Number(order.quantity || 1));
          prod.updatedAt = new Date().toISOString();
          db.write('products', products);
        }
      }
    }

    if (expiredCount > 0) {
      db.write('orders', orders);
      logger.info('AUTOMATION', `${expiredCount} pesanan belum dibayar ditandai kedaluwarsa.`);
    }
    return expiredCount;
  }

  async checkGroupSchedules() {
    if (!this.socket || typeof this.socket.sendMessage !== 'function') return 0;
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    let sentCount = 0;

    const groups = Array.isArray(db.read('groups')) ? db.read('groups') : [];
    const disabledGroupIds = new Set(
      groups.filter((g) => g && g.botEnabled === false).map((g) => String(g.id))
    );

    // 1. Recurring daily group announcements (.jadwalgrup)
    const schedules = Array.isArray(db.read('schedules')) ? db.read('schedules') : [];
    let schedModified = false;
    for (const s of schedules) {
      if (s.time === hhmm && s.lastRunDate !== todayStr && s.chatId) {
        if (disabledGroupIds.has(String(s.chatId))) continue;
        s.lastRunDate = todayStr;
        schedModified = true;
        try {
          await this.socket.sendMessage(s.chatId, {
            text: `📢 *Pengumuman Terjadwal (${s.time})*\n\n${s.message}`,
          });
          sentCount++;
        } catch (err) {
          logger.warn('AUTOMATION', `Gagal kirim jadwal ${s.id}: ${err.message}`);
        }
      }
    }
    if (schedModified) db.write('schedules', schedules);

    // 2. Group prayer time reminders (.setsholat)
    const activePrayerGroups = groups.filter((g) => g.botEnabled !== false && g.prayerAutoEnabled && g.prayerCity);
    if (activePrayerGroups.length > 0) {
      let gaMod = null;
      try {
        gaMod = require('../plugins/administration/groupAssistant');
      } catch {
        gaMod = null;
      }
      if (gaMod && typeof gaMod.fetchPrayerSchedule === 'function') {
        const notifiedPatches = new Map();
        for (const g of activePrayerGroups) {
          try {
            const sched = await gaMod.fetchPrayerSchedule(g.prayerCity);
            for (const [label, tVal] of Object.entries(sched.times || {})) {
              if (label === 'Imsak') continue;
              const stamp = `${todayStr}-${label}`;
              if (tVal === hhmm && g.lastPrayerNotified !== stamp) {
                const key = String(g.id || '').trim().toLowerCase();
                notifiedPatches.set(key, stamp);
                await this.socket.sendMessage(g.id, {
                  text: `🕌 *Waktu Sholat ${label} (${tVal})*\nUntuk wilayah *${sched.city}* dan sekitarnya.\n_Jangan lupa menunaikan ibadah tepat waktu._`,
                });
                sentCount++;
              }
            }
          } catch {
            // Skip transiently unreachable prayer API
          }
        }
        if (notifiedPatches.size > 0) {
          const freshGroups = Array.isArray(db.read('groups')) ? db.read('groups') : [];
          let updatedAny = false;
          for (const fg of freshGroups) {
            const key = String(fg?.id || '').trim().toLowerCase();
            if (notifiedPatches.has(key)) {
              fg.lastPrayerNotified = notifiedPatches.get(key);
              updatedAny = true;
            }
          }
          if (updatedAny) db.write('groups', freshGroups);
        }
      }
    }

    // 3. Time Capsules (.kapsul)
    try {
      const capMod = require('../plugins/entertainment/timeCapsule');
      if (capMod && typeof capMod.checkDueCapsules === 'function') {
        sentCount += await capMod.checkDueCapsules(this.socket);
      }
    } catch (err) {
      logger.warn('AUTOMATION', `Gagal memeriksa kapsul waktu: ${err.message}`);
    }

    return sentCount;
  }
}

module.exports = new AutomationManager();
