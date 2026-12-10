'use strict';

const { readFileSync } = require('node:fs');
const { isIPv4 } = require('node:net');
const path = require('node:path');
const { failure } = require('./access.cjs');

const HOME_PORT = 8818;

function privateIpv4(value) {
  if (typeof value !== 'string' || !isIPv4(value)) return false;
  const [first, second] = value.split('.').map(Number);
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

function subnetNumber(address, bits) {
  const number = address.split('.').reduce((value, part) => value * 256 + Number(part), 0);
  return number >>> (32 - bits);
}

function homeNetworkContains(home, remote) {
  return privateIpv4(remote)
    && subnetNumber(home.address, home.prefixLength) === subnetNumber(remote, home.prefixLength);
}

function configuredHomeAccess(directory) {
  let contents;
  try { contents = readFileSync(path.join(directory, 'home-access.json'), 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
  const { address, prefixLength, pfxFile, passphrase } = JSON.parse(contents.replace(/^\uFEFF/, ''));
  if (!privateIpv4(address) || !Number.isInteger(prefixLength) || prefixLength < 8 || prefixLength > 31
    || typeof pfxFile !== 'string' || !/^[a-z\d][a-z\d_-]*\.pfx$/i.test(pfxFile)
    || typeof passphrase !== 'string' || !passphrase) {
    throw failure(503, 'تعذر قراءة إعداد رابط البيت. شغّل إعداد ربط الجوال داخل البيت مجددًا.');
  }
  return {
    address, prefixLength, origin: new URL(`https://${address}:${HOME_PORT}`),
    tls: { pfx: readFileSync(path.join(directory, pfxFile)), passphrase },
    certificate: readFileSync(path.join(directory, `${path.parse(pfxFile).name}.cer`)),
  };
}

function tailnetUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw failure(503, 'عنوان FamilyNito في Tailscale غير صالح.'); }
  if (url.protocol !== 'https:' || url.port || url.href !== `${url.origin}/`
    || !/^[a-z\d-]+\.[a-z\d-]+\.ts\.net$/.test(url.hostname)) {
    throw failure(503, 'عنوان FamilyNito في Tailscale غير صالح.');
  }
  return url;
}

function configuredPhoneOrigin(directory, env) {
  if (env.FAMILYNITO_TAILSCALE_URL) return env.FAMILYNITO_TAILSCALE_URL;
  try {
    const config = JSON.parse(readFileSync(path.join(directory, 'phone-access.json'), 'utf8').replace(/^\uFEFF/, ''));
    return tailnetUrl(config.origin).origin;
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error.status ? error : failure(503, 'تعذر قراءة إعداد الوصول الآمن للجوال.');
  }
}

function requestOrigin(req, origin, tailnet) {
  const forwardedHost = req.headers['x-forwarded-host'];
  const forwardedProto = req.headers['x-forwarded-proto'];
  const login = req.headers['tailscale-user-login'];
  if (forwardedHost || forwardedProto || login) {
    const name = req.headers.host;
    if (tailnet && req.socket.remoteAddress === '127.0.0.1' && forwardedHost === tailnet.host
      && forwardedProto === 'https' && typeof login === 'string' && login.trim() && !/[\r\n,]/.test(login)
      && (name === tailnet.host || name === origin.host)) return tailnet;
    throw failure(403, 'الاتصال الخارجي يتطلب رابط FamilyNito الخاص في Tailscale.');
  }
  if (req.headers.host === origin.host) return origin;
  throw failure(403, 'عنوان الاتصال غير مطابق لإعداد FamilyNito.');
}

module.exports = { configuredPhoneOrigin, configuredHomeAccess, homeNetworkContains, requestOrigin, tailnetUrl, HOME_PORT };
