'use strict';

const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const net = require('node:net');
const { test } = require('node:test');
const { openDnsFilter } = require('./local-dns-filter.cjs');

function query(name) {
  const header = Buffer.from('db0101000001000000000000', 'hex');
  const labels = name.split('.').flatMap(label => [Buffer.from([label.length]), Buffer.from(label)]);
  return Buffer.concat([header, ...labels, Buffer.from('0000010001', 'hex')]);
}

function udpQuestion(port, packet, source) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const timer = setTimeout(() => finish(new Error('UDP DNS response timeout')), 1500);
    function finish(error, response) {
      clearTimeout(timer);
      socket.close();
      if (error) reject(error); else resolve(response);
    }
    socket.once('message', response => finish(null, response));
    socket.once('error', finish);
    socket.bind(0, source, () => socket.send(packet, port, '127.0.0.1', error => { if (error) finish(error); }));
  });
}

function tcpQuestion(port, packet) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const length = Buffer.alloc(2);
    length.writeUInt16BE(packet.length);
    let data = Buffer.alloc(0);
    socket.once('connect', () => socket.write(Buffer.concat([length, packet])));
    socket.once('error', reject);
    socket.setTimeout(1500, () => socket.destroy(new Error('TCP DNS response timeout')));
    socket.on('data', chunk => {
      data = Buffer.concat([data, chunk]);
      if (data.length < 2 || data.length < data.readUInt16BE(0) + 2) return;
      socket.destroy();
      resolve(data.subarray(2));
    });
  });
}

test('real UDP and TCP DNS reject a selected client domain and restore the resolution', async t => {
  let restricted = true;
  const sent = [];
  const server = await openDnsFilter({ address: '127.0.0.1', port: 0, allowClient: () => true,
    shouldBlock: (ip, domain) => restricted && ip === '127.0.0.1' && domain === 'web.whatsapp.com',
    resolveQuery: async (packet, protocol) => {
      sent.push(protocol);
      const response = Buffer.from(packet);
      response.writeUInt16BE(0x8180, 2);
      return response;
    },
  });
  t.after(() => server.close());
  const blocked = query('web.whatsapp.com');
  assert.equal((await udpQuestion(server.port, blocked, '127.0.0.1')).readUInt16BE(2) & 15, 3);
  assert.equal((await tcpQuestion(server.port, blocked)).readUInt16BE(2) & 15, 3);
  assert.deepEqual(sent, []);
  assert.equal((await udpQuestion(server.port, blocked, '127.0.0.2')).readUInt16BE(2) & 15, 0);
  assert.equal((await tcpQuestion(server.port, query('unchanged.example'))).readUInt16BE(2) & 15, 0);
  restricted = false;
  assert.equal((await udpQuestion(server.port, blocked, '127.0.0.1')).readUInt16BE(2) & 15, 0);
  assert.deepEqual(sent, ['udp', 'tcp', 'udp']);
});
