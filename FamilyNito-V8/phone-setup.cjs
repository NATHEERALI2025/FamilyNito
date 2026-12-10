'use strict';

const { execFile } = require('node:child_process');
const path = require('node:path');

function configureWindowsPhone(directory, mode, signal, firewall) {
  const home = mode === 'home';
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = path.join(__dirname, home ? 'Enable-HomePhoneAccess.ps1' : 'Enable-PhoneAccess.ps1');
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...(home && firewall ? ['-ConfigureFirewall'] : [])];
  const env = { ...process.env, FAMILYNITO_DATA: directory };
  // Windows PowerShell must resolve its own modules, even when FamilyNito was started from PowerShell 7.
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  return new Promise((resolve) => {
    execFile(powershell, args, {
      windowsHide: true, signal, timeout: 180_000, maxBuffer: 64 * 1024, env,
    }, (error, stdout, stderr) => {
      if (!error) {
        if (home && stdout.includes('FAMILYNITO_HOME_FIREWALL_PENDING')) {
          return resolve({ status: 'warning', activate: true,
            message: 'جهزت الشهادة. أعد إعداد ربط البيت ووافق على طلب ويندوز للسماح باتصال الجوال إذا لم يفتح الرابط.' });
        }
        return resolve({ status: 'done', message: home ? 'رابط البيت جاهز. نزّل الشهادة ثم امسح رمز QR.'
          : 'رابط Tailscale الخاص جاهز. افتحه من جوالك المتصل بحساب Tailscale نفسه.' });
      }
      const output = stdout + '\n' + stderr;
      if (!home && output.includes('FAMILYNITO_TAILSCALE_MISSING')) {
        return resolve({ status: 'error', message: 'ثبّت Tailscale على الكمبيوتر والجوال وسجّل الدخول في الشبكة الخاصة نفسها، ثم أعد المحاولة.',
          helpUrl: 'https://tailscale.com/download/windows' });
      }
      if (!home && output.includes('FAMILYNITO_TAILSCALE_SIGN_IN')) {
        return resolve({ status: 'error', message: 'افتح Tailscale على الكمبيوتر وسجّل الدخول، ثم أعد الإعداد.' });
      }
      if (!home && output.includes('FAMILYNITO_TAILSCALE_ENABLE_HTTPS')) {
        const enableUrl = output.match(/https:\/\/login\.tailscale\.com\/f\/serve(?:\?[a-z\d%_=&.-]+)?/i)?.[0];
        return resolve({ status: 'error', message: 'أكمل تفعيل HTTPS في Tailscale، ثم اضغط إعداد الربط مرة أخرى.',
          helpUrl: enableUrl || 'https://tailscale.com/kb/1153/enabling-https' });
      }
      return resolve({ status: 'error', message: error.killed
        ? 'انتهت مهلة الإعداد. راجع أي طلب موافقة ظهر في ويندوز ثم أعد المحاولة.'
        : home ? 'تعذّر إعداد رابط البيت. تأكد أن الكمبيوتر على شبكة البيت، ثم أعد المحاولة.'
          : 'تعذّر إعداد رابط Tailscale الخاص. تأكد أن Tailscale متصل وأن العنوان متاح.' });
    });
  });
}

module.exports = { configureWindowsPhone };
