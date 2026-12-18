'use strict';

// أداة «فحص وإصلاح الربط»: تفحص سلسلة الاتصال من الكمبيوتر إلى الراوتر ثم الإنترنت،
// وتعطي لكل خطوة نتيجة ونصيحة عربية وإجراء إصلاح آمن إن وُجد. التقرير لا يحتوي أي كلمة مرور.

const { isIPv4 } = require('node:net');

function privateAddress(address) {
  if (!isIPv4(address)) return false;
  const [first, second] = address.split('.').map(Number);
  return first === 10 || (first === 192 && second === 168) || (first === 172 && second >= 16 && second <= 31);
}

function check(id, label, state, detail, fix = null, action = null) {
  return { id, label, state, detail: String(detail || '').slice(0, 200), fix, action };
}

async function diagnoseRouter({ interfaces = {}, inspect, network = {}, deviceCount = 0, internet, now = Date.now(), knowledge = null } = {}) {
  const checks = [];
  const local = Object.values(interfaces || {}).flat()
    .filter((entry) => entry && (entry.family === 'IPv4' || entry.family === 4) && !entry.internal && privateAddress(entry.address));
  checks.push(local.length
    ? check('pc-network', 'الكمبيوتر متصل بشبكة البيت', 'ok', `عنوان الكمبيوتر ${local[0].address}`)
    : check('pc-network', 'الكمبيوتر متصل بشبكة البيت', 'fail', 'لا يوجد اتصال بشبكة محلية',
      'اتصل بشبكة الواي فاي أو بكابل الراوتر، ثم أعد الفحص.'));

  let inspection = null;
  if (local.length && typeof inspect === 'function') {
    try { inspection = await inspect(); } catch { inspection = null; }
  }
  const found = Boolean(inspection?.address);
  checks.push(!local.length ? check('router-found', 'العثور على الراوتر', 'skip', 'يحتاج اتصالًا بالشبكة أولًا')
    : found ? check('router-found', 'العثور على الراوتر', 'ok', `عنوان الراوتر ${inspection.address}`)
      : check('router-found', 'العثور على الراوتر', 'fail', 'لم يظهر عنوان بوابة للشبكة',
        'تأكد أن الكمبيوتر متصل بالراوتر نفسه وليس بجوال يشارك الإنترنت، أو اكتب عنوان الراوتر من الملصق في معالج الربط.', 'rw-open'));

  checks.push(!found ? check('router-page', 'الراوتر يستجيب', 'skip', '')
    : inspection.reachable ? check('router-page', 'الراوتر يستجيب', 'ok', 'صفحة إدارة الراوتر ترد')
      : check('router-page', 'الراوتر يستجيب', 'fail', 'الراوتر لا يرد على هذا العنوان',
        'أعد تشغيل الراوتر وانتظر دقيقتين، أو تأكد من العنوان المكتوب على الملصق.'));

  const identity = inspection?.identity;
  const known = identity && identity.id !== 'unknown';
  const brand = inspection?.brand;
  const name = known ? identity.name : brand ? brand.name : '';
  checks.push(!inspection?.reachable ? check('router-model', 'التعرّف على نوع الراوتر', 'skip', '')
    : known ? check('router-model', 'التعرّف على نوع الراوتر', 'ok', name)
      : brand ? check('router-model', 'التعرّف على نوع الراوتر', 'warn', `الشركة: ${brand.name}، والموديل غير معروف`,
        'اختر الموديل المكتوب على ملصق الراوتر في معالج الربط.', 'rw-open')
        : check('router-model', 'التعرّف على نوع الراوتر', 'warn', 'لم يُعرف نوع الراوتر',
          'اختر النوع واكتب العنوان من ملصق الراوتر في معالج الربط.', 'rw-open'));

  const linked = Boolean(network.configured);
  const supported = identity?.status === 'connector' || linked;
  checks.push(!inspection?.reachable && !linked ? check('connector', 'موصّل تحكم لهذا الراوتر', 'skip', '')
    : supported ? check('connector', 'موصّل تحكم لهذا الراوتر', 'ok', 'متوفر')
      : check('connector', 'موصّل تحكم لهذا الراوتر', 'warn', name ? `لا يوجد موصّل لـ ${name} بعد` : 'غير متوفر لهذا النوع بعد',
        'يمكنك استخدام فلترة DNS من الكمبيوتر مع هذا الراوتر، وستتوفر موصّلات لأنواع أكثر في التحديثات.', 'dns-guide-open'));

  checks.push(linked ? check('linked', 'ربط الراوتر بالبرنامج', 'ok', 'بيانات الدخول محفوظة')
    : check('linked', 'ربط الراوتر بالبرنامج', supported ? 'fail' : 'skip', supported ? 'لم يُربط بعد' : '',
      supported ? 'أكمل معالج ربط الراوتر (النوع والعنوان، ثم اسم المستخدم وكلمة السر، ثم الاعتماد).' : null, supported ? 'rw-open' : null));

  checks.push(!linked ? check('session', 'الاتصال بالراوتر الآن', 'skip', '')
    : network.ready ? check('session', 'الاتصال بالراوتر الآن', 'ok', 'متصل')
      : check('session', 'الاتصال بالراوتر الآن', 'fail', network.status || 'غير متصل',
        'اضغط «إعادة الاتصال الآن». إذا غيّرت كلمة مرور الراوتر، أعد الربط من المعالج.', 'network-refresh'));

  checks.push(!network.ready ? check('devices', 'قراءة الأجهزة من الراوتر', 'skip', '')
    : deviceCount > 0 ? check('devices', 'قراءة الأجهزة من الراوتر', 'ok', `${deviceCount} جهاز`)
      : check('devices', 'قراءة الأجهزة من الراوتر', 'warn', 'لم تظهر أجهزة بعد', 'انتظر دقيقة ثم اضغط «إعادة الاتصال الآن».', 'network-refresh'));

  let online = null;
  if (local.length && typeof internet === 'function') {
    try { online = await internet(); } catch { online = false; }
  }
  checks.push(online === null ? check('internet', 'الإنترنت يعمل', 'skip', '')
    : online ? check('internet', 'الإنترنت يعمل', 'ok', 'يصل الكمبيوتر إلى الإنترنت')
      : check('internet', 'الإنترنت يعمل', 'fail', 'لا يصل الكمبيوتر إلى الإنترنت',
        'المشكلة في خط الإنترنت نفسه: تحقق من الشريحة أو كابل الألياف، أو أعد تشغيل الراوتر.'));

  const failed = checks.filter((item) => item.state === 'fail');
  const warned = checks.filter((item) => item.state === 'warn');
  const summary = failed.length ? `وُجدت ${failed.length} مشكلة. ابدأ بأول بند أحمر.`
    : warned.length ? 'الربط يعمل جزئيًا. راجع البنود البرتقالية.' : 'كل شيء يعمل ✓';
  const marks = { ok: '✓', fail: '✗', warn: '!', skip: '—' };
  const report = ['تقرير فحص ربط الراوتر — فاميلي نيتو', new Date(now).toISOString(),
    ...(inspection?.evidence || []).slice(0, 4).map((line) => `• ${line}`),
    ...(knowledge ? [`• قاعدة معرفة الراوترات: الإصدار ${knowledge.version || 'المدمج'}`] : []),
    ...checks.map((item) => `${marks[item.state]} ${item.label}${item.detail ? `: ${item.detail}` : ''}`)].join('\n');
  return { at: now, summary, ok: !failed.length, checks, report };
}

module.exports = { diagnoseRouter };
