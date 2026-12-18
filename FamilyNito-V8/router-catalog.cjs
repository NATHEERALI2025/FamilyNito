'use strict';

// This offline catalog reports compatibility. It never establishes a live router's
// identity, grants control, or substitutes a guessed address for a detected gateway.
const AX3_GUIDE = 'https://consumer.huawei.com/sa-en/support/content/en-us15934919/';
const AX3_STEPS = [
    'اتصل بشبكة الراوتر من كمبيوتر البيت.',
    'افتح صفحة إدارة هواوي. العنوان المعتاد ‎192.168.3.1‎، ويمكن أن يختلف عن عنوان الراوتر الحالي.',
    'أدخل كلمة مرور الإدارة في صفحة هواوي، ثم افتح «إدارة الأجهزة» (Manage Device).',
    'اختر جهاز الواي فاي المقصود وأوقف مفتاح «الوصول إلى الإنترنت» إن ظهر. فعِّل المفتاح نفسه للإرجاع.',
];

const ROUTERS = [
    {
        id: 'huawei-ws7100-v2', name: 'Huawei WiFi AX3 — WS7100 V2', model: 'WS7100 V2', manufacturer: 'Huawei',
        status: 'connector', details: 'للموديل موصل تجريبي للقطع والإرجاع عبر «التحكم بالوصول إلى الواي فاي» (قائمة الحظر). يُستخدم اسم المستخدم admin وكلمة مرور صفحة الراوتر. الجاهزية تتأكد بعد التحقق وقراءة الأجهزة على الراوتر الفعلي.',
        steps: ['اتصل بشبكة الراوتر من كمبيوتر البيت.', 'العنوان المعتاد ‎192.168.3.1‎.', 'اضغط «التحقق من دخول الراوتر» وأدخل كلمة مرور صفحة هواوي بنفسك. عند الفشل يظهر «تقرير الموصّل» بلا كلمات مرور.', 'بعد نجاح التحقق اربط الراوتر وجرّب قطع جهاز واحد وإرجاعه.'],
        defaultAddress: '192.168.3.1', sourceUrl: AX3_GUIDE,
        labels: ['WS7100 V2', 'WS7100-V2', 'WS7100V2', 'Huawei WS7100 V2', 'Huawei WS7100-V2',
            'Huawei WiFi AX3 WS7100 V2', 'Huawei WiFi AX3 (WS7100 V2)'],
    },
    {
        id: 'huawei-ax3-family', name: 'Huawei WiFi AX3', model: 'AX3', manufacturer: 'Huawei', status: 'vendorPage',
        details: 'الاسم يشير إلى عائلة AX3. راجع رقم الموديل وإصدار العتاد على الملصق لتحديد النسخة.',
        steps: AX3_STEPS, defaultAddress: '192.168.3.1', sourceUrl: AX3_GUIDE,
        labels: ['AX3', 'WiFi AX3', 'Huawei AX3', 'Huawei WiFi AX3', 'WS7100', 'Huawei WS7100'], confidence: 'family',
    },
    {
        id: 'huawei-lte-family', name: 'Huawei LTE/5G (B310/B311/B315/B525/B612/B618/B628/E5…)', model: 'HUAWEI-LTE', manufacturer: 'Huawei',
        status: 'connector', details: 'موصل تجريبي لعائلة راوترات هواوي LTE/5G التي تستخدم واجهة هواوي نفسها التي يعمل بها B315s-936. يتأكد البرنامج من الموديل الفعلي عند الدخول.',
        steps: ['اتصل بشبكة الراوتر من كمبيوتر البيت.', 'العنوان المعتاد ‎192.168.8.1‎.', 'في معالج الربط أدخل اسم المستخدم (غالبًا admin) وكلمة مرور صفحة الراوتر بنفسك.', 'بعد الربط جرّب قطع جهاز واحد وإرجاعه للتأكد.'],
        defaultAddress: '192.168.8.1', sourceUrl: null, confidence: 'family',
        labels: ['HUAWEI-LTE', 'Huawei LTE', 'B315', 'B315s', 'Huawei B315', 'Huawei B315s', 'B310', 'B310s', 'B311', 'B311s', 'B525', 'B525s', 'B612', 'B612s', 'B618', 'B618s', 'B628', 'B628s', 'B818', 'E5186', 'E5577', 'E5573', 'E5785', 'E5576', 'E5783'],
    },
    {
        id: 'huawei-b315s-936', name: 'Huawei B315s-936', model: 'B315s-936', manufacturer: 'Huawei',
        status: 'connector', details: 'للموديل موصل للقطع والإرجاع. الجاهزية تتأكد بعد ربط النسخة المثبّتة وقراءة الأجهزة بنجاح.',
        steps: ['اتصل بشبكة الراوتر المقصود.', 'شغّل مسار الربط للموديل، وأدخل كلمة مرور الإدارة داخل نافذة الإعداد المحلية.', 'تحقق من ظهور الأجهزة قبل استخدام القطع والإرجاع.'],
        defaultAddress: '192.168.8.1', sourceUrl: 'https://consumer.huawei.com/ae-en/support/content/en-us00792459/',
        labels: ['B315s-936', 'Huawei B315s-936', 'Huawei 4G Router B315s-936'],
    },
    {
        id: 'ghtelcom-h138-380', name: 'GHTelcom H138-380', model: 'H138-380', manufacturer: 'GHTelcom',
        status: 'connector', details: 'للموديل موصل للقطع والإرجاع. حالة الربط تعتمد على نسخة البرنامج الثابت واستجابة الراوتر الفعلي.',
        steps: ['اتصل بشبكة الراوتر المقصود.', 'استخدم عنوان البوابة الذي يظهر في جهازك أو عنوان الملصق.', 'شغّل مسار الربط وأدخل كلمة مرور الإدارة محليًا، ثم اختبر ظهور الأجهزة.'],
        defaultAddress: null, sourceUrl: 'https://www.ghtelcom.com/support/',
        labels: ['H138-380', 'GHTelcom H138-380', 'DBG H138-380', 'Huawei H138-380', 'Huawei 5G CPE Pro 3 H138-380'],
    },
    {
        id: 'brovi-h168-383', name: 'Brovi / ZOWEE H168-383', model: 'H168-383', manufacturer: 'Brovi / ZOWEE',
        status: 'unknown', details: 'الموديل معروف في الدليل. لم يُتحقق من موصل تحكم لهذا الموديل.',
        steps: ['استخدم عنوان البوابة الذي يظهر في جهازك، أو راجع ملصق الراوتر وواجهة إدارته.'],
        defaultAddress: null, sourceUrl: null, labels: ['H168-383', 'Brovi H168-383', 'ZOWEE H168-383'],
    },
    {
        id: 'huawei-b535-932a', name: 'Huawei B535-932a', model: 'B535-932a', manufacturer: 'Huawei',
        status: 'connector', details: 'موصل تجريبي يستخدم واجهة هواوي LTE نفسها التي يعمل بها B315s-936. الجاهزية تتأكد بعد التحقق وتجربة قطع جهاز وإرجاعه.',
        steps: ['اتصل بشبكة الراوتر من كمبيوتر البيت.', 'العنوان المعتاد ‎192.168.8.1‎.', 'في معالج الربط اختر B535-932a وأدخل اسم المستخدم (غالبًا admin) وكلمة مرور صفحة الراوتر بنفسك.', 'بعد الربط جرّب قطع جهاز واحد وإرجاعه للتأكد.'],
        defaultAddress: '192.168.8.1', sourceUrl: null, labels: ['B535-932a', 'Huawei B535-932a', 'B535', 'Huawei B535'],
    },
];

