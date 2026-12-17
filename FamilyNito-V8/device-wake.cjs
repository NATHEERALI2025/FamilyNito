'use strict';

// تشغيل جهاز عن بُعد (Wake-on-LAN): حزمة «إيقاظ» تُرسل على شبكة البيت إلى بطاقة شبكة الجهاز المطفأ.
// تعمل مع الأجهزة التي تدعمها ومفعّلة فيها (غالبًا الكمبيوتر الموصول بكيبل وبعض التلفزيونات).

const dgram = require('node:dgram');

function magicPacket(mac) {
  const bytes = String(mac || '').split(/[:-]/).map((part) => parseInt(part, 16));
  if (bytes.length !== 6 || bytes.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)) throw new Error('عنوان MAC غير صالح.');
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => Buffer.from(bytes))]);
}

function broadcastFor(address, prefixLength) {
  const parts = String(address || '').split('.').map(Number);
  if (parts.length !== 4 || !Number.isInteger(prefixLength) || prefixLength < 8 || prefixLength > 30) return null;
  const value = parts.reduce((total, part) => (total * 256) + part, 0);
  const host = 2 ** (32 - prefixLength) - 1;
  const broadcast = value - (value % (host + 1)) + host;
  return [24, 16, 8, 0].map((shift) => Math.floor(broadcast / 2 ** shift) % 256).join('.');
}

function sendWake(mac, { targets = ['255.255.255.255'], createSocket = () => dgram.createSocket('udp4') } = {}) {
  const packet = magicPacket(mac);
  return new Promise((resolve, reject) => {
    const socket = createSocket();
    socket.once('error', (error) => { try { socket.close(); } catch {} reject(error); });
    socket.bind(0, () => {
      socket.setBroadcast(true);
      const sends = [];
      for (const target of [...new Set(targets)]) {
        for (const port of [9, 7]) sends.push(new Promise((done) => socket.send(packet, port, target, () => done())));
      }
      Promise.all(sends).then(() => { try { socket.close(); } catch {} resolve(sends.length); });
    });
  });
}

module.exports = { magicPacket, broadcastFor, sendWake };
