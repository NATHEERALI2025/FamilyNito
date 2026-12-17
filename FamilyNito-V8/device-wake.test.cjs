'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { magicPacket, broadcastFor, sendWake } = require('./device-wake.cjs');

test('the wake packet repeats the device address sixteen times after six 0xFF bytes', () => {
  const packet = magicPacket('00:11:22:33:44:55');
  assert.equal(packet.length, 102);
  assert.deepEqual([...packet.subarray(0, 6)], [255, 255, 255, 255, 255, 255]);
  assert.deepEqual([...packet.subarray(96)], [0, 0x11, 0x22, 0x33, 0x44, 0x55]);
  assert.throws(() => magicPacket('bad'));
  assert.equal(broadcastFor('192.168.1.141', 24), '192.168.1.255');
  assert.equal(broadcastFor('172.16.16.100', 20), '172.16.31.255');
});

test('wake packets go to every broadcast target on ports 9 and 7', async () => {
  const sent = [];
  const socket = new EventEmitter();
  socket.bind = (port, ready) => ready();
  socket.setBroadcast = (value) => sent.push(['broadcast', value]);
  socket.send = (packet, port, target, done) => { sent.push([target, port, packet.length]); done(); };
  socket.close = () => sent.push(['closed']);
  const count = await sendWake('00:11:22:33:44:55', { targets: ['255.255.255.255', '192.168.1.255'], createSocket: () => socket });
  assert.equal(count, 4);
  assert.deepEqual(sent, [['broadcast', true], ['255.255.255.255', 9, 102], ['255.255.255.255', 7, 102],
    ['192.168.1.255', 9, 102], ['192.168.1.255', 7, 102], ['closed']]);
});