const OPENWRT = {
    id: 'openwrt', name: 'OpenWrt', model: 'OpenWrt', manufacturer: null, status: 'unknown',
    details: 'يلزم التحقق من أن الراوتر يشغّل OpenWrt مع firewall4 قبل تركيب الموصل.',
    steps: ['تحقق من النظام المثبّت وإصدار العتاد من صفحة إدارة الراوتر.', 'بعد تأكيد OpenWrt وfirewall4، استخدم مسار إعداد الموصل المحلي.'],
    defaultAddress: null, sourceUrl: 'https://openwrt.org/supported_devices', confidence: 'unverified',
};

const UNKNOWN = {
    id: 'unknown', name: 'راوتر غير معروف', model: null, manufacturer: null, status: 'unknown',
    details: 'لم يطابق الاسم موديلًا محددًا في الدليل. الشركة أو عنوان IP وحده لا يحدد الموديل.',
    steps: ['ابحث عن رقم الموديل وإصدار العتاد على ملصق الراوتر أو في صفحة إدارته.'],
    defaultAddress: null, sourceUrl: null, confidence: 'unverified',
};

function identityKey(text) {
    if (typeof text !== 'string' || text.length > 160) return '';
    return text.normalize('NFKC').toLowerCase().trim()
        .replace(/[‐‑‒–—−]/gu, '-')
        .replace(/\s*-\s*/gu, '-')
        .replace(/\s+/gu, ' ');
}

