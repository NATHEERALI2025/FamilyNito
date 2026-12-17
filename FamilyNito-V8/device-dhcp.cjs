'use strict';

// مراقبة طلبات DHCP: عند اتصال أي جهاز بالواي فاي يرسل طلب DHCP عامًا (broadcast)
// يحمل «بصمة» نظامه: فئة المورّد (مثل android-dhcp-14 أو MSFT 5.0) وقائمة الخيارات
// المطلوبة واسم الجهاز. هذه البصمة تكشف نوع الجوال حتى مع «العنوان الخاص» العشوائي.
// المراقبة استماع فقط على المنفذ 67؛ لا يرد FamilyNito على الطلبات ولا يوزّع عناوين.

const dgram = require('node:dgram');
const { detectedType, modelName } = require('./device-identification.cjs');

const MAGIC = 0x63825363;

function parseDhcp(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 244 || buffer[0] !== 1 || buffer[1] !== 1 || buffer[2] !== 6) return null;
  if (buffer.readUInt32BE(236) !== MAGIC) return null;
  const mac = [...buffer.subarray(28, 34)].map((byte) => byte.toString(16).padStart(2, '0')).join(':');
  if (/^(?:00:){5}00$|^ff(?::ff){5}$/.test(mac)) return null;
  const info = { mac, messageType: null, hostname: '', vendor: '', params: [] };
  let offset = 240;
  while (offset < buffer.length) {
    const code = buffer[offset];
    if (code === 255) break;
    if (code === 0) { offset += 1; continue; }
    if (offset + 1 >= buffer.length) break;
    const length = buffer[offset + 1];
    const value = buffer.subarray(offset + 2, offset + 2 + length);
    if (value.length !== length) break;
    if (code === 53 && length === 1) info.messageType = value[0];
    else if (code === 12) info.hostname = clean(value);
    else if (code === 60) info.vendor = clean(value);
    else if (code === 55) info.params = [...value];
    offset += 2 + length;
  }
  // 1 = DISCOVER، 3 = REQUEST: الطلبات التي يرسلها الجهاز نفسه.
  return info.messageType === 1 || info.messageType === 3 ? info : null;
}

function clean(value) {
  return value.toString('latin1').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 64);
}

const APPLE = '1,121,3,6,15,108,114,119,252';

function classifyDhcp({ hostname = '', vendor = '', params = [] } = {}) {
  const fromName = hostname ? detectedType({ name: hostname }).type : null;
  const model = hostname ? modelName([hostname]) || null : null;
  const list = params.join(',');
  if (/^android-dhcp/i.test(vendor)) {
    if (fromName) return { type: fromName, model, os: 'Android' };
    return { type: /\b(?:tv|box|stick)\b/i.test(hostname) ? 'تلفزيون' : 'جوال', model, os: 'Android' };
  }
  if (/^MSFT/i.test(vendor)) return { type: fromName || 'كمبيوتر', model, os: 'Windows' };
  if (fromName) return { type: fromName, model, os: null };
  if (!vendor && list.startsWith(APPLE)) {
    // أجهزة ماك تطلب خيارات إضافية (95 و44 و46)؛ الآيفون والآيباد لا تطلبها.
    return params.some((code) => code === 95 || code === 44 || code === 46)
      ? { type: 'لابتوب', model: model || 'Apple Mac', os: 'macOS' }
      : { type: 'جوال', model: model || 'Apple iPhone / iPad', os: 'iOS' };
  }
  return null;
}

function createDhcpWatcher({ onSeen, createSocket = () => dgram.createSocket({ type: 'udp4', reuseAddr: true }), retryMs = 30_000 } = {}) {
  let socket = null;
  let status = 'off';
  let closed = false;
  function start() {
    if (socket || closed) return;
    try {
      socket = createSocket();
      socket.on('message', (message) => {
        const info = parseDhcp(message);
        if (info) try { onSeen?.(info, classifyDhcp(info)); } catch { /* لا يوقف المراقبة */ }
      });
      socket.on('error', () => {
        status = 'unavailable';
        try { socket?.close(); } catch {}
        socket = null;
        // إعادة المحاولة تلقائيًا بعد 30 ثانية حتى تبقى المراقبة تعمل طوال اليوم.
        if (!closed) setTimeout(start, retryMs).unref?.();
      });
      socket.bind(67, () => { status = 'ready'; });
    } catch {
      status = 'unavailable';
      socket = null;
    }
  }
  return {
    start,
    status: () => status,
    close() {
      closed = true;
      try { socket?.close(); } catch {}
      socket = null;
    },
  };
}

module.exports = { parseDhcp, classifyDhcp, createDhcpWatcher };
