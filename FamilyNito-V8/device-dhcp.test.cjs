'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { parseDhcp, classifyDhcp, createDhcpWatcher } = require('./device-dhcp.cjs');

function packet(mac, options, { type = 1 } = {}) {
  const head = Buffer.alloc(240);
  head[0] = 1; head[1] = 1; head[2] = 6;
  Buffer.from(mac.split(':').map((part) => parseInt(part, 16))).copy(head, 28);
  head.writeUInt32BE(0x63825363, 236);
  const parts = [Buffer.from([53, 1, type])];
  for (const [code, value] of options) {
    const data = Buffer.isBuffer(value) ? value : Array.isArray(value) ? Buffer.from(value) : Buffer.from(value, 'latin1');
    parts.push(Buffer.from([code, data.length]), data);
  }
  parts.push(Buffer.from([255]));
  return Buffer.concat([head, ...parts]);
}

test('DHCP fingerprints identify Android, iPhone, Mac and Windows even with private addresses', () => {
  const android = parseDhcp(packet('6a:11:22:33:44:55', [[60, 'android-dhcp-14'], [55, [1, 3, 6, 15, 26, 28, 51, 58, 59, 43, 114]]]));
  assert.equal(android.mac, '6a:11:22:33:44:55');
  assert.deepEqual(classifyDhcp(android), { type: 'جوال', model: null, os: 'Android' });
  const honor = parseDhcp(packet('6a:11:22:33:44:56', [[12, 'HONOR-X9b'], [60, 'android-dhcp-13']], { type: 3 }));
  assert.equal(classifyDhcp(honor).type, 'جوال');
  const iphone = parseDhcp(packet('d2:11:22:33:44:57', [[55, [1, 121, 3, 6, 15, 108, 114, 119, 252]]]));
  assert.equal(classifyDhcp(iphone).os, 'iOS');
  assert.equal(classifyDhcp(iphone).type, 'جوال');
  const mac = parseDhcp(packet('d2:11:22:33:44:58', [[55, [1, 121, 3, 6, 15, 108, 114, 119, 252, 95, 44, 46]]]));
  assert.equal(classifyDhcp(mac).os, 'macOS');
  const windows = parseDhcp(packet('00:11:22:33:44:59', [[12, 'DESKTOP-KIDS'], [60, 'MSFT 5.0']]));
  assert.equal(classifyDhcp(windows).type, 'كمبيوتر');
  assert.equal(classifyDhcp(parseDhcp(packet('00:11:22:33:44:60', [[60, 'udhcp 1.30']]))), null);
  assert.equal(parseDhcp(packet('00:11:22:33:44:61', [], { type: 5 })), null);
  assert.equal(parseDhcp(Buffer.from('not dhcp')), null);
});

test('the watcher listens on port 67 and reports parsed requests', () => {
  const socket = new EventEmitter();
  let port = null;
  socket.bind = (value, ready) => { port = value; ready(); };
  socket.close = () => {};
  const seen = [];
  const watcher = createDhcpWatcher({ createSocket: () => socket, onSeen: (info, guess) => seen.push([info.mac, guess?.type]) });
  watcher.start();
  assert.equal(port, 67);
  assert.equal(watcher.status(), 'ready');
  socket.emit('message', packet('6a:11:22:33:44:55', [[60, 'android-dhcp-14']]));
  socket.emit('message', Buffer.from('junk'));
  assert.deepEqual(seen, [['6a:11:22:33:44:55', 'جوال']]);
  socket.emit('error', new Error('EACCES'));
  assert.equal(watcher.status(), 'unavailable');
  watcher.close();
});

test('the watcher starts listening again by itself after a socket error', async () => {
  let created = 0;
  const make = () => {
    created += 1;
    const socket = new EventEmitter();
    socket.bind = (port, ready) => ready();
    socket.close = () => {};
    return socket;
  };
  let first;
  const watcher = createDhcpWatcher({ retryMs: 10, createSocket: () => (first ? make() : (first = make(), first)) });
  watcher.start();
  first.emit('error', new Error('reset'));
  assert.equal(watcher.status(), 'unavailable');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(created, 2);
  assert.equal(watcher.status(), 'ready');
  watcher.close();
});