function publicEntry(entry, verified = false) {
    const { labels, steps, confidence = 'exact', ...fields } = entry;
    return { ...fields, steps: [...steps], verified, confidence };
}

const IDENTITIES = new Map(ROUTERS.flatMap(entry => entry.labels.map(label => [identityKey(label), entry])));
const LTE_FAMILY = ROUTERS.find(entry => entry.id === 'huawei-lte-family');

function catalogEntries() {
    return [...ROUTERS.map(entry => publicEntry(entry)), publicEntry(OPENWRT)];
}

function identifyRouter(text, { verifiedOpenWrt = false } = {}) {
    if (verifiedOpenWrt === true) {
        return publicEntry({ ...OPENWRT, status: 'connector', confidence: 'firmware',
            details: 'تم التحقق من نظام OpenWrt مع firewall4. تأكد من اكتمال إعداد الموصل قبل التحكم.' }, true);
    }
    const key = identityKey(text);
    const entry = IDENTITIES.get(key);
    if (entry) return publicEntry(entry);
    if (/^openwrt(?: [\da-z.\-]+)?$/u.test(key) || key === 'luci' || key === 'openwrt-luci') return publicEntry(OPENWRT);
    // موديل من عائلة هواوي LTE/5G غير مدرج باسمه (مثل B315s-22 أو E5186s-22a أو اسم شبكة HUAWEI-B315s-6F85).
    if (/^(?:huawei[ -])?(?:b[0-9]{3}s?|e5[0-9]{3}s?)(?:[ -][0-9a-z]{1,6})?$/u.test(key)) return publicEntry(LTE_FAMILY);
    return publicEntry(UNKNOWN);
}

// يطابق اسمًا يكتبه المستخدم بحرية (مثل «راوتر هواوي AX3 WS7100 V2») مع الدليل: الأطول تطابقًا يفوز.
function matchRouterName(text) {
    const key = identityKey(text);
    if (!key) return publicEntry(UNKNOWN);
    const exact = identifyRouter(text);
    if (exact.id !== 'unknown') return exact;
    const compact = key.replace(/[\s-]/gu, '');
    let best = null;
    let bestLength = 0;
    for (const [label, entry] of IDENTITIES) {
        const plain = label.replace(/[\s-]/gu, '');
        if (plain.length >= 4 && compact.includes(plain) && plain.length > bestLength) {
            best = entry;
            bestLength = plain.length;
        }
    }
    if (best) return publicEntry(best);
    // اسم شبكة أو عبارة تحتوي رقم موديل من عائلة هواوي LTE (HUAWEI-B315s-6F85، راوتر هواوي B525).
    if (/(?:^|[^a-z0-9])(?:b[0-9]{3}s?|e5[0-9]{3}s?)(?:$|[^a-z0-9])/u.test(key) && /huawei|هواوي|b3|b5|b6|b8|e5/u.test(key)) return publicEntry(LTE_FAMILY);
    return publicEntry(UNKNOWN);
}

module.exports = { catalogEntries, identifyRouter, matchRouterName };
