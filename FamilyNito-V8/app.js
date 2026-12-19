
"use strict";

const $ = (id) => document.getElementById(id);
const tabs = ['لوحة التحكم','أفراد العائلة','إدارة الأجهزة والأبناء','الجداول الزمنية','حجب التطبيقات والمواقع','الأوضاع الذكية','طلبات السماح','الربط والشبكات','التقارير','الإعدادات والحماية','واجهة الجوال','التواصل العائلي','الأجهزة المتصلة'];
const mobileTabs = [[0,'لوحة التحكم'],[12,'الأجهزة المتصلة'],[1,'أفراد العائلة'],[2,'إدارة الأجهزة'],[3,'التوقيت'],
  [4,'حجب التطبيقات'],[5,'الأوضاع الذكية'],[6,'طلبات السماح'],[11,'تواصل عائلي'],
  [7,'ربط الشبكات'],[8,'التقارير'],[9,'الحماية'],[10,'واجهة الجوال']];
const phoneMedia = globalThis.matchMedia?.('(max-width: 850px), (hover: none) and (pointer: coarse)');
const homeScreen = globalThis.FamilyNitoHomeScreen;
const mobileViewKey = 'familynito.owner-mobile-view';
const types = ['جوال','لوحي','كمبيوتر','ألعاب','تلفزيون','أخرى','آيباد','طابعة','بلايستيشن','جهاز بث','كاميرا','سماعة','ساعة ذكية','راوتر','لابتوب'];
const icons = ['📱','▣','🖥','🎮','📺','◇','▣','🖨','🎮','📺','📷','🔊','⌚','◇','💻'];
const states = ['متاح','حجب جزئي','حجب كامل','حجب زمني'];
const days = ['كل يوم','الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
const modeNames = ['عادي','نوم','مذاكرة','ترفيه'];
const cats = ['Snapchat','TikTok','Instagram','YouTube','Netflix','Roblox','Facebook','المواقع الإباحية','القمار','الاحتيال','VPN'];
const domainSettings = new Set(['educationDomains','entertainmentDomains','essentialDomains']);
const routerSourceHosts = new Set(['consumer.huawei.com', 'www.ghtelcom.com', 'openwrt.org']);
const routerLoginModels = new Map([['huawei-b315s-936', 'B315s-936'], ['ghtelcom-h138-380', 'H138-380'], ['huawei-b535-932a', 'B535-932a'], ['huawei-lte-family', 'HUAWEI-LTE'], ['huawei-ws7100-v2', 'WS7100 V2']]);
const hotspotServices = new Map([['whatsapp', 'واتساب'], ['snapchat', 'سناب شات'], ['youtube', 'يوتيوب'], ['tiktok', 'تيك توك'], ['instagram', 'إنستغرام'], ['facebook', 'فيسبوك وماسنجر'], ['x', 'إكس (تويتر)'], ['telegram', 'تيليجرام'], ['discord', 'ديسكورد'], ['roblox', 'روبلوكس'], ['fortnite', 'فورتنايت'], ['pubg', 'ببجي'], ['netflix', 'نتفليكس'], ['vpn', 'برامج VPN وتجاوز الحجب']]);
let state = null;
let tab = 0;
let ownerMobileView = 'quick';
let mobileSectionsOpen = false;
try {
  if (globalThis.localStorage?.getItem(mobileViewKey) === 'detail') ownerMobileView = 'detail';
} catch {}
let pageReady = false;
let notice = 'جارٍ قراءة البيانات المحفوظة…';
let busy = false;
let invitation = null;
let phoneSetup = null;
let phoneSetupPending = false;
let phoneSetupLoaded = false;
let mfaSetup = null;
let recoveryCodes = [];
let portalOnline = true;
let pushBusy = false;
let mScope = 'all', mTab = 'net';
let scheduleScope = 'all', dashScope = 'all', manageScope = 'all', filterScope = 'all', mobileScope = 'all';
let quickScope = 'all';
let manageView = 'list', scheduleView = 'allow', mobilePage = 'control', mobilePane = 'devices', mobileDevice = 0;
let addDeviceError = '';
const inventoryTabs = { connected: 'متصلة الآن', offline: 'غير متصلة', recent: 'آخر ظهور' };
const inventoryHash = '#router-devices-';
let inventoryView = 'connected';
let inventorySearch = '';
let inventoryTypeFilter = '';
let inventoryLabelMac = '';
let inventoryReviewDraft = null;
let routerTypeScan = null;
let chatPerson = 0;
let modeScope = 'all', modeDuration = 60;
const filters = { query: '', type: '', sex: '', person: '' };
const routerInput = { method: 'auto', address: '', model: '' };
let routerInspection = null;
let routerVerification = null;
let autoRouterAttempted = false;
let hotspotRuleDraft = null;

const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// رسومات الأجهزة: رسمة لكل شكل جهاز، تُختار من النوع واسم الجهاز (بدون شعارات تجارية)
const deviceArtScreen = (x, y, w, h, r = 2, a = '#1e6f8f', b = '#35b6a6') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${a}"/><path d="M${x + 1} ${y + h - 1}L${x + w - 1} ${y + h * 0.35}V${y + h - 1}Z" fill="${b}" opacity=".85"/><path d="M${x + 1} ${y + 1}h${w * 0.45}L${x + 1} ${y + h * 0.4}Z" fill="#fff" opacity=".14"/>`;

const deviceArt = {
  iphone: `<rect x="18" y="3" width="28" height="58" rx="8" fill="#3a3e45"/><rect x="18.8" y="3.8" width="26.4" height="56.4" rx="7.4" fill="none" stroke="#8a9099" stroke-width=".8"/>${deviceArtScreen(20.5, 5.5, 23, 53, 6, '#244a7a', '#6b8cff')}<rect x="27" y="8" width="10" height="3.2" rx="1.6" fill="#0d0f12"/><rect x="46" y="17" width="1.4" height="8" rx=".7" fill="#2a2d33"/><rect x="16.6" y="15" width="1.4" height="5" rx=".7" fill="#2a2d33"/>`,
  'iphone-notch': `<rect x="18" y="3" width="28" height="58" rx="7.5" fill="#2f3338"/>${deviceArtScreen(20.5, 5.5, 23, 53, 5.5, '#c92a2a', '#ffa94d')}<path d="M26 5.5h12v2.2a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2Z" fill="#0d0f12"/><rect x="46" y="17" width="1.4" height="8" rx=".7" fill="#25282d"/>`,
  'iphone-classic': `<rect x="19" y="3" width="26" height="58" rx="6" fill="#f1f3f5" stroke="#ced4da"/>${deviceArtScreen(21, 11, 22, 40, 1, '#1971c2', '#74c0fc')}<rect x="28" y="6.5" width="8" height="1.2" rx=".6" fill="#adb5bd"/><circle cx="32" cy="56" r="2.8" fill="none" stroke="#adb5bd" stroke-width="1.2"/>`,
  'galaxy-fold': `<rect x="9" y="6" width="46" height="52" rx="4" fill="#1d2738"/>${deviceArtScreen(11, 8, 20.5, 48, 2, '#2c3e78', '#8e6cff')}${deviceArtScreen(32.5, 8, 20.5, 48, 2, '#2c3e78', '#8e6cff')}<path d="M32 7v50" stroke="#0f1520" stroke-width="1.4"/><circle cx="48" cy="11" r="1.2" fill="#0b0d10"/>`,
  'galaxy-flip': `<rect x="20" y="3" width="24" height="58" rx="5" fill="#b197fc"/>${deviceArtScreen(21.6, 4.6, 20.8, 54.8, 3.5, '#2c3e78', '#e599f7')}<path d="M20 32h24" stroke="#7048e8" stroke-width="1.6"/><circle cx="32" cy="8" r="1.3" fill="#0b0d10"/>`,
  galaxy: `<rect x="18" y="3" width="28" height="58" rx="4.5" fill="#1d2738"/>${deviceArtScreen(19.6, 4.6, 24.8, 54.8, 3.5, '#2c3e78', '#8e6cff')}<circle cx="32" cy="8.6" r="1.5" fill="#0b0d10"/><rect x="46" y="16" width="1.3" height="10" rx=".6" fill="#141a26"/>`,
  android: `<rect x="18" y="3" width="28" height="58" rx="6" fill="#2b3640"/>${deviceArtScreen(20, 8, 24, 47, 2, '#11695c', '#5ad1a0')}<rect x="28" y="5" width="8" height="1.2" rx=".6" fill="#55626e"/><circle cx="32" cy="58" r="1.3" fill="#55626e"/>`,
  ipad: `<rect x="9" y="5" width="46" height="55" rx="6" fill="#d3d8df"/><rect x="11" y="7" width="42" height="51" rx="4" fill="#20242a"/>${deviceArtScreen(12.5, 8.5, 39, 48, 3, '#3b5bdb', '#f783ac')}<circle cx="32" cy="7.9" r=".7" fill="#555"/>`,
  tablet: `<rect x="9" y="5" width="46" height="55" rx="5" fill="#2a3139"/>${deviceArtScreen(12, 9, 40, 47, 2, '#1c6e8c', '#4dd4ac')}<circle cx="32" cy="7" r=".9" fill="#566"/>`,
  macbook: `<rect x="10" y="9" width="44" height="31" rx="3" fill="#cfd4db"/><rect x="11.5" y="10.5" width="41" height="28" rx="1.6" fill="#15181d"/>${deviceArtScreen(12.8, 12, 38.4, 25, 1, '#5f3dc4', '#ff922b')}<rect x="29.5" y="10.5" width="5" height="2.2" rx="1" fill="#15181d"/><path d="M3 41h58l-2.5 5.5c-.4.9-1.2 1.5-2.2 1.5H7.7c-1 0-1.8-.6-2.2-1.5Z" fill="#bcc2cb"/><rect x="27" y="41" width="10" height="1.6" rx=".8" fill="#9aa2ad"/>`,
  laptop: `<rect x="10" y="9" width="44" height="31" rx="2.5" fill="#2c343d"/>${deviceArtScreen(12.5, 11.5, 39, 26, 1, '#1864ab', '#4dabf7')}<path d="M3 41h58l-2.5 5.5c-.4.9-1.2 1.5-2.2 1.5H7.7c-1 0-1.8-.6-2.2-1.5Z" fill="#3a434d"/><rect x="26" y="41" width="12" height="1.6" rx=".8" fill="#1f262d"/>`,
  imac: `<rect x="7" y="7" width="50" height="37" rx="3" fill="#dfe4ea"/>${deviceArtScreen(9, 9, 46, 27, 1, '#2b8a3e', '#94d82d')}<rect x="7" y="37" width="50" height="7" rx="0" fill="#9fd6c6"/><path d="M7 37h50v4a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3Z" fill="#9fd6c6"/><path d="M27 44h10l2 11H25Z" fill="#c4cbd3"/><rect x="21" y="55" width="22" height="2.4" rx="1.2" fill="#b1b9c2"/>`,
  desktop: `<rect x="4" y="9" width="40" height="28" rx="2.5" fill="#262d35"/>${deviceArtScreen(6.5, 11.5, 35, 23, 1, '#0b7285', '#3bc9db')}<path d="M20 37h8l1.5 9h-11Z" fill="#3a434d"/><rect x="15" y="46" width="18" height="2.4" rx="1.2" fill="#3a434d"/><rect x="47" y="14" width="13" height="36" rx="2" fill="#30373f"/><rect x="49.5" y="18" width="8" height="1.6" rx=".8" fill="#56616c"/><rect x="49.5" y="22" width="8" height="1.6" rx=".8" fill="#56616c"/><circle cx="53.5" cy="44" r="1.6" fill="#4dd4ac"/>`,
  tv: `<rect x="3" y="11" width="58" height="35" rx="2.5" fill="#1b1f24"/>${deviceArtScreen(5, 13, 54, 31, 1, '#c2255c', '#fcc419')}<path d="M14 46l-3 7M50 46l3 7" stroke="#3a414a" stroke-width="2.2" stroke-linecap="round"/>`,
  streamer: `<rect x="8" y="26" width="30" height="14" rx="4" fill="#24292f"/><circle cx="31" cy="33" r="1.4" fill="#4dd4ac"/><rect x="44" y="14" width="10" height="36" rx="5" fill="#3a414a"/><circle cx="49" cy="22" r="3" fill="#59636e"/><circle cx="49" cy="31" r="1.4" fill="#7c8792"/><circle cx="49" cy="37" r="1.4" fill="#7c8792"/>`,
  playstation: `<path d="M24 5c-6 2-9 8-9 16v32c0 3 2 6 5 6h4Z" fill="#f4f6f9" stroke="#cfd5dd"/><path d="M40 5c6 2 9 8 9 16v32c0 3-2 6-5 6h-4Z" fill="#f4f6f9" stroke="#cfd5dd"/><rect x="24" y="5" width="16" height="54" rx="3" fill="#1c1f26"/><rect x="31" y="9" width="2" height="40" rx="1" fill="#4c6ef5" opacity=".9"/><rect x="20" y="59" width="24" height="2.5" rx="1.2" fill="#1c1f26"/>`,
  xbox: `<rect x="19" y="5" width="26" height="55" rx="3" fill="#1b1d20"/><rect x="19.6" y="5.6" width="24.8" height="53.8" rx="2.6" fill="none" stroke="#33373c" stroke-width=".8"/><circle cx="32" cy="10.5" r="4" fill="#0e2614" stroke="#2f9e44" stroke-width="1"/><circle cx="24" cy="54" r="1.3" fill="#f1f3f5"/><rect x="38" y="53" width="4" height="1.6" rx=".8" fill="#43484e"/>`,
  switch: `<rect x="18" y="16" width="28" height="32" rx="2" fill="#2b3036"/>${deviceArtScreen(20, 18, 24, 28, 1, '#e8590c', '#ffd43b')}<path d="M18 16h-5a7 7 0 0 0-7 7v18a7 7 0 0 0 7 7h5Z" fill="#339af0"/><path d="M46 16h5a7 7 0 0 1 7 7v18a7 7 0 0 1-7 7h-5Z" fill="#fa5252"/><circle cx="12" cy="25" r="2.2" fill="#1c3d5a"/><circle cx="52" cy="38" r="2.2" fill="#5c1a1a"/>`,
  gamepad: `<path d="M17 22h30c7 0 11 6 12 15l1 9c.4 4-2.6 7-6.4 6-2.6-.7-4.6-3-6.6-6l-2-3H19l-2 3c-2 3-4 5.3-6.6 6C6.6 53 3.6 50 4 46l1-9c1-9 5-15 12-15Z" fill="#343a40"/><path d="M17 31v8M13 35h8" stroke="#ced4da" stroke-width="2.4" stroke-linecap="round"/><circle cx="46" cy="32" r="2" fill="#4dd4ac"/><circle cx="51" cy="37" r="2" fill="#ff8787"/><circle cx="41" cy="37" r="2" fill="#74c0fc"/><circle cx="46" cy="42" r="2" fill="#ffd43b"/>`,
  applewatch: `<rect x="23" y="2" width="18" height="14" rx="4" fill="#ff8fa3"/><rect x="23" y="48" width="18" height="14" rx="4" fill="#ff8fa3"/><rect x="16" y="13" width="32" height="38" rx="9" fill="#2d3136"/>${deviceArtScreen(19, 16, 26, 32, 7, '#0b0d10', '#12b886')}<rect x="48" y="25" width="2.6" height="7" rx="1.3" fill="#5c636b"/><circle cx="32" cy="32" r="6" fill="none" stroke="#ff6b6b" stroke-width="2.2"/>`,
  watch: `<rect x="24" y="2" width="16" height="14" rx="3" fill="#495057"/><rect x="24" y="48" width="16" height="14" rx="3" fill="#495057"/><circle cx="32" cy="32" r="17" fill="#2d3136"/><circle cx="32" cy="32" r="13.5" fill="#102a43"/><path d="M32 22v10l6 4" stroke="#63e6be" stroke-width="2.2" stroke-linecap="round" fill="none"/>`,
  earbuds: `<rect x="14" y="26" width="36" height="30" rx="13" fill="#f1f3f5" stroke="#ced4da"/><path d="M14 38h36" stroke="#ced4da"/><circle cx="32" cy="47" r="1.2" fill="#51cf66"/><path d="M22 6a6 6 0 0 1 6 6v6a6 6 0 0 1-12 0v-6a6 6 0 0 1 6-6Z" fill="#fff" stroke="#ced4da"/><path d="M42 6a6 6 0 0 1 6 6v6a6 6 0 0 1-12 0v-6a6 6 0 0 1 6-6Z" fill="#fff" stroke="#ced4da"/>`,
  speaker: `<rect x="18" y="6" width="28" height="52" rx="12" fill="#3b4148"/><circle cx="32" cy="38" r="9" fill="#23272b"/><circle cx="32" cy="38" r="4" fill="#495057"/><circle cx="32" cy="17" r="4" fill="#23272b"/><circle cx="32" cy="9.5" r="1" fill="#4dd4ac"/>`,
  printer: `<rect x="17" y="6" width="30" height="16" rx="1.5" fill="#f8f9fa" stroke="#ced4da"/><rect x="6" y="20" width="52" height="24" rx="4" fill="#495057"/><rect x="15" y="38" width="34" height="18" rx="1.5" fill="#fff" stroke="#ced4da"/><path d="M20 44h24M20 49h16" stroke="#adb5bd" stroke-width="1.6" stroke-linecap="round"/><circle cx="50" cy="28" r="1.8" fill="#51cf66"/>`,
  camera: `<path d="M12 46l6-8h10l-4 8Z" fill="#adb5bd"/><rect x="8" y="14" width="44" height="26" rx="13" fill="#f1f3f5" stroke="#ced4da"/><circle cx="38" cy="27" r="9" fill="#212529"/><circle cx="38" cy="27" r="4.5" fill="#364fc7"/><circle cx="36.5" cy="25.5" r="1.4" fill="#fff" opacity=".7"/><circle cx="18" cy="27" r="1.6" fill="#ff6b6b"/><rect x="10" y="50" width="22" height="4" rx="2" fill="#868e96"/>`,
  router: `<rect x="6" y="34" width="52" height="16" rx="4" fill="#343a40"/><path d="M16 34V14M48 34V14" stroke="#495057" stroke-width="3" stroke-linecap="round"/><circle cx="16" cy="42" r="1.6" fill="#51cf66"/><circle cx="23" cy="42" r="1.6" fill="#51cf66"/><circle cx="30" cy="42" r="1.6" fill="#fcc419"/><path d="M26 22a9 9 0 0 1 12 0M29 26a4.5 4.5 0 0 1 6 0" stroke="#4dd4ac" stroke-width="2" stroke-linecap="round" fill="none"/>`,
  unknown: `<rect x="16" y="6" width="32" height="52" rx="6" fill="#dee2e6"/><rect x="19" y="10" width="26" height="40" rx="2" fill="#f8f9fa"/><path d="M28 24a4 4 0 1 1 6 3.5c-1.4.8-2 1.7-2 3.3" stroke="#868e96" stroke-width="2.6" stroke-linecap="round" fill="none"/><circle cx="32" cy="37" r="1.7" fill="#868e96"/>`,
};

const deviceArtNames = {
  'iphone-notch': 'آيفون', 'iphone-classic': 'آيفون بزر', 'galaxy-fold': 'جالكسي فولد', 'galaxy-flip': 'جالكسي فليب',
  iphone: 'آيفون', galaxy: 'جالكسي', android: 'جوال أندرويد', ipad: 'آيباد', tablet: 'جهاز لوحي', macbook: 'ماك بوك', laptop: 'لابتوب',
  imac: 'آي ماك', desktop: 'كمبيوتر مكتبي', tv: 'تلفزيون', streamer: 'جهاز بث', playstation: 'بلايستيشن', xbox: 'إكس بوكس',
  switch: 'جهاز ألعاب محمول', gamepad: 'جهاز ألعاب', applewatch: 'ساعة أبل', watch: 'ساعة ذكية', earbuds: 'سماعات لاسلكية',
  speaker: 'سماعة ذكية', printer: 'طابعة', camera: 'كاميرا', router: 'راوتر', unknown: 'جهاز غير معروف',
};

function deviceLook(type, ...names) {
  const text = ` ${names.filter(Boolean).join(' ').toLowerCase().replace(/[-_.()]+/g, ' ').replace(/\s+/g, ' ')} `;
  const kind = String(type || '').replace(' (تقديري)', '').trim();
  const has = (pattern) => pattern.test(text);
  const iphone = text.match(/ iphone ?(\d{1,2}|se|x[rs]?)( pro| plus| mini|e)?/);
  if (iphone) {
    const [, gen, line = ''] = iphone;
    if (gen === 'se' || /^[678]$/.test(gen)) return 'iphone-classic';
    const n = Number(gen);
    if (!Number.isFinite(n) || n < 14 || (n === 14 && !line.includes('pro'))) return 'iphone-notch';
    return 'iphone';
  }
  if (has(/ galaxy z ?fold/)) return 'galaxy-fold';
  if (has(/ galaxy z ?flip/)) return 'galaxy-flip';
  if (has(/ (?:iphone\w*|ايفون|آيفون) /)) return 'iphone';
  if (has(/ (?:ipad\w*|ايباد|آيباد) /) || kind === 'آيباد') return 'ipad';
  if (has(/ (?:macbook\w*|ماك ?بوك) /)) return 'macbook';
  if (has(/ (?:imac\w*|آي ?ماك) /)) return 'imac';
  if (has(/ (?:apple ?watch|ساعة ابل|ساعة أبل) /)) return 'applewatch';
  if (has(/ (?:playstation|ps[345]|بلايستيشن|بلاستيشن|بلايستيشن) /) || kind === 'بلايستيشن') return 'playstation';
  if (has(/ (?:xbox|اكس ?بوكس|إكس ?بوكس) /)) return 'xbox';
  if (has(/ (?:nintendo|switch|سويتش|نينتندو) /)) return 'switch';
  if (has(/ (?:airpods|buds|earbuds|ايربودز) /)) return 'earbuds';
  if (has(/ (?:apple ?tv|chromecast|fire ?tv|tv ?box) /) || kind === 'جهاز بث') return 'streamer';
  if (kind === 'لوحي' || has(/ (?:galaxy tab|tablet|pad|لوحي) /)) return 'tablet';
  if (has(/ (?:laptop|notebook|لابتوب|لاب توب|thinkpad|ideapad|zenbook|vivobook|matebook|magicbook|chromebook) /)) return 'laptop';
  if (has(/ (?:smart ?tv|tv|تلفزيون|شاشة) /) && kind !== 'جوال') return 'tv';
  if (kind === 'جوال' || !kind) {
    if (has(/ (?:galaxy|samsung|سامسونج|جالكسي|جلكسي|sm [asfmgn]\d)/)) return 'galaxy';
    if (kind === 'جوال' || has(/ (?:android|huawei|honor|xiaomi|redmi|oppo|vivo|pixel|oneplus|هواوي|شاومي) /)) return 'android';
  }
  return {
    'لابتوب': 'laptop', 'كمبيوتر': 'desktop', 'ألعاب': 'gamepad', 'تلفزيون': 'tv', 'ساعة ذكية': 'watch', 'سماعة': 'speaker',
    'طابعة': 'printer', 'كاميرا': 'camera', 'راوتر': 'router',
  }[kind] || 'unknown';
}

// عنوان MAC «خاص» (عشوائي): البت الثاني من أول خانة = 1 (الخانة الثانية 2 أو 6 أو A أو E).
function privateMac(mac) {
  return typeof mac === 'string' && /^[0-9a-f][26ae][:-]/iu.test(mac);
}

function inventoryModel(mac) {
  return (state.deviceInventory?.devices || []).find((device) => device.mac === mac)?.model || '';
}

function deviceArtSvg(look, label = '') {
  const art = deviceArt[look] || deviceArt.unknown;
  const title = label || deviceArtNames[look] || '';
  return `<svg class="device-art" viewBox="0 0 64 64" role="img" aria-label="${esc(title)}" focusable="false"><title>${esc(title)}</title>${art}</svg>`;
}

const card = (h) => `<div class="card">${h}</div>`;
const empty = (message) => `<p>${esc(message)}</p>`;
const btn = (name, act, value = '', style = '') => `<button type="button" class="${esc(style)}" data-act="${esc(act)}" data-value="${esc(value)}">${esc(name)}</button>`;
const option = (value, name, selected) => `<option value="${esc(value)}"${String(value) === String(selected) ? ' selected' : ''}>${esc(name)}</option>`;
const options = (list, selected) => list.map((value) => option(value, value, selected)).join('');
const people = () => state?.people || [];
const devices = () => state?.devices || [];
const requests = () => state?.requests || [];
const actor = () => state?.actor || {};
const isOwner = () => actor().role === 'owner';
const isChild = () => actor().role === 'child';
const fullAccess = () => isOwner() || actor().role === 'delegate' && actor().rights === 'full';
const findById = (rows, id) => rows.find((row) => String(row.id) === String(id));
const person = (id) => findById(people(), id);
const device = (id) => findById(devices(), id);
const pname = (id) => person(id)?.n || 'غير مسند';
const currentMode = () => modeNames.includes(state?.mode) ? state.mode : 'عادي';
function selectedMode(target) {
  if (target.startsWith('d')) return device(target.slice(1))?.mode || currentMode();
  return state.modePolicies?.find((policy) => policy.target === target)?.mode
    || state.modePolicies?.find((policy) => policy.target === 'all')?.mode || currentMode();
}
const logo = () => document.querySelector('.brand-logo img')?.getAttribute('src') || '/logo.png';
const value = (id) => $(id)?.value ?? '';
const numerical = (id) => Number(value(id));
const requestTimestamp = (record) => record.createdAt || record.at || record.t;
const clientId = () => {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  if (globalThis.crypto?.getRandomValues) {
    return [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  throw new Error('تعذر إنشاء معرّف آمن للعملية.');
};

function timeLabel(input) {
  if (!input) return '—';
  const date = new Date(input);
  const settings = state?.settings || {};
  return Number.isFinite(date.getTime()) ? date.toLocaleString('ar-SA', {
    calendar: 'gregory',
    ...(settings.timezone ? { timeZone: settings.timezone } : {}),
  }) : String(input);
}

function scope(target) {
  if (target === 'all') return devices();
  if (target.startsWith('p')) return devices().filter((item) => String(item.p) === target.slice(1));
  return devices().filter((item) => String(item.id) === target.slice(1));
}

function scopeName(target) {
  if (target === 'all') return 'جميع الأجهزة';
  if (target.startsWith('p')) return pname(target.slice(1));
  return device(target.slice(1))?.n || 'جهاز غير متاح';
}

function targets(key, target) {
  return `<select data-select-scope="${esc(key)}" aria-label="الأجهزة المستهدفة">${option('all','جميع الأجهزة',target)}${people().map((p) => option('p' + p.id, p.n + ' — جميع أجهزته', target)).join('')}${devices().map((d) => option('d' + d.id, d.n, target)).join('')}</select>`;
}

function peopleNavigation(key, target, css = 'personTabs') {
  return `<div class="${esc(css)}">${[{id:'all', n:'الجميع'}, ...people().map((p) => ({id:'p' + p.id, n:p.n}))].map((p) =>
    btn(p.n, 'scope', `${key}:${p.id}`, target === p.id ? 'active' : '')).join('')}</div>`;
}

function checkDeviceState(d) {
  const known = [0, 1, 2, 3].includes(d.state);
  const confirmed = known && d.confirmed !== false && !d.unknown && !d.pending;
  let name = 'الحالة غير مؤكدة';
  if (!confirmed && d.connection === 'offline') {
    name = d.intent === 2 ? 'غير متصل الآن — سيُقطع عند اتصاله' : d.intent === 0 ? 'غير متصل الآن — سيُفتح عند اتصاله' : 'غير متصل بالشبكة الآن';
  } else if (!confirmed && (d.intent === 2 || d.intent === 0)) {
    name = d.intent === 2 ? 'جارٍ تنفيذ القطع على الراوتر…' : 'جارٍ تنفيذ التشغيل على الراوتر…';
  }
  return { known, confirmed, name: confirmed ? states[d.state] : name };
}

function contentStatus(d) {
  const labels = {
    applied: 'أكد الموصل تطبيق سياسة المحتوى على هذا الجهاز.',
    pending: 'سياسة المحتوى بانتظار تأكيد الموصل.',
    failed: 'تعذر تأكيد سياسة المحتوى.',
    unsupported: 'فلترة المحتوى غير متاحة لهذا الجهاز.',
  };
  const label = d.contentMessage || labels[d.contentStatus];
  return label ? `<p class="${d.contentStatus === 'applied' ? 'on' : 'warn'}">${esc(label)}</p>` : '';
}

function deviceCard(d, shared = {}) {
  const result = checkDeviceState(d);
  const disabled = (d.protected || d.verified === false) ? ' disabled' : '';
  const wifi = isOwner() && person(d.p)?.adult === false && !d.protected
    ? `<label><input type="checkbox" data-wifi-alert="${esc(d.id)}"${d.wifiAlert ? ' checked' : ''}> تنبيه غياب الواي فاي أثناء التقييد</label>` : '';
  return `<div class="device"><div class="device-top"><span class="big art-tile">${deviceArtSvg(deviceLook(d.type, inventoryModel(d.mac), d.n), inventoryModel(d.mac))}</span><div class="device-id"><strong>${esc(d.n)}</strong><small>${esc(inventoryModel(d.mac) || d.type)} • ${esc(pname(d.p))}</small></div></div>${shared.unconfirmed ? '<p class="status-chip">غير مؤكدة</p>' : `<p class="${result.confirmed ? ['on','warn','off','warn'][d.state] : 'warn'}">${result.name}</p>`}${d.protected ? '<p>جهاز إدارة مستثنى</p>' : shared.unsupported ? '' : contentStatus(d)}${isChild() ? '' : `<select data-select-device="${esc(d.id)}" aria-label="سياسة ${esc(d.n)}"${disabled}>${result.confirmed ? '' : option('', 'اختر الإجراء', '')}${states.map((name, i) => fullAccess() || i === 0 || i === 2 ? option(i, name, result.confirmed ? d.state : '') : '').join('')}</select>`}${wifi}</div>`;
}

function deviceGrid(rows) {
  const many = rows.length > 1;
  const shared = {
    unconfirmed: many && rows.every((d) => !checkDeviceState(d).confirmed),
    unsupported: many && rows.every((d) => d.protected || (d.contentStatus === 'unsupported' && !d.contentMessage)),
  };
  const reasons = [shared.unconfirmed && 'حالة الأجهزة غير مؤكدة لأن موصل الراوتر لم يؤكد التنفيذ بعد.',
    shared.unsupported && 'فلترة المحتوى غير متاحة لهذه الأجهزة عبر الموصل الحالي.'].filter(Boolean);
  const banner = reasons.length ? `<div class="banner warn-banner" role="note"><span aria-hidden="true">⚠</span><p>${reasons.map(esc).join('<br>')}</p>${isOwner() && !phoneViewport() ? btn('الربط والشبكات', 'tab', 7, 'primary') : ''}</div>` : '';
  return `<div class="device-area">${banner}<div class="grid device-grid">${rows.map((d) => deviceCard(d, shared)).join('') || '<p class="empty-note">لا أجهزة مسندة</p>'}</div></div>`;
}

function filtered() {
  return devices().filter((d) =>
    (!filters.query || (String(d.n) + ' ' + pname(d.p)).includes(filters.query)) &&
    (!filters.type || d.type === filters.type) &&
    (!filters.sex || person(d.p)?.sex === filters.sex) &&
    (!filters.person || String(d.p) === filters.person));
}

function filterBar() {
  return `<div class="tools"><input data-filter="query" placeholder="بحث باسم الفرد أو الجهاز" value="${esc(filters.query)}"><select data-filter="type" aria-label="أنواع الأجهزة">${option('', 'كل أنواع الأجهزة',filters.type)}${options(types,filters.type)}</select><select data-filter="sex" aria-label="الفئات">${option('','كل الفئات',filters.sex)}${options(['ذكر','أنثى','مشترك'],filters.sex)}</select><select data-filter="person" aria-label="أفراد العائلة">${option('','كل الأفراد',filters.person)}${people().map((p) => option(p.id,p.n,filters.person)).join('')}</select>${btn('مسح الفلاتر','clear-filters')}</div>`;
}

function modeBar() {
  const mode = isChild() ? currentMode() : selectedMode(mobileScope);
  return `<div class="modebar" aria-label="الأوضاع الذكية">${modeNames.map((name, i) =>
    isChild() || !fullAccess() ? `<span class="pill${name === mode ? ' active' : ''}">${esc(name)}</span>`
      : btn(['☀','☾','▤','🎮'][i] + ' ' + name, 'mode', name, mode === name ? 'selected active' : '')).join('')}</div>`;
}

function bulk(target, allLabels = true) {
  const select = target === 'all';
  const allow = allLabels ? select ? 'تشغيل الجميع' : 'تشغيل جميع أجهزته' : 'تشغيل';
  const pause = allLabels ? select ? 'إيقاف الإنترنت للجميع' : 'إيقاف الإنترنت لجميع أجهزته' : 'إيقاف';
  return `<div class="tools">${btn(allow,'allow',target,'primary')}${btn(pause,'pause',target,'danger')}</div>`;
}

function presenceOf(mac) {
  const row = (state.deviceInventory?.devices || state.discovered || []).find((entry) => entry.mac === mac);
  if (!state.network?.ready || !state.deviceInventory?.current) return row?.presence === 'connected' ? 'connected' : 'unknown';
  return row?.presence === 'connected' ? 'connected' : 'offline';
}

function inventoryAddress(mac) {
  return (state.deviceInventory?.devices || []).find((entry) => entry.mac === mac)?.address || '';
}

const M_APPS = [...hotspotServices];

function mobileAppsPanel(list, scopeName) {
  const filter = state.network?.windowsFilter;
  if (!filter?.canConfigure || !filter.enabled) {
    return `<div class="m-note"><strong>حجب التطبيقات يحتاج تشغيل فلترة DNS</strong><p>شغّلها مرة واحدة من كمبيوتر البيت، ثم تتحكم بالتطبيقات من هنا.</p>${btn('إعداد الفلترة', 'mobile-section', 7, 'primary')}</div>`;
  }
  const eligible = new Set([...(filter.devices || []).map((d) => d.mac), ...(filter.rules || []).map((r) => r.mac)]);
  const targets = list.filter((d) => eligible.has(d.mac));
  const ruleOf = (mac) => (filter.rules || []).find((r) => r.mac === mac);
  // الخدمات المستخدمة اليوم (من طلبات DNS) تظهر أولًا مع عدد مرات الاستخدام.
  const used = new Map();
  for (const d of list) for (const row of filter.usage?.[d.mac] || []) used.set(row.service, (used.get(row.service) || 0) + row.count);
  const ordered = [...M_APPS].sort(([a], [b]) => (used.get(b) || 0) - (used.get(a) || 0));
  const rows = ordered.map(([key, label]) => {
    const blocked = targets.filter((d) => ruleOf(d.mac)?.services.includes(key)).length;
    const state = !targets.length ? 'off' : blocked === targets.length ? 'blocked' : blocked ? 'some' : 'open';
    const text = { blocked: 'محجوب', some: `محجوب على ${blocked}`, open: 'مسموح', off: '—' }[state];
    const seen = used.get(key) ? `<small class="m-used">استُخدم اليوم • ${used.get(key)} طلب</small>` : '';
    return `<div class="m-app is-${state}${used.get(key) ? ' is-used' : ''}"><span>${esc(label)}${seen}</span><b>${esc(text)}</b>${targets.length ? btn(state === 'blocked' ? 'سماح' : 'حجب', 'm-app', key, state === 'blocked' ? 'primary' : 'danger') : ''}</div>`;
  }).join('');
  const missing = list.length - targets.length;
  return `<h3 class="m-title">تطبيقات ${esc(scopeName)}</h3><div class="m-apps-list">${rows}</div>
    ${missing ? `<small class="m-hint">${esc(missing)} من الأجهزة لم تظهر بعد على فلترة DNS، فلا يُطبّق عليها الحجب حتى تتصل.</small>` : ''}
    <div class="tools">${btn('حجب موقع أو تطبيق آخر', 'mobile-section', 7)}</div>`;
}

function mobileAppToggle(service) {
  const filter = state.network?.windowsFilter;
  if (!isOwner() || !filter?.canConfigure || !M_APPS.some(([key]) => key === service)) return;
  const list = mScope === 'all' ? devices() : devices().filter((d) => `p${d.p}` === mScope);
  const eligible = new Set([...(filter.devices || []).map((d) => d.mac), ...(filter.rules || []).map((r) => r.mac)]);
  const targets = list.filter((d) => eligible.has(d.mac)).map((d) => d.mac);
  if (!targets.length) return setNotice('لا أجهزة ظاهرة على فلترة DNS لهذا المستوى بعد.');
  const rules = (filter.rules || []).map((r) => ({ mac: r.mac, services: [...r.services], domains: [...(r.domains || [])] }));
  const blockAll = !targets.every((mac) => rules.find((r) => r.mac === mac)?.services.includes(service));
  for (const mac of targets) {
    let rule = rules.find((r) => r.mac === mac);
    if (blockAll) {
      if (!rule) { rule = { mac, services: [], domains: [] }; rules.push(rule); }
      if (!rule.services.includes(service)) rule.services.push(service);
    } else if (rule) rule.services = rule.services.filter((item) => item !== service);
  }
  const next = rules.filter((r) => r.services.length || r.domains.length);
  if (next.length > 16) return setNotice('وصلت الحد الأعلى (16 جهازًا في فلترة DNS).');
  return writeHotspotRules(filter, next);
}

function mobileLinks() {
  const link = state.network;
  const filter = link?.windowsFilter;
  const vpnOn = Boolean(filter?.enabled && filter.rules?.some((rule) => rule.services?.includes('vpn')));
  const fing = state.fingLink?.status;
  const chips = [
    ['الراوتر', link?.ready ? 'on' : link?.configured ? 'warn' : 'off', link?.ready ? 'متصل' : link?.configured ? 'غير متصل' : 'غير مربوط', 7],
    ['Fing', fing === 'ready' ? 'on' : state.fingConfigured ? 'warn' : 'off', fing === 'ready' ? 'متصل' : state.fingConfigured ? 'غير متصل' : 'غير مربوط', 12],
    ['Fingerbank', ...(() => { const [cls, label] = fingerbankPill(); return [cls === 'bad' ? 'warn' : cls, label.split(' — ')[0]]; })(), 12],
    ['فلترة DNS', ...(() => { const [cls, label] = filterPill(); return [cls === 'bad' ? 'warn' : cls, label.split(' — ')[0]]; })(), 7],
    ['حماية VPN', vpnOn && filter?.status === 'ready' ? 'on' : vpnOn ? 'warn' : 'off', vpnOn && filter?.status === 'ready' ? 'مفعّلة' : vpnOn ? 'تنتظر DNS' : 'غير مفعّلة', 4],
  ];
  return `<div class="m-links" role="status" aria-label="حالة الربط">${chips.map(([name, cls, label, target]) =>
    `<button type="button" class="m-link link-${cls}" data-act="mobile-section" data-value="${target}"><i aria-hidden="true"></i><span>${esc(name)}</span><b>${esc(label)}</b></button>`).join('')}</div>`;
}


// الحصة اليومية ووضع النوم: أدوات بسيطة لكل ابن.
const QUOTA_CHOICES = [[0, 'بدون حصة'], [60, 'ساعة'], [120, 'ساعتان'], [180, '3 ساعات'], [240, '4 ساعات'], [360, '6 ساعات']];
const SLEEP = { from: '22:00', to: '06:00' };
function hoursText(minutes) {
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
  return h ? `${h}س${m ? ` ${m}د` : ''}` : `${m}د`;
}
function sleepSchedule(personId) {
  return (state.schedules || []).find((s) => s.t === `p${personId}` && s.kind === 'block' && s.day === 'كل يوم' && s.from === SLEEP.from && s.to === SLEEP.to);
}
function quotaControls(personId) {
  if (!isOwner()) return '';
  const usage = state.usage?.[personId] || { minutes: 0, quota: 0, extra: 0 };
  const limit = usage.quota + usage.extra;
  const used = Math.min(usage.minutes, limit || usage.minutes);
  const over = usage.quota && usage.minutes >= limit;
  const bar = usage.quota ? `<div class="m-quota-bar${over ? ' is-over' : ''}"><i style="width:${Math.min(100, Math.round((used / limit) * 100))}%"></i></div>` : '';
  const select = `<label class="m-quota-pick">الحصة اليومية <select data-quota="${esc(personId)}">${QUOTA_CHOICES.map(([value, label]) =>
    `<option value="${value}"${Number(usage.quota) === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label>`;
  const sleep = sleepSchedule(personId);
  const sleepBtn = sleep ? btn('إلغاء وضع النوم', 'sleep-off', sleep.id) : btn('🌙 وضع النوم 10م–6ص', 'sleep-on', personId);
  const text = usage.quota
    ? `استخدم اليوم ${hoursText(usage.minutes)} من ${hoursText(limit)}${over ? ' — انتهت الحصة' : ''}`
    : `استخدم اليوم ${hoursText(usage.minutes)}`;
  return `<div class="m-quota"><small>${esc(text)}</small>${bar}<div class="tools">${select}${usage.quota ? btn('+30 دقيقة', 'quota-extra', personId, over ? 'primary' : '') : ''}${sleepBtn}</div></div>`;
}

// موافقة المالك على الأجهزة الجديدة والأجهزة العامة للبيت.
function approvalPanel(compact = false) {
  const approval = state.network?.approval;
  if (!isOwner() || !approval) return '';
  const row = (d, actions) => `<div class="approval-row"><span class="approval-icon" aria-hidden="true">${typeIcon(d.type || 'أخرى')}</span>
    <div><b><bdi dir="auto">${esc(d.name || d.mac)}</bdi></b><small>${esc(d.type || 'نوع غير معروف')} • <bdi dir="ltr">${esc(d.mac)}</bdi>${d.address ? ` • <bdi dir="ltr">${esc(d.address)}</bdi>` : ''}</small></div>
    <div class="tools">${actions(d)}</div></div>`;
  const decide = (d) => `${btn('موافقة', 'approval-decide', `${d.mac}|approved`, 'primary')}${btn('جهاز عام', 'approval-decide', `${d.mac}|general`)}${btn('حظر', 'approval-decide', `${d.mac}|blocked`, 'danger')}`;
  const pending = approval.pending.length ? `<div class="approval-pending"><h4>⏳ أجهزة جديدة تنتظر موافقتك (${approval.pending.length})</h4>
    <p><small>الإنترنت مقطوع عنها حتى توافق. «جهاز عام» = تلفزيون أو ألعاب أو مكيف… له إنترنت دائمًا ولا تنطبق عليه قواعد الأبناء.</small></p>
    ${approval.pending.map((d) => row(d, decide)).join('')}</div>` : '';
  if (compact) return pending ? `<section class="card m-approval">${pending}</section>` : '';
  const toggle = approval.enabled
    ? btn('إيقاف اشتراط الموافقة', 'approval-toggle', 'off')
    : btn('تفعيل: أي جهاز جديد ينتظر موافقتي', 'approval-toggle', 'on', 'primary');
  const auto = approval.enabled ? `<label class="approval-auto"><input type="checkbox" data-approval-auto ${approval.autoGeneral ? 'checked' : ''}>
    اسمح تلقائيًا للأجهزة العامة المعروفة (تلفزيون، ألعاب، طابعة، سماعة، كاميرا)</label>` : '';
  const general = approval.general.length ? `<details class="approval-list"><summary>🏠 الأجهزة العامة للبيت — إنترنت دائمًا (${approval.general.length})</summary>
    ${approval.general.map((d) => row(d, (x) => `${wakeButton(x.mac, x.type)}${btn('إلغاء «عام»', 'approval-decide', `${x.mac}|approved`)}`)).join('')}</details>` : '';
  const blocked = approval.blocked.length ? `<details class="approval-list"><summary>⛔ أجهزة محظورة (${approval.blocked.length})</summary>
    ${approval.blocked.map((d) => row(d, (x) => `${btn('سماح', 'approval-decide', `${x.mac}|approved`)}${btn('جهاز عام', 'approval-decide', `${x.mac}|general`)}`)).join('')}</details>` : '';
  const portal = state.network?.portal;
  const portalBox = portal ? `<div class="portal-box ${portal.active ? 'is-on' : ''}"><h4>🪪 بوابة التعريف (رسالة تظهر على الجوال)</h4>
    <p><small>الجوال غير المعروف أو الجديد تظهر له صفحة تلقائيًا عند اتصاله بالواي فاي: «هل تسمح بالتعرّف على نوع جوالك؟» مع شروطك. إذا وافق يقرأ البرنامج نوعه وموديله فقط — بدون أي تجسس أو وصول لمحتواه — ولا يعمل الإنترنت قبل ذلك.</small></p>
    <p class="${portal.active ? 'on' : 'warn'}">${portal.active ? `تعمل${portal.waiting ? ` — ${portal.waiting} جهاز ينتظر التعريف` : ''}.`
      : portal.enabled ? (portal.takeover ? 'مفعّلة وتنتظر أن تكون فلترة DNS «نشطة».' : 'مفعّلة، وتحتاج تشغيل «تطبيق الفلترة على كل أجهزة البيت» لتعمل.') : 'غير مفعّلة.'}</p>
    ${portal.message ? `<p class="warn">${esc(portal.message)}</p>` : ''}
    <label>شروط وتعليمات المالك (سطر لكل شرط)<textarea id="portal-terms" rows="4" maxlength="1900">${esc(portal.terms || '')}</textarea></label>
    <div class="tools">${portal.enabled ? btn('إيقاف بوابة التعريف', 'portal-toggle', 'off') : btn('تفعيل بوابة التعريف', 'portal-toggle', 'on', 'primary')}${btn('حفظ الشروط', 'portal-terms')}</div></div>` : '';
  return `<div class="sharepanel approval ${approval.enabled ? 'is-on' : ''}"><h4>🔐 موافقة المالك على الأجهزة الجديدة</h4>
    <p class="${approval.enabled ? 'on' : 'warn'}">${approval.enabled ? 'مفعّلة: أي جهاز جديد يُقطع عنه الإنترنت حتى توافق عليه، ويصلك إشعار.' : 'غير مفعّلة: الأجهزة الجديدة تتصل مباشرة.'}</p>
    ${approval.message ? `<p class="warn">${esc(approval.message)}</p>` : ''}
    <div class="tools">${toggle}</div>${auto}${portalBox}${pending}${general}${blocked}</div>`;
}

function sharingBadge(mac) {
  const hit = (state.network?.windowsFilter?.sharing || []).find((row) => row.mac === mac);
  return hit ? `<span class="sharing-badge" title="ظهرت من هذا الجهاز إشارات أنظمة مختلفة، فغالبًا يشارك الإنترنت (نقطة اتصال) مع أجهزة أخرى.">📡 يشارك الإنترنت؟</span>` : '';
}

function generalMark(mac) {
  const approval = state.network?.approval;
  if (!isOwner() || !approval || (state.devices || []).some((d) => d.mac === mac)) return '';
  if (approval.general.some((d) => d.mac === mac)) return `<span class="general-badge">🏠 عام</span>${btn('إلغاء «عام»', 'approval-decide', `${mac}|approved`)}`;
  return btn('جهاز عام للبيت', 'approval-decide', `${mac}|general`);
}

function quickOwnerControl() {
  if (!isOwner()) return '';
  const link = state.network;
  const scan = link?.ready && portalOnline ? btn('فحص أنواع الأجهزة', 'mobile-router-scan') : '';
  const unavailable = state.backupReview ? 'راجع السياسات المستعادة قبل استئناف التحكم.'
    : !link?.configured ? 'التحكم يحتاج ربط موصل الراوتر على كمبيوتر البيت أولًا.'
    : !link.ready ? link.status || 'موصل الراوتر غير متصل.'
    : !link.capabilities?.pause ? 'موصل الراوتر الحالي لا يتيح إيقاف الإنترنت وتشغيله للأجهزة.' : '';
  const banner = unavailable ? `<div class="banner warn-banner quick-banner" role="status"><span aria-hidden="true">⚠</span><p>${esc(unavailable)}</p>${state.backupReview
    ? btn('مراجعة الحماية', 'mobile-section', 9, 'primary') : btn('ربط الشبكات', 'mobile-section', 7, 'primary')}</div>` : '';
  const apps = `<div class="m-apps"><div><strong>التطبيقات والمواقع</strong><small>حجب واتساب وسناب ويوتيوب وبرامج VPN أو أي موقع لكل جهاز.</small></div>${btn('إدارة الحجب', 'mobile-section', 4, 'primary')}</div>`;
  if (!devices().length) {
    return `${approvalPanel(true)}<section class="card quick-control" aria-label="التحكم السريع">${mobileLinks()}${banner}<p>${unavailable ? 'لا توجد أجهزة مسندة بعد.' : 'الراوتر متصل.'} اختر الأجهزة وأسندها لأفراد العائلة من إدارة الأجهزة.</p>
      <div class="tools">${btn('إدارة الأجهزة', 'mobile-section', 2, unavailable ? '' : 'primary')}${scan}</div>${apps}</section>`;
  }
  const restrictionOf = (d) => {
    const member = person(d.p);
    return d.protected ? 'جهاز إدارة مستثنى'
      : d.verified === false ? 'التحكم غير متاح حتى يؤكّد الراوتر هوية الجهاز'
      : member?.adult && !member.consentedAt ? 'بانتظار موافقة البالغ' : '';
  };
  const deviceRow = (d, showOwner = false) => {
    const result = checkDeviceState(d);
    const restriction = restrictionOf(d);
    const target = `d${d.id}`;
    const presence = presenceOf(d.mac);
    const online = `<span class="m-presence is-${presence}"><i aria-hidden="true"></i>${presence === 'connected' ? 'متصل الآن' : presence === 'offline' ? 'غير متصل' : 'غير معروف'}</span>`;
    const status = `<span class="quick-status ${result.confirmed ? ['is-on', 'is-part', 'is-off', 'is-part'][d.state] : 'is-unknown'}"><i aria-hidden="true"></i>${esc(result.confirmed ? result.name : 'غير مؤكدة')}</span>`;
    const controls = unavailable ? '' : restriction ? `<small>${esc(restriction)}</small>`
      : `<div class="tools quick-device-actions" role="group" aria-label="إنترنت ${esc(d.n)}">${btn('تشغيل', 'allow', target, 'primary')}${btn('إيقاف', 'pause', target, 'danger')}${btn('جزئي', 'quick-partial', target)}</div>`;
    return `<div class="device quick-device presence-${presence}"><span class="big art-tile" aria-hidden="true">${deviceArtSvg(deviceLook(d.type, inventoryModel(d.mac), d.n))}</span><div class="quick-id"><strong>${esc(d.n)}</strong><small>${esc(inventoryModel(d.mac) || d.type)}${showOwner && person(d.p) ? ` • ${esc(person(d.p).n)}` : ''}${mTab === 'devices' && inventoryAddress(d.mac) ? ` • <bdi dir="ltr">${esc(inventoryAddress(d.mac))}</bdi>` : ''}</small><div class="m-tags">${online}${status}${sharingBadge(d.mac)}</div></div>${controls}${presence !== 'connected' && mTab === 'devices' ? wakeButton(d.mac, d.type) : ''}</div>`;
  };
  const blocks = [...people().map((p) => ({ id: `p${p.id}`, name: p.n, adult: p.adult, list: devices().filter((d) => String(d.p) === String(p.id)) })),
    { id: '', name: 'أجهزة بدون فرد', list: devices().filter((d) => !person(d.p)) }]
    .filter((b) => b.list.length)
    .map((b) => ({ ...b, online: b.list.filter((d) => presenceOf(d.mac) === 'connected').length }))
    .sort((a, b) => (b.online > 0) - (a.online > 0));
  const kid = ({ id, name, adult, list, online }) => {
    const controllable = !unavailable && id && list.some((d) => !restrictionOf(d));
    const actions = controllable ? `<div class="tools quick-group-actions">${btn('تشغيل الكل', 'allow', id, 'primary')}${btn('قطع كلي', 'pause', id, 'danger')}${btn('حجب جزئي', 'quick-partial', id)}</div>` : '';
    const badge = online ? `<span class="m-kid-on">متصل • ${online === 1 ? 'جهاز واحد' : online === 2 ? 'جهازان' : `${online} أجهزة`}</span>` : '<span class="m-kid-off">غير متصل</span>';
    return `<section class="kid-block ${online ? 'is-online' : 'is-offline'}"><header><span class="kid-avatar" aria-hidden="true">${esc(String(name).trim().slice(0, 1) || '؟')}</span><div><h3>${esc(name)}</h3>${badge}<small>الأجهزة المسجّلة: ${list.length}${adult ? ' • بالغ' : ''}</small></div></header>${actions}${id ? quotaControls(id.slice(1)) : ''}
      <div class="quick-devices">${list.map((d) => deviceRow(d)).join('')}</div></section>`;
  };
  const onlineKids = blocks.filter((b) => b.id && b.online).length;
  const offlineKids = blocks.filter((b) => b.id && !b.online).length;
  const onlineDevices = devices().filter((d) => presenceOf(d.mac) === 'connected').length;
  const summary = `<div class="m-summary"><div class="m-tile on"><b>${onlineKids}</b><span>متصلون</span></div><div class="m-tile off"><b>${offlineKids}</b><span>غير متصلين</span></div><div class="m-tile dev"><b>${onlineDevices}</b><span>أجهزة متصلة</span></div></div>`;
  const all = !unavailable && devices().some((d) => !restrictionOf(d))
    ? `<div class="tools quick-all">${btn('تشغيل إنترنت الجميع', 'allow', 'all', 'primary')}${btn('إيقاف إنترنت الجميع', 'pause', 'all', 'danger')}</div>` : '';
  if (mScope !== 'all' && !blocks.some((b) => b.id === mScope)) mScope = 'all';
  const chosen = mScope === 'all' ? blocks : blocks.filter((b) => b.id === mScope);
  const scoped = mScope === 'all' ? devices() : chosen.flatMap((b) => b.list);
  const scopeName = mScope === 'all' ? 'جميع الأبناء' : chosen[0]?.name || '';
  const scopes = `<div class="m-scope" role="tablist" aria-label="المستوى">${btn('الجميع', 'm-scope', 'all', mScope === 'all' ? 'active' : '')}${blocks.filter((b) => b.id)
    .map((b) => btn(`${b.online ? '● ' : ''}${b.name}`, 'm-scope', b.id, mScope === b.id ? 'active' : '')).join('')}</div>`;
  const tabs = `<div class="m-tabs" role="tablist">${[['net', 'الإنترنت'], ['apps', 'التطبيقات'], ['devices', 'الأجهزة']]
    .map(([key, label]) => btn(label, 'm-tab', key, mTab === key ? 'active' : '')).join('')}</div>`;
  let body;
  if (mTab === 'apps') body = mobileAppsPanel(scoped, scopeName);
  else if (mTab === 'devices') {
    const rows = [...scoped].sort((a, b) => (presenceOf(b.mac) === 'connected') - (presenceOf(a.mac) === 'connected'));
    body = `<h3 class="m-title">أجهزة ${esc(scopeName)} (${rows.length})</h3><section class="kid-block m-dev-list"><div class="quick-devices">${rows.map((d) => deviceRow(d, mScope === 'all')).join('') || empty('لا أجهزة.')}</div></section>`;
  } else {
    const allBar = mScope === 'all' ? all : '';
    body = `${allBar}<div class="quick-kids">${chosen.map(kid).join('')}</div>`;
  }
  return `${approvalPanel(true)}<section class="quick-control" aria-label="التحكم السريع">${mobileLinks()}${banner}${summary}${scopes}${tabs}${body}${scan ? `<div class="tools">${scan}</div>` : ''}</section>`;
}

// معالج أول تشغيل: خطوات الإعداد بالترتيب مع علامة ✅ لما ينتهي كل منها.
const wizardKey = 'familynito-wizard-hidden';
let wizardHidden = (() => { try { return globalThis.localStorage?.getItem(wizardKey) === '1'; } catch { return false; } })();
function wizardSteps() {
  const link = state.network || {};
  const filter = link.windowsFilter || {};
  return [
    { done: true, title: 'كلمة مرور المالك', detail: 'تم إنشاؤها.', actions: '' },
    { done: Boolean(link.ready), title: 'ربط الراوتر', detail: 'من «الربط والشبكات» اختر «فحص الراوتر» واكتب بيانات دخول الراوتر بنفسك.',
      actions: btn('افتح ربط الراوتر', 'status-goto', '7', 'primary') },
    { done: (state.people || []).length > 0, title: 'إضافة أفراد العائلة وأجهزتهم', detail: 'أضف الأبناء ثم سجّل جوال كل واحد باسمه.',
      actions: btn('أفراد العائلة', 'status-goto', '1') },
    { done: Boolean(state.fingConfigured), optional: true, title: 'Fing — تعرّف أدق على الأجهزة',
      detail: 'نزّل Fing Desktop من موقعه الرسمي وثبّته، ثم داخل Fing: الملف الشخصي ← Agent Settings ← فعّل Local API وانسخ المفتاح والصقه هنا، ثم اضغط «تثبيت خدمة Fing».',
      actions: `<a class="button" href="https://www.fing.com/desktop/" target="_blank" rel="noopener noreferrer">موقع Fing الرسمي</a>${btn('الصق مفتاح Fing', 'status-open', 'fing-setup')}` },
    { done: Boolean(state.fingerbankConfigured), optional: true, title: 'Fingerbank — تعرّف احتياطي',
      detail: 'سجّل حسابًا مجانيًا وانسخ API Key من صفحة حسابك والصقه هنا.',
      actions: `<a class="button" href="https://api.fingerbank.org/users/register" target="_blank" rel="noopener noreferrer">التسجيل في Fingerbank</a>${btn('الصق المفتاح', 'status-open', 'fingerbank-setup')}` },
    { done: Boolean(link.systemHealth?.ready), title: 'التشغيل الدائم 24 ساعة', detail: 'اضغط «إصلاح تلقائي» ووافق على رسالة ويندوز.',
      actions: btn('افتح التشغيل الدائم', 'status-open', 'sec-health') },
    { done: filter.status === 'ready' && Boolean(link.dnsTakeover?.applied), title: 'فلترة التطبيقات على كل البيت',
      detail: 'فعّل فلترة DNS ثم «تطبيق الفلترة على كل أجهزة البيت».', actions: btn('افتح فلترة DNS', 'status-open', 'sec-dns') },
    { done: Boolean(link.approval?.enabled), optional: true, title: 'حماية الشبكة من الأجهزة الجديدة',
      detail: 'فعّل «موافقة المالك» وبوابة التعريف من «الإعدادات والحماية».', actions: btn('افتح الحماية', 'jump', '9|sec-approval') },
    { done: (state.grants || []).length > 0, optional: true, title: 'تطبيق الجوال', detail: 'من «واجهة الجوال» ← «مشاركة الجوال» امسح الرمز بجوالك وثبّت التطبيق.',
      actions: btn('واجهة الجوال', 'status-goto', '10') },
  ];
}
function wizardCard(force = false) {
  if (!isOwner() || !state.canConfigureFing || phoneViewport()) return '';
  const steps = wizardSteps();
  const required = steps.filter((step) => !step.optional);
  const left = required.filter((step) => !step.done).length;
  if (!force && (wizardHidden || left === 0)) return '';
  const next = steps.findIndex((step) => !step.done);
  return card(`<div class="wizard-head"><h3 id="sec-wizard">🧭 معالج البداية</h3>${force ? '' : btn('إخفاء', 'wizard-hide')}</div>
    <p>${left ? `باقي ${left} من ${required.length} خطوات أساسية.` : 'اكتملت الخطوات الأساسية ✅'} <small>الخطوات «اختياري» تحسّن البرنامج لكنها غير لازمة.</small></p>
    <ol class="wizard-steps">${steps.map((step, index) => `<li class="${step.done ? 'done' : index === next ? 'next' : ''}">
      <span class="wizard-mark" aria-hidden="true">${step.done ? '✅' : index + 1}</span>
      <div><b>${esc(step.title)}${step.optional ? ' <small class="optional">اختياري</small>' : ''}</b><small>${esc(step.detail)}</small>
      ${step.done ? '' : `<div class="tools">${step.actions}</div>`}</div></li>`).join('')}</ol>`);
}

function dashboardView() {
  const values = [['الأجهزة',devices().length], ...states.map((label, i) => [label, devices().filter((d) => checkDeviceState(d).confirmed && d.state === i).length]),
    ['غير مؤكدة',devices().filter((d) => !checkDeviceState(d).confirmed).length]];
  return `${wizardCard()}<div class="grid stats">${values.map(([label, count], i) => `<div class="card stat stat-${i}"><span>${esc(label)}</span><h2>${count}</h2></div>`).join('')}</div>`
    + card(`<h3>الوضع الحالي: ${esc(currentMode())}</h3><h3 class="scopeTitle">${esc(scopeName(dashScope))}</h3>${bulk(dashScope)}`)
    + card(`<div class="controlSplit">${peopleNavigation('dash',dashScope,'memberRail')}${deviceGrid(scope(dashScope))}</div>`);
}

// قسم «أفراد العائلة»: سجل منظّم — صف لكل فرد (ملخصه وأزراره) وتحته جدول بأجهزته.
function familyDeviceRow(d) {
  const result = checkDeviceState(d);
  const disabled = (d.protected || d.verified === false) ? ' disabled' : '';
  const presence = presenceOf(d.mac);
  const presenceLabel = { connected: '<span class="fam-dot on"></span>متصل', offline: '<span class="fam-dot off"></span>غير متصل', unknown: '<span class="fam-dot"></span>غير معروف' }[presence];
  const stateClass = result.confirmed ? ['on', 'warn', 'off', 'warn'][d.state] : 'warn';
  const policy = isChild() ? esc(result.name) : `<select data-select-device="${esc(d.id)}" aria-label="سياسة ${esc(d.n)}"${disabled}>${result.confirmed ? '' : option('', 'اختر الإجراء', '')}${states.map((name, i) => fullAccess() || i === 0 || i === 2 ? option(i, name, result.confirmed ? d.state : '') : '').join('')}</select>`;
  const content = d.protected ? '<small>جهاز إدارة مستثنى</small>' : contentStatus(d).replace(/<p class="([^"]*)">/, '<small class="$1">').replace('</p>', '</small>');
  return `<tr><td class="fam-dev"><span class="fam-art">${deviceArtSvg(deviceLook(d.type, inventoryModel(d.mac), d.n), inventoryModel(d.mac))}</span><div><b>${esc(d.n)}</b><small>${esc(inventoryModel(d.mac) || d.type)}</small></div></td><td>${presenceLabel}</td><td><span class="${stateClass}">${esc(result.name)}</span></td><td>${policy}</td><td class="fam-content">${content}</td></tr>`;
}

function familyView() {
  if (!people().length) return card(empty('لا أفراد مسجلون. أضفهم من «إدارة الأجهزة والأبناء» ← «إضافة ابن / فرد».'));
  const rows = people().map((p) => {
    const assigned = scope('p' + p.id);
    const online = assigned.filter((d) => presenceOf(d.mac) === 'connected').length;
    const blocked = assigned.filter((d) => d.state === 2).length;
    const usage = state.usage?.[p.id] || { minutes: 0, quota: 0, extra: 0 };
    const limit = usage.quota + usage.extra;
    const usageText = usage.quota ? `${hoursText(usage.minutes)} من ${hoursText(limit)}` : hoursText(usage.minutes);
    const role = p.adult ? (p.consentedAt ? 'بالغ • وافق على القيود' : 'بالغ • بانتظار موافقته') : 'ابن';
    const alternatives = people().filter((candidate) => candidate.id !== p.id);
    const transfer = assigned.length ? `<label>نقل الأجهزة عند الحذف <select id="delete-person-${esc(p.id)}">${option('', 'اختر الفرد الجديد', '')}${alternatives.map((candidate) => option(candidate.id, candidate.n)).join('')}</select></label>` : '';
    const manage = isOwner() ? `<details class="fam-more"><summary>خيارات الفرد</summary><div class="tools">${p.adult ? btn('تحويله إلى ابن', 'person-child', p.id) : btn('تحويله إلى بالغ', 'person-adult', p.id)}${transfer}${btn('حذف الفرد', 'person-remove', p.id, 'danger')}</div>${p.adult && !p.consentedAt ? '<p class="warn">البالغ لا تُطبَّق عليه القيود حتى يوافق من جهازه؛ إن كان ابنًا فحوّله.</p>' : ''}</details>` : '';
    const table = assigned.length
      ? `<div class="scroll"><table class="fam-table"><thead><tr><th>الجهاز</th><th>الاتصال</th><th>الحالة</th><th>الإجراء</th><th>حجب المواقع</th></tr></thead><tbody>${assigned.map(familyDeviceRow).join('')}</tbody></table></div>`
      : '<p class="empty-note">لا أجهزة مسندة لهذا الفرد بعد — أضفها من «إدارة الأجهزة والأبناء».</p>';
    return `<section class="card fam-card">
      <header class="fam-head">
        <span class="fam-avatar" aria-hidden="true">${esc(String(p.n).trim().slice(0, 1) || '؟')}</span>
        <div class="fam-id"><h3>${esc(p.n)}</h3><small>${esc(p.sex)} • ${esc(role)}</small></div>
        <dl class="fam-stats"><div><dt>الأجهزة</dt><dd>${assigned.length}</dd></div><div><dt>متصل الآن</dt><dd>${online}</dd></div><div><dt>مقطوع</dt><dd>${blocked}</dd></div><div><dt>استخدام اليوم</dt><dd>${esc(usageText)}</dd></div></dl>
        ${isOwner() ? `<div class="fam-actions">${btn('تشغيل الكل', 'allow', 'p' + p.id, 'primary')}${btn('إيقاف الكل', 'pause', 'p' + p.id, 'danger')}</div>` : ''}
      </header>
      ${quotaControls(p.id)}
      ${table}
      ${manage}
    </section>`;
  });
  return rows.join('');
}

function inventoryViewFromHash() {
  const hash = location.hash || '';
  const view = hash.startsWith(inventoryHash) ? hash.slice(inventoryHash.length) : '';
  return Object.hasOwn(inventoryTabs, view) ? view : null;
}

function openRouterInventory(view = inventoryView) {
  tab = 2;
  manageView = 'add';
  inventoryView = view;
  const match = new URLSearchParams(location.search || '').get('find');
  if (/^[a-f0-9]{2}[:-]?[a-f0-9]{2}$/i.test(match)) inventorySearch = match;
}

function syncInventoryHash(quick) {
  if (!globalThis.history?.replaceState || !isOwner()) return;
  if (!quick && tab === 2 && manageView === 'add') {
    const hash = inventoryHash + inventoryView;
    if (location.hash !== hash) history.replaceState(history.state, '', hash);
  } else if (inventoryViewFromHash()) {
    const query = new URLSearchParams(location.search);
    query.delete('find');
    history.replaceState(history.state, '', location.pathname + (query.size ? '?' + query : ''));
  }
}

function routerChosenType(device, memberDevice) {
  if (types.includes(device.userType)) return device.userType;
  const chosen = memberDevice?.type;
  return types.includes(chosen) && chosen !== 'أخرى' ? chosen : '';
}

function routerDeviceCategory(device, memberDevice) {
  return routerChosenType(device, memberDevice) || (types.includes(device.type) ? device.type : '');
}

function routerDeviceType(device, memberDevice) {
  const type = routerDeviceCategory(device, memberDevice);
  if (!type) return 'النوع غير معروف';
  return !routerChosenType(device, memberDevice) && ['name', 'browser', 'fing', 'dhcp', 'fingerbank'].includes(device.typeSource) ? `${type} (تقديري)` : type;
}

const typeGroups = [
  ['جوال', '📱', ['جوال']], ['لابتوب', '💻', ['لابتوب']], ['كمبيوتر', '🖥', ['كمبيوتر']],
  ['آيباد ولوحي', '▣', ['آيباد', 'لوحي']], ['بلايستيشن وألعاب', '🎮', ['بلايستيشن', 'ألعاب']],
  ['تلفزيون وبث', '📺', ['تلفزيون', 'جهاز بث']], ['ساعة وسماعة', '⌚', ['ساعة ذكية', 'سماعة']],
  ['طابعة وكاميرا', '🖨', ['طابعة', 'كاميرا']], ['أخرى', '◇', ['راوتر', 'أخرى']],
];

function typeInGroup(type, filter) {
  if (!filter) return true;
  if (filter === 'unknown') return !type;
  const group = typeGroups.find(([name]) => name === filter);
  return group ? group[2].includes(type) : type === filter;
}

function matchesInventoryType(device, assigned) {
  return typeInGroup(routerDeviceCategory(device, assigned.get(device.mac)), inventoryTypeFilter);
}

const chipArt = { 'جوال': 'android', 'لابتوب': 'laptop', 'كمبيوتر': 'desktop', 'آيباد ولوحي': 'ipad', 'بلايستيشن وألعاب': 'gamepad',
  'تلفزيون وبث': 'tv', 'ساعة وسماعة': 'watch', 'طابعة وكاميرا': 'printer', 'أخرى': 'router', unknown: 'unknown' };

function inventoryTypeChips(list, assigned) {
  const typeOf = (device) => routerDeviceCategory(device, assigned.get(device.mac));
  const chips = [['', '✦', 'الكل', list.length], ...typeGroups.map(([name, icon]) => [name, icon, name, list.filter((d) => typeInGroup(typeOf(d), name)).length]),
    ['unknown', '?', 'غير معروف', list.filter((d) => !typeOf(d)).length]]
    .filter(([key, , , count]) => !key || count || key === inventoryTypeFilter);
  return `<div class="type-chips" role="group" aria-label="فرز حسب نوع الجهاز">${chips.map(([key, icon, label, count]) =>
    `<button type="button" class="type-chip${key === inventoryTypeFilter ? ' active' : ''}" data-act="inventory-type" data-value="${esc(key)}" aria-pressed="${key === inventoryTypeFilter}"><span aria-hidden="true">${chipArt[key] ? deviceArtSvg(chipArt[key]) : esc(icon)}</span>${esc(label)}<b>${esc(count)}</b></button>`).join('')}</div>`;
}

function typeIcon(type) {
  return icons[types.indexOf(String(type).replace(' (تقديري)', ''))] || '◇';
}

function canRecordRouterReview(inventory) {
  return isOwner() && portalOnline && inventory?.current && inventory.canRecordReview === true
    && typeof inventory.router === 'string' && inventory.router.length > 0;
}

function canReviewRouterDevice(inventory, device) {
  return canRecordRouterReview(inventory) && device?.presence === 'connected';
}

function routerReviewCard(device) {
  const review = isOwner() ? device.review : null;
  const label = { approved: 'اعتماد مسجل', rejected: 'رفض مسجل' }[review?.decision];
  if (!label) return '';
  const date = review.decidedAt ? ` <small>${esc(timeLabel(review.decidedAt))}</small>` : '';
  return `<p><span class="pill">${label}</span> <bdi>${esc(review.name)}</bdi> • ${esc(review.type)}${date}</p>`;
}

function routerInventoryResults(inventory, assigned, discovered) {
  const current = inventory.current && portalOnline;
  const available = current ? inventory.devices : inventory.devices.filter((device) => device.lastSeenAt !== null)
    .map((device) => ({ ...device, presence: 'unknown' }));
  const devices = available.filter((device) => matchesInventoryType(device, assigned));
  const chipBase = available.filter((device) => inventoryView === 'connected' ? device.presence === 'connected'
    : inventoryView === 'offline' ? device.presence === 'offline' : device.lastSeenAt !== null);
  const groups = {
    connected: devices.filter((device) => device.presence === 'connected'),
    offline: devices.filter((device) => device.presence === 'offline'),
    recent: devices.filter((device) => device.lastSeenAt !== null).sort((a, b) => b.lastSeenAt - a.lastSeenAt),
  };
  const statuses = { connected: 'متصل', offline: 'غير متصل', unknown: 'الحالة غير مؤكدة' };
  const actions = new Set(discovered.filter((device) => device.canControl).map((device) => device.mac));
  const controlNotes = new Map(discovered.filter((device) => device.controlNote).map((device) => [device.mac, device.controlNote]));
  const query = inventorySearch.trim().toLowerCase().replace(/أونر|اونر|هونر/g, 'honor');
  const macQuery = /^[a-f0-9:-]+$/.test(query) ? query.replace(/[:-]/g, '') : '';
  const results = query ? devices.filter((device) => (
    [device.alias, isOwner() ? device.review?.name : '', assigned.get(device.mac)?.n, device.name, device.model, routerDeviceType(device, assigned.get(device.mac))]
      .some((name) => name?.toLowerCase().includes(query))
    || (macQuery && device.mac.toLowerCase().replaceAll(':', '').includes(macQuery))
  )) : groups[current ? inventoryView : 'recent'];
  const tabs = Object.entries(inventoryTabs).map(([key, label]) =>
    btn(`${label} (${groups[key].length})`, 'inventory-view', key, inventoryView === key ? 'active' : '')).join('');
  const cards = results.map((device) => {
    const memberDevice = assigned.get(device.mac);
    const name = device.alias || memberDevice?.n || device.name || 'جهاز بلا اسم';
    const action = assigned.has(device.mac) ? '<p>مضاف إلى العائلة</p>'
      : device.presence === 'connected' ? (actions.has(device.mac) ? btn('اختيار الجهاز', 'discovered-add', device.mac)
        : `<p class="warn">التحكم غير متاح لهذا الجهاز${controlNotes.has(device.mac) ? `: ${esc(controlNotes.get(device.mac))}` : ''}</p>`) : '';
    const lastSeen = device.lastSeenAt == null ? 'وقت آخر ظهور غير متاح' : `آخر ظهور ${timeLabel(device.lastSeenAt)}`;
    const origin = routerChosenType(device, memberDevice) ? 'اختيارك' : { model: 'موديل الجهاز', router: 'فئة الراوتر', system: 'نظام الجهاز',
      network: 'النوع المعلن على الشبكة', browser: 'متصفح الجهاز', name: 'اسم الجهاز', fing: 'Fing', dhcp: 'بصمة الاتصال (DHCP)', fingerbank: 'Fingerbank' }[device.typeSource];
    const review = canReviewRouterDevice(inventory, device)
      ? btn(device.review ? 'تعديل المراجعة' : 'مراجعة الجهاز', 'router-device-review', device.mac) : '';
    const typeLabel = routerDeviceType(device, memberDevice);
    const unknown = !routerDeviceCategory(device, memberDevice);
    return `<div class="device inv-card presence-${esc(device.presence)}"><div class="device-top"><span class="big art-tile">${deviceArtSvg(unknown ? deviceLook('', device.model, device.alias, memberDevice?.n, device.name) : deviceLook(typeLabel, device.model, device.alias, memberDevice?.n, device.name), device.model)}</span><div class="device-id"><strong>${esc(name)}</strong>${device.model && device.model !== name ? `<span class="inv-model">${esc(device.model)}</span>` : ''}${device.address ? `<span class="inv-ip" dir="ltr">IP ${esc(device.address)}</span>` : ''}${privateMac(device.mac) ? `<span class="inv-private" title="هذا الجهاز يستخدم «عنوان Wi-Fi خاص» عشوائيًا؛ قد يتغيّر ولا يكشف نوعه. أطفئه لشبكة البيت من إعدادات الجوال، أو افتح رابط FamilyNito منه واضغط «تعرّف على هذا الجهاز».">عنوان خاص</span>` : ''}${sharingBadge(device.mac)}<small dir="ltr">${esc(device.mac)}</small></div></div>
      <div class="inv-meta"><span class="pill${unknown ? ' pill-unknown' : ''}">${esc(typeLabel)}</span>${origin ? ` <small>${esc(origin)}</small>` : ''}</div>
      <p class="inv-presence"><i aria-hidden="true"></i>${statuses[device.presence]}</p>
      <small class="inv-seen">${esc(lastSeen)}</small>${routerReviewCard(device)}${action}<div class="tools">${btn('تعديل الاسم والنوع', 'router-device-label', device.mac)}${review}${generalMark(device.mac)}${wakeButton(device.mac, device.userType || device.type)}</div></div>`;
  }).join('');
  const status = current ? (inventory.capturedAt ? `<p><small>آخر قراءة ${esc(timeLabel(inventory.capturedAt))}</small></p>` : '')
    : '<p role="status">بانتظار قراءة حديثة من الراوتر. تعرض القائمة آخر ظهور محفوظ.</p>';
  const list = cards ? `<div class="grid inv-grid">${cards}</div>` : empty(query || inventoryTypeFilter ? 'لا أجهزة تطابق البحث أو النوع المختار.' : 'لا أجهزة في هذه القائمة.');
  return `${status}${query ? '' : `<div class="personTabs">${tabs}</div>`}${inventoryTypeChips(query ? available : chipBase, assigned)}${list}`;
}

function routerDeviceLabelForm() {
  const device = state.deviceInventory?.devices.find((item) => item.mac === inventoryLabelMac);
  if (!device) return '';
  return `<div class="sharepanel"><h4>تعديل اسم الجهاز ونوعه</h4><p><bdi>${esc(device.mac)}</bdi></p>
    <label>الاسم <input id="router-device-alias" maxlength="80" value="${esc(device.alias || '')}" placeholder="${esc(device.name)}"></label>
    <label>النوع <select id="router-device-type">${option('', 'تلقائي', device.userType || '')}${options(types, device.userType)}</select></label>
    <div class="tools">${btn('حفظ','router-device-label-save','','primary')}${btn('إلغاء','router-device-label-cancel')}</div></div>`;
}

const routerReviewHelp = 'قرارات المراجعة مسجّلة داخل FamilyNito فقط. السماح بالإنترنت أو منعه يتطلب تفعيل التحكم من صفحة إدارة راوتر يدعم الميزة. دعم اشتراط إذن المالك للأجهزة الجديدة غير مؤكد على H138-380.';

function routerDeviceReviewPanel() {
  const inventory = state.deviceInventory;
  if (!isOwner() || !inventory) return '';
  const canRecord = canRecordRouterReview(inventory);
  const before = canRecord ? btn('مراجعة جهاز قبل اتصاله', 'router-device-review-before') : '';
  const reviewed = inventory.reviewedUnseen || [];
  const previous = reviewed.length ? `<details id="router-reviewed-unseen"${$('router-reviewed-unseen')?.open ? ' open' : ''}>
    <summary>مراجعات قبل الاتصال (${reviewed.length})</summary>
    <ul>${reviewed.map((entry) => `<li><bdi>${esc(entry.mac)}</bdi>${routerReviewCard(entry)}
      ${canRecord ? btn('تعديل المراجعة', 'router-device-review-before', entry.mac) : ''}</li>`).join('')}</ul></details>` : '';
  const open = $('router-review-panel')?.open || inventoryReviewDraft?.preconnect ? ' open' : '';
  return `<details class="sharepanel" id="router-review-panel"${open}><summary>اعتماد جهاز مسبقًا (قبل أن يتصل)${reviewed.length ? ` — ${reviewed.length}` : ''}</summary>${empty(routerReviewHelp)}${before}${previous}</details>`;
}

function routerDeviceReviewForm(where = 'manage') {
  const draft = inventoryReviewDraft;
  const inventory = state.deviceInventory;
  if (!isOwner() || !draft || draft.binding !== inventory?.router) return '';
  if (where === 'connected' && draft.preconnect) return '';
  const device = inventory.devices.find(({ mac }) => mac === draft.mac);
  const cancel = btn('إلغاء', 'router-device-review-cancel');
  if (!(draft.preconnect ? canRecordRouterReview(inventory) : canReviewRouterDevice(inventory, device))) {
    const message = draft.preconnect ? 'حدّث قائمة الراوتر قبل تسجيل المراجعة.'
      : 'حدّث القائمة وأعد توصيل الجهاز قبل تسجيل المراجعة.';
    return `<div id="router-device-review-editor" class="sharepanel"><p role="status">${message}</p>${cancel}</div>`;
  }
  const address = draft.enterMac
    ? `<label>عنوان MAC للجهاز <input id="router-device-review-mac" dir="ltr" required maxlength="17" placeholder="02:12:34:56:78:9A" value="${esc(draft.mac)}" spellcheck="false"></label>`
    : `<p>عنوان الجهاز <bdi>${esc(draft.mac)}</bdi></p>`;
  return `<div id="router-device-review-editor" class="sharepanel"><form id="router-device-review-form" method="post">
    <h4>${draft.preconnect ? 'مراجعة جهاز قبل اتصاله' : 'مراجعة الجهاز'}</h4>${address}
    <label>اسم الجهاز <input id="router-device-review-name" dir="auto" required maxlength="80" value="${esc(draft.name)}" placeholder="${esc(device?.alias || device?.name)}"></label>
    <label>النوع <select id="router-device-review-type" required>${option('', 'اختر نوع الجهاز', draft.type)}${options(types, draft.type)}</select></label>
    <div class="tools"><button class="primary" type="submit" value="approved">تسجيل الاعتماد</button>
      <button type="submit" value="rejected">تسجيل الرفض</button>${cancel}</div></form></div>`;
}

function routerTypeScanSummary() {
  if (!routerTypeScan) return '';
  if (routerTypeScan.pending) return '<p role="status">جارٍ قراءة معلومات أنواع الأجهزة…</p>';
  if (routerTypeScan.error) return `<p role="status">${esc(routerTypeScan.error)}</p>`;
  const { typeScan: scan, deviceCount, identifiedCount } = routerTypeScan;
  const phoneDetail = scan.fingAllowed ? 'يقرأ FamilyNito أحدث نتائج Fing المتاحة على كمبيوتر البيت. أبقِ Fing Desktop قيد التشغيل هناك.'
    : 'افتح رابط FamilyNito الآمن من الجوال لقراءة نتائج Fing.';
  const detail = !scan.localSetup ? phoneDetail
    : !scan.routerAddresses ? 'قراءة الراوتر الحالية ما فيها عناوين اتصال للأجهزة المتصلة.'
    : !scan.eligible ? 'تعذرت مطابقة عناوين الأجهزة مع الشبكة المحلية المباشرة للكمبيوتر.'
    : `أمكن فحص ${scan.eligible} من ${scan.connected} جهازًا متصلًا. أعطت إعلانات الشبكة نوعًا واضحًا لـ${scan.localMatches} منها.`;
  const fing = {
    ready: `أضافت قراءة نتائج Fing نوعًا تقديريًا لـ${scan.fingMatches ?? 0} من الأجهزة.`,
    rejected: 'رفض Fing مفتاح الربط. راجع المفتاح في إعدادات Fing Desktop على كمبيوتر البيت.',
    unavailable: scan.localSetup ? 'تعذرت قراءة نتائج Fing. تأكد من تشغيل Fing Desktop وتفعيل Local API.'
      : 'تعذرت قراءة النتائج. تأكد من تفعيل Local API في Fing Desktop.',
    notConfigured: state.canConfigureFing ? 'يمكنك تفعيل Fing من الإعداد الاختياري أعلى القائمة.'
      : 'فعّل Local API واحفظ مفتاح Fing في FamilyNito على كمبيوتر البيت.',
    notRun: scan.fingAllowed ? 'تتطلب قراءة Fing أجهزة يمكن مطابقتها مع الشبكة المحلية لكمبيوتر البيت.' : '',
  }[scan.fingStatus];
  const fingRead = Number.isFinite(scan.fingReadAt) && scan.fingReadAt > 0
    ? `<p><small>وقت قراءة FamilyNito لنتائج Fing ${esc(timeLabel(scan.fingReadAt))}</small></p>` : '';
  return `<div class="sharepanel" role="status"><strong>النوع معروف لـ${esc(identifiedCount)} من أصل ${esc(deviceCount)} جهازًا في القائمة</strong>
    <p>${esc(detail)}</p>${fing ? empty(fing) : ''}${fingRead || `<small>${esc(timeLabel(scan.at))}</small>`}</div>`;
}

const FINGERBANK_STATUS = { ready: 'يعمل ✓', rejected: 'رفض المفتاح — انسخه من حسابك في Fingerbank من جديد.',
  limited: 'وصل الحد المجاني (300 طلب في الساعة) — حاول بعد ساعة.', unavailable: 'لم يرد — تحقق من اتصال الإنترنت.' };

function fingerbankSetupView() {
  if (!isOwner() || !state.canConfigureFing) return '';
  const configured = state.fingerbankConfigured;
  const open = $('fingerbank-setup')?.open ? ' open' : '';
  return `<details class="sharepanel" id="fingerbank-setup"${open}><summary>تعرّف احتياطي عبر Fingerbank</summary>
    <p>اختياري. يُستخدم فقط للأجهزة التي لم يتعرّف عليها FamilyNito ولا Fing، مثل بعض الجوالات. سجّل مجانًا في <bdi>fingerbank.org</bdi> وانسخ مفتاح API من حسابك.</p>
    <p>يُرسل إلى Fingerbank عنوان MAC واسم الجهاز فقط للأجهزة غير المعروفة، بحد أقصى 25 جهازًا في كل فحص، ويُحفظ الناتج 7 أيام.</p>
    <p><a href="https://www.fingerbank.org/usage/" target="_blank" rel="noopener noreferrer">التسجيل في Fingerbank</a></p>
    <form id="fingerbank-setup-form" method="post" autocomplete="off">
      <label>مفتاح Fingerbank <input id="fingerbank-api-key" type="password" dir="ltr" required minlength="20" maxlength="80" autocomplete="off"></label>
      <div class="tools"><button type="submit" class="primary">${configured ? 'تحديث مفتاح Fingerbank' : 'حفظ مفتاح Fingerbank'}</button>
        ${configured ? btn('إزالة مفتاح Fingerbank', 'fingerbank-remove') : ''}</div>
    </form>
    ${configured ? `<p class="link-${fingerbankPill()[0]}"><b>حالة Fingerbank: ${esc(fingerbankPill()[1])}</b></p>` : ''}
    ${configured ? `<p>مفتاح Fingerbank محفوظ.${state.fingerbankStatus ? ` آخر فحص: ${esc(FINGERBANK_STATUS[state.fingerbankStatus] || '')}` : ' سيُستخدم في فحص الأنواع القادم.'}</p>` : ''}
  </details>`;
}

function configureFingerbank(remove = false) {
  if (!isOwner() || !state.canConfigureFing || busy || sessionEnded || (remove && !state.fingerbankConfigured)) return;
  const input = $('fingerbank-api-key');
  const apiKey = (input?.value ?? '').trim();
  if (input) input.value = '';
  if (!remove && !/^[A-Za-z0-9]{20,80}$/u.test(apiKey)) return setNotice('مفتاح Fingerbank أحرف إنجليزية وأرقام فقط (20 إلى 80 خانة).');
  return perform(remove ? 'network.fingerbank.remove' : 'network.fingerbank.save', remove ? {} : { apiKey }, () => { routerTypeScan = null; });
}

function fingSetupView() {
  if (!isOwner() || !state.canConfigureFing) return '';
  const configured = state.fingConfigured;
  const open = $('fing-setup')?.open ? ' open' : '';
  return `<details class="sharepanel" id="fing-setup"${open}><summary>التعرّف عبر Fing</summary>
    <p>اختياري. شغّل Fing Desktop على هذا الكمبيوتر. من الملف الشخصي افتح <bdi>Agent Settings</bdi> ثم <bdi>Local API</bdi>، فعّله على المنفذ 49090 واحفظ مفتاح الربط.</p>
    <p>يستخدم Fing خدمته السحابية للتعرّف على الأجهزة، ويقرأ FamilyNito النتائج من Fing على الكمبيوتر.</p>
    <p><a href="https://help.fing.com/hc/en-us/articles/26375898278940-Connect-3rd-Party-Apps-to-Fing-Local-API" target="_blank" rel="noopener noreferrer">دليل الإعداد من Fing</a></p>
    <form id="fing-setup-form" method="post" autocomplete="off">
      <label>مفتاح ربط Fing <input id="fing-api-key" type="password" dir="ltr" required minlength="8" maxlength="64" autocomplete="off"></label>
      <small>من 8 إلى 64 حرفًا بدون مسافات.</small>
      <div class="tools"><button type="submit" class="primary">${configured ? 'تحديث مفتاح Fing' : 'حفظ مفتاح Fing'}</button>
        ${configured ? btn('إزالة مفتاح Fing', 'fing-remove') : ''}</div>
    </form>
    <div class="tools">${btn('تثبيت خدمة Fing', 'fing-stabilize')}<small>مرة واحدة: تجعل Fing يبدأ مع ويندوز ويعيد تشغيل نفسه إذا توقف، حتى لا يتغيّر مفتاحه. يطلب ويندوز موافقتك.</small></div>
    ${configured ? `<p>مفتاح Fing محفوظ.${state.fingLink?.status === 'ready' ? ' Fing متصل ويعمل ✓' : state.fingLink?.status === 'rejected' ? ' Fing رفض المفتاح — انسخه من Local API واحفظه من جديد.' : FING_REASONS[state.fingLink?.reason] ? ` ${FING_REASONS[state.fingLink.reason].long}${state.fingLink.detail ? ` (رمز: <bdi>${esc(state.fingLink.detail)}</bdi>)` : ''}` : ''}</p>` : ''}
  </details>`;
}

function privateMacNotice(list) {
  const hidden = (list || []).filter((device) => device.presence === 'connected' && privateMac(device.mac) && !device.userType && !device.type);
  if (!hidden.length) return '';
  return `<div class="notice-private"><strong>${esc(hidden.length)} جهاز متصل يستخدم «عنوان Wi-Fi خاص»</strong>
    <p>غالبًا جوالات. هذا العنوان عشوائي فلا يكشف نوع الجهاز، وقد يتغيّر فيُفلت من الحجب. لكل جوال من جوالات العائلة اختر واحدًا:</p>
    <ul><li><b>آيفون:</b> الإعدادات ← Wi-Fi ← (i) بجانب شبكة البيت ← أطفئ «عنوان Wi-Fi خاص».</li>
    <li><b>أندرويد:</b> الإعدادات ← Wi-Fi ← شبكة البيت ← الخصوصية ← «استخدام عنوان MAC الجهاز».</li>
    <li>أو افتح رابط FamilyNito من الجوال وهو على واي فاي البيت واضغط «تعرّف على هذا الجهاز».</li></ul></div>`;
}

function routerDeviceResults() {
  const discovered = state.discovered || [];
  const assigned = new Map(devices().map((device) => [device.mac, device]));
  const summary = routerTypeScanSummary();
  if (state.deviceInventory) return summary + privateMacNotice(state.deviceInventory.devices) + routerInventoryResults(state.deviceInventory, assigned, discovered);
  if (!state.network?.ready) return summary + empty(state.network?.configured
    ? 'بانتظار قراءة الراوتر. ستظهر الأجهزة تلقائيًا عند اكتمال الاتصال.' : 'اربط الراوتر لعرض الأجهزة المتصلة.');
  const query = inventorySearch.trim().toLowerCase();
  const visible = discovered.filter((d) => matchesInventoryType(d, assigned) && (!query || [d.name, d.mac, routerDeviceType(d, assigned.get(d.mac))]
    .some((label) => label?.toLowerCase().includes(query))));
  const cards = visible.map((d) => {
    const memberDevice = assigned.get(d.mac);
    const sourceName = { fing: 'Fing', dhcp: 'DHCP', fingerbank: 'Fingerbank' }[d.typeSource];
    const source = sourceName && !routerChosenType(d, memberDevice) ? ` <small>${sourceName}</small>` : '';
    return `<div class="device"><strong>${esc(memberDevice?.n || d.name || 'جهاز بلا اسم')}</strong><small dir="ltr">${esc(d.mac)}</small><p>${esc(routerDeviceType(d, memberDevice))}${source}</p>${memberDevice ? '<p>مضاف إلى العائلة</p>' : d.canControl ? btn('اختيار الجهاز','discovered-add',d.mac) : `<p class="warn">التحكم غير متاح لهذا الجهاز${d.controlNote ? `: ${esc(d.controlNote)}` : ''}</p>`}</div>`;
  }).join('');
  return `${summary}<h3>الأجهزة المكتشفة من الراوتر (${esc(discovered.length)})</h3>${cards ? `<div class="grid">${cards}</div>` : empty(query ? 'لا أجهزة تطابق البحث.' : 'لا أجهزة في قراءة الراوتر الحالية.')}`;
}

function updateRouterDevices() {
  const pane = $('router-device-results');
  if (!pane || !isOwner()) return false;
  pane.innerHTML = routerDeviceResults();
  const mode = currentMode();
  document.body.classList.toggle('night', mode === 'نوم');
  document.body.dataset.mode = mode;
  const modeButtons = document.querySelectorAll?.('#body .modebar [data-act="mode"]') || [];
  const selected = selectedMode(mobileScope);
  for (const button of modeButtons) {
    const active = button.dataset.value === selected;
    button.classList.toggle('selected', active);
    button.classList.toggle('active', active);
  }
  return true;
}

function manageDevicesView() {
  let html = peopleNavigation('manage',manageScope);
  if (isOwner()) {
    html += `<div class="personTabs">${[['list','الأجهزة المسندة'],['add','إضافة جهاز'],['person','إضافة ابن / فرد']].map(([key,label]) => btn(label,'manage-view',key,manageView === key ? 'active' : '')).join('')}</div>`;
    if (manageView === 'person') return html + card(`<h3>إضافة ابن أو فرد</h3><input id="pn" placeholder="الاسم" maxlength="80"><select id="ps" aria-label="الفئة">${options(['ذكر','أنثى','مشترك'])}</select><label><input id="adult" type="checkbox"> بالغ <small>(البالغ لا تُطبَّق عليه القيود حتى يوافق بنفسه؛ اتركها فارغة للأبناء)</small></label>${btn('إضافة فرد','person-add','','primary')}`);
    if (manageView === 'add') {
      const identify = state.canIdentifyThisDevice ? btn('تعرّف على هذا الجهاز', 'router-identify-device') : '';
      const tools = `<div class="tools search-tools"><label>بحث في كل الأجهزة <input id="router-inventory-search" type="search" maxlength="100" autocomplete="off" placeholder="اسم الجهاز أو النوع أو عنوان MAC" value="${esc(inventorySearch)}"></label>${btn('تحديث القائمة', 'network-refresh')}${btn('فحص أنواع الأجهزة', 'router-detect-types')}${identify}</div>`;
      return html + card(`<h3>إضافة جهاز</h3><input id="dn" placeholder="اسم الجهاز" maxlength="80"><input id="dm" dir="ltr" placeholder="عنوان MAC"><select id="dt" aria-label="نوع الجهاز">${options(types,'أخرى')}</select><select id="dp" aria-label="فرد العائلة">${option('', 'اختر الفرد','')}${people().map((p) => option(p.id,p.n,manageScope === 'p' + p.id ? p.id : '')).join('')}${option('new', '➕ فرد جديد…', people().length ? '' : 'new')}</select><span id="new-person" class="${people().length ? 'hidden' : ''}"><input id="dpn" placeholder="اسم الفرد الجديد" maxlength="80"><select id="dps" aria-label="فئة الفرد الجديد">${options(['ذكر','أنثى','مشترك'])}</select><label><input id="dpa" type="checkbox"> بالغ <small>(اتركها فارغة للأبناء)</small></label></span>${btn('إضافة','device-add','','primary')}${addDeviceError ? `<p class="warn">${esc(addDeviceError)}</p>` : people().length ? '' : '<p>لا يوجد أفراد بعد: اكتب اسم الفرد الجديد مع الجهاز وسيُضافان معًا.</p>'}<h3>أجهزة الراوتر</h3>${tools}${fingSetupView()}${fingerbankSetupView()}${routerDeviceReviewPanel()}${routerDeviceLabelForm()}${routerDeviceReviewForm()}<div id="router-device-results">${routerDeviceResults()}</div>`);
    }
  }
  return html + card(filterBar() + `<div class="scroll"><table><tr><th>الجهاز</th><th>النوع</th><th>الفرد</th><th>الإسناد</th><th>الثقة</th></tr>${filtered().filter((d) => scope(manageScope).includes(d)).map((d) => `<tr><td>${esc(d.n)}<br><small dir="ltr">${esc(d.mac)}</small></td><td>${esc(d.type)}</td><td>${esc(pname(d.p))}</td><td>${isOwner() ? `<select data-reassign="${esc(d.id)}" aria-label="إسناد الجهاز">${option('', 'اختر الفرد', d.p ?? '')}${people().map((p) => option(p.id,p.n,d.p)).join('')}</select>` : '—'}</td><td>${d.trusted || d.verified ? 'موثّق' : 'بانتظار التحقق'}${isOwner() && d.p && (d.trusted || d.verified) ? btn('اقتران الجهاز','child-pair',d.id) : ''}</td></tr>`).join('')}</table></div>`);
}

const timePresets = [['بعد المدرسة', '16:00', '20:00'], ['المساء', '18:00', '21:00'], ['العصر', '15:00', '18:00'], ['اليوم كامل', '08:00', '22:00']];

function timeText(value) {
  const [h, m] = String(value || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return '—';
  const hour = h % 12 || 12;
  const part = h < 12 ? 'صباحًا' : h < 15 ? 'ظهرًا' : h < 18 ? 'عصرًا' : 'مساءً';
  return `${hour}${m ? ':' + String(m).padStart(2, '0') : ''} ${part}`;
}

function durationText(from, to) {
  const toMin = (v) => { const [h, m] = String(v || '').split(':').map(Number); return h * 60 + m; };
  let span = toMin(to) - toMin(from);
  if (!Number.isFinite(span)) return '';
  if (span <= 0) span += 1440;
  const h = Math.floor(span / 60), m = span % 60;
  const hours = h === 1 ? 'ساعة' : h === 2 ? 'ساعتان' : h >= 3 && h <= 10 ? `${h} ساعات` : h ? `${h} ساعة` : '';
  return [hours, m ? `${m} دقيقة` : ''].filter(Boolean).join(' و');
}

function timeRange(fromId, toId, from, to) {
  return `<div class="time-range" data-time-range>
    <label class="time-tile"><span>من</span><input id="${fromId}" type="time" value="${esc(from)}" data-time-input><b data-time-text="${fromId}">${esc(timeText(from))}</b></label>
    <span class="time-arrow" aria-hidden="true">←</span>
    <label class="time-tile"><span>إلى</span><input id="${toId}" type="time" value="${esc(to)}" data-time-input><b data-time-text="${toId}">${esc(timeText(to))}</b></label>
    <p class="time-duration" data-time-duration>المدة: ${esc(durationText(from, to))}${to <= from ? ' (تمتد لليوم التالي)' : ''}</p>
  </div>
  <div class="time-presets"><small>اختيار سريع:</small>${timePresets.map(([name, f, t]) => `<button type="button" data-act="time-preset" data-value="${esc(`${fromId}|${toId}|${f}|${t}`)}"><b>${esc(name)}</b><small>${esc(timeText(f))} – ${esc(timeText(t))}</small></button>`).join('')}</div>`;
}

function refreshTimeRange(range) {
  if (!range) return;
  const [a, b] = range.querySelectorAll('[data-time-input]');
  for (const input of [a, b]) {
    const text = range.querySelector(`[data-time-text="${input.id}"]`);
    if (text) text.textContent = timeText(input.value);
  }
  const duration = range.querySelector('[data-time-duration]');
  if (duration) duration.textContent = a.value && b.value
    ? `المدة: ${durationText(a.value, b.value)}${b.value <= a.value ? ' (تمتد لليوم التالي)' : ''}` : 'اختر وقت البداية والنهاية.';
}

function schedulesView() {
  let html = card(`<div class="personTabs">${[['allow','فترة سماح'],['block','قطع مؤقت'],['list','الجداول المحفوظة']].map(([key,label]) => btn(label,'schedule-view',key,scheduleView === key ? 'active' : '')).join('')}</div>`);
  if (scheduleView === 'block') {
    html += card(`<h3>قطع الإنترنت لمدة محددة</h3>${targets('schedule',scheduleScope)}<div class="tools">${[1,3,7,30].map((n) => btn(n===1?'يوم':n===3?'ثلاثة أيام':n===7?'أسبوع':'شهر','timed-block',n,'danger')).join('')}</div><label>مدة مخصصة بالأيام <input id="blockdays" type="number" min="1" max="365" value="2"></label>${btn('تطبيق القطع المؤقت','timed-block','custom','danger')}`);
  } else if (scheduleView === 'allow') {
    html += card(`<h3>إضافة فترة سماح</h3><small>يكون الإنترنت متاحًا للأجهزة المختارة في هذه الفترة.</small>
      <div class="sched-fields"><label>لمن؟ ${targets('schedule',scheduleScope)}</label><label>اليوم <select id="day" aria-label="اليوم">${options(days)}</select></label></div>
      ${timeRange('from', 'to', '16:00', '20:00')}
      <div class="sched-actions">${btn('حفظ الفترة','schedule-save','','primary')}</div>`);
  }
  const schedules = state.schedules || [];
  html += card(filterBar() + `<div class="scroll"><table><tr><th>الفرد</th><th>الجهاز</th><th>النوع</th><th>اليوم</th><th>من</th><th>إلى</th><th>إجراء</th></tr>${filtered().map((d) => {
    const rows = schedules.filter((s) => scope(s.t).includes(d));
    return (rows.length ? rows : [null]).map((s) => `<tr><td>${esc(pname(d.p))}</td><td>${esc(d.n)}</td><td>${esc(d.type)}</td><td>${esc(s?.day || '—')}</td><td>${esc(s?.from || '—')}</td><td>${esc(s?.to || '—')}</td><td>${s ? btn('حذف','schedule-remove',s.id) : btn('جدولة','scope','schedule:d' + d.id)}</td></tr>`).join('');
  }).join('')}</table></div>`);
  return html + card('<h3>القطع المؤقت</h3>' + ((state.blocks || []).map((b) => `<p>${esc(scopeName(b.t))} — حتى ${esc(timeLabel(b.end))} ${btn('إلغاء','cancel-block',b.id)}</p>`).join('') || 'لا قطع مؤقت.'));
}

function filteringDescription() {
  return state.network?.capabilities?.siteFiltering
    ? 'يطبّق الموصل القواعد على نطاقات الإنترنت المرتبطة بالخدمة. تحدّ النطاقات المشتركة وDNS المشفّر من دقة حجب التطبيقات.'
    : 'يمكن حفظ القواعد محليًا. فلترة التطبيقات والنطاقات غير متاحة عبر الموصل الحالي.';
}

function ruleSummary(rule) {
  return [rule.kind, rule.kind === 'زمني' && (rule.day || 'كل يوم'), rule.kind === 'زمني' && `${rule.from}–${rule.to}`, rule.support === 'unsupported' && 'لا توجد نطاقات مدعومة لهذه القاعدة']
    .filter(Boolean).join(' • ');
}

function ruleFields(prefix, index, rule) {
  return `<label>اليوم <select id="${prefix}d${index}">${options(days,rule?.day || 'كل يوم')}</select></label><label>من <input type="time" id="${prefix}f${index}" value="${esc(rule?.from || '16:00')}"></label><label>إلى <input type="time" id="${prefix}t${index}" value="${esc(rule?.to || '20:00')}"></label>`;
}

const ruleGroups = [
  ['حماية أساسية', 'يُنصح بتفعيلها للأبناء', ['المواقع الإباحية','القمار','الاحتيال','VPN']],
  ['التواصل الاجتماعي', '', ['Snapchat','TikTok','Instagram','Facebook']],
  ['الفيديو والألعاب', '', ['YouTube','Netflix','Roblox']],
];

const ruleBadges = { 'المواقع الإباحية': '18+', 'القمار': '♠', 'الاحتيال': '!', 'VPN': '⇄' };

// القواعد الموروثة: قاعدة على «الجميع» أو على الفرد تنطبق على أجهزته أيضًا، فنُظهرها بدل «مسموح» المضلِّلة.
function parentScopes(target) {
  if (target === 'all') return [];
  if (target.startsWith('p')) return ['all'];
  const d = device(target.slice(1));
  return d?.p ? [`p${d.p}`, 'all'] : ['all'];
}
function inheritedRule(category, rules) {
  for (const parent of parentScopes(filterScope)) {
    const rule = rules.find((row) => row.t === parent && row.c === category);
    if (rule) return rule;
  }
  return null;
}

function ruleRow(category, rules) {
  const i = cats.indexOf(category);
  const r = rules.find((rule) => rule.t === filterScope && rule.c === category);
  const inherited = r ? null : inheritedRule(category, rules);
  const status = r ? `<span class="rule-state ${r.kind === 'زمني' ? 'timed' : 'blocked'}">${esc(ruleSummary(r))}</span>`
    : inherited ? `<span class="rule-state ${inherited.kind === 'زمني' ? 'timed' : 'blocked'}">${esc(ruleSummary(inherited))} • من قاعدة «${esc(scopeName(inherited.t))}»</span>`
    : '<span class="rule-state open">مسموح</span>';
  const inheritedNote = inherited ? `<p class="warn">هذا التطبيق محجوب هنا بقاعدة على «${esc(scopeName(inherited.t))}». لإلغاء الحجب عن الكل انتقل إلى تلك القاعدة: ${btn(`فتح قواعد «${esc(scopeName(inherited.t))}»`, 'scope', `filter:${inherited.t}`)}</p>` : '';
  return `<li class="rule-row${r || inherited ? ' is-blocked' : ''}"><details data-keep="rule-${i}"><summary><span class="rule-badge" aria-hidden="true">${esc(ruleBadges[category] || String(category).slice(0, 1))}</span><span class="rule-name"><bdi>${esc(category)}</bdi></span>${status}<span class="rule-edit-label">${r ? 'تعديل' : 'حجب'}</span></summary>
    <div class="rule-edit">${inheritedNote}<label>نوع الحجب <select id="rk${i}" aria-label="نوع الحجب">${options(['دائم','زمني'],r?.kind)}</select></label><div class="time-fields">${ruleFields('r',i,r)}</div>
    <div class="rule-actions">${btn(r ? 'حفظ التعديل' : 'حجب','rule-save',i,'primary')}${r ? btn('إلغاء الحجب','rule-remove',i) : ''}</div></div></details></li>`;
}

function rulesView() {
  const rules = state.rules || [];
  const mine = rules.filter((r) => r.t === filterScope);
  const custom = mine.filter((r) => !cats.includes(r.c));
  const inheritedCount = rules.filter((r) => parentScopes(filterScope).includes(r.t) && !mine.some((own) => own.c === r.c)).length;
  const deviceChips = scope(filterScope).map((d) => btn(d.n,'scope','filter:d' + d.id,filterScope === 'd' + d.id ? 'active' : '')).join('');
  const target = `<section class="card rule-target"><div class="rule-step"><span>١</span><div><h3>لمن تطبّق القواعد؟</h3><small>اختر فردًا أو جهازًا محددًا. القاعدة على جهاز تتقدّم على قاعدة الفرد.</small></div></div>
    ${peopleNavigation('filter',filterScope)}${deviceChips ? `<div class="device-chips"><small>أو جهاز محدد:</small>${deviceChips}</div>` : ''}
    <p class="rule-scope-line">القواعد الحالية لـ <b>${esc(scopeName(filterScope))}</b>: ${mine.length ? `${mine.length} محجوب` : 'لا يوجد حجب خاص به'}${inheritedCount ? ` + ${inheritedCount} ${inheritedCount === 1 ? 'قاعدة موروثة' : 'قواعد موروثة'} من ${parentScopes(filterScope).map((t) => `«${esc(scopeName(t))}»`).join(' و')}` : ''}</p>
    <div class="tools">${btn('→ رجوع إلى لوحة التحكم', 'tab', 0)}${btn('قطع كلي بدل الجزئي', 'pause', filterScope, 'danger')}</div></section>`;
  const grouped = new Set(ruleGroups.flatMap((g) => g[2]));
  const others = cats.filter((c) => !grouped.has(c));
  const groups = [...ruleGroups, ...(others.length ? [['أخرى', '', others]] : [])].map(([title, hint, list]) => `<div class="rule-group"><h4>${esc(title)}${hint ? ` <small>${esc(hint)}</small>` : ''}</h4><ul class="rule-list">${list.map((c) => ruleRow(c, rules)).join('')}</ul></div>`).join('');
  const apps = `<section class="card"><div class="rule-step"><span>٢</span><div><h3>التطبيقات والفئات</h3><small>اضغط على أي تطبيق لحجبه دائمًا أو في وقت محدد.</small></div></div>${groups}</section>`;
  const domain = `<section class="card"><div class="rule-step"><span>٣</span><div><h3>حجب موقع بعينه</h3><small>اكتب اسم الموقع مثل example.com</small></div></div>
    <div class="domain-form rule-edit"><label>الموقع <input id="domain" dir="ltr" placeholder="example.com" maxlength="253"></label><label>نوع الحجب <select id="domain-kind" aria-label="نوع حجب النطاق">${options(['دائم','زمني'])}</select></label><div class="time-fields">${ruleFields('domain-',0)}</div><div class="rule-actions">${btn('حجب الموقع','domain-save','','primary')}</div></div>
    ${custom.length ? `<ul class="rule-list custom-list">${custom.map((r) => `<li class="rule-row is-blocked"><div class="rule-static"><span class="rule-badge" aria-hidden="true">⌁</span><span class="rule-name"><bdi>${esc(r.c)}</bdi></span><span class="rule-state ${r.kind === 'زمني' ? 'timed' : 'blocked'}">${esc(ruleSummary(r))}</span>${btn('إزالة','domain-remove',r.id)}</div></li>`).join('')}</ul>` : ''}</section>`;
  return target + apps + domain + `<p class="rule-footnote">${esc(filteringDescription())}</p>`;
}

function domainListEditor(key, title, details) {
  const domains = state.settings?.[key] || [];
  return card(`<h3>${esc(title)}</h3><p>${esc(details)}</p><label>نطاقات الخدمة <textarea id="${key}" rows="3" maxlength="6096" dir="ltr" style="width:100%;font:inherit" placeholder="example.com">${esc(domains.join('\n'))}</textarea></label>${btn('حفظ النطاقات','domains-save',key,'primary')}`);
}

function modesView() {
  const bg = ['#e1f1f3','#243c59','#dcefe2','#eee5fa'];
  const fg = ['#10556b','#fff','#17653e','#593a8c'];
  const selected = selectedMode(modeScope);
  const domains = isOwner() ? domainListEditor('educationDomains','خدمات المذاكرة','أدخل نطاقات المنصات التعليمية المسموح بها، نطاقًا واحدًا في كل سطر.')
    + domainListEditor('entertainmentDomains','خدمات الترفيه','أدخل نطاقات خدمات الترفيه التي تريد السماح بها أثناء هذا الوضع.') : '';
  return card(`<h3>الوضع الحالي: ${esc(selected)}</h3><div class="tools">${targets('mode',modeScope)}<label>المدة بالدقائق <input id="mode-duration" type="number" min="1" max="1440" value="${esc(modeDuration)}"></label></div><div class="grid">${modeNames.map((name,i) => `<button type="button" class="modeCard ${name === selected ? 'chosen' : ''}" style="background:${bg[i]};color:${fg[i]}" data-act="mode" data-value="${esc(name)}">${['☀','☾','📚','🎮'][i]} ${esc(name)}</button>`).join('')}</div><p>${esc(filteringDescription())}</p>`) + domains;
}

const requestStatuses = {pending:'بانتظار القرار',approved:'مقبول',rejected:'مرفوض',cancelled:'ملغى لتغير الإسناد',canceled:'ملغى لتغير الإسناد',applicationFailed:'تعذر التطبيق'};
function isPending(q) {
  return ['pending','بانتظار القرار'].includes(q.status);
}

function requestCards(canDecide) {
  return requests().map((q) => `<div class="requestCard"><h3>${esc(q.requesterName)}</h3><p>الجهاز: ${esc(q.deviceName)} • ${esc(q.deviceType)}<br>وقت الطلب: ${esc(timeLabel(requestTimestamp(q)))}</p><p>${esc(q.min ?? q.minutes)} دقيقة — ${esc(requestStatuses[q.status] || q.status)}</p>${q.reason ? `<p>${esc(q.reason)}</p>` : ''}${q.decidedAt ? `<small>وقت القرار: ${esc(timeLabel(q.decidedAt))}</small>` : ''}${q.revokedAt ? `<p>انتهى الاستثناء عند تغيير الإسناد — ${esc(timeLabel(q.revokedAt))}</p>` : ''}${canDecide && isPending(q) ? `<div class="tools">${btn('موافقة','request-approve',q.id,'primary')}${btn('رفض','request-reject',q.id)}</div>` : ''}</div>`).join('') || empty('لا طلبات محفوظة.');
}

function requestForm() {
  const current = device(actor().deviceId);
  if (!current) return card(empty('يجب اقتران هذا الجهاز قبل تقديم طلب.'));
  return card(`<p>${esc(current.n)} • ${esc(pname(current.p))}</p><label>المدة بالدقائق <select id="reqmin">${options(['15','30','60'])}</select></label><label>السبب (اختياري) <input id="reqreason" maxlength="180"></label>${btn('إرسال الطلب','request-create','','primary')}`);
}

function privateRouterAddress(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value)) return false;
  const parts = value.split('.').map(Number);
  const [first, second] = parts;
  return parts.every((part) => part <= 255)
    && (first === 10 || first === 172 && second >= 16 && second <= 31 || first === 192 && second === 168);
}

function routerExternalLink(input, label, address) {
  if (!input || address !== undefined && !privateRouterAddress(address)) return '';
  try {
    const url = new URL(input);
    if (url.username || url.password) return '';
    if (address !== undefined) {
      if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== address) return '';
    } else if (url.protocol !== 'https:' || url.port || !routerSourceHosts.has(url.hostname)) {
      return '';
    }
    return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
  } catch {
    return '';
  }
}

function routerToolLink(identity, tools) {
  const path = '/api/router-tool?type=openwrt';
  return identity.id === 'openwrt' && tools?.openwrt === path ? `<a href="${path}" download>تنزيل موصل OpenWrt</a>` : '';
}

function routerIdentityView(identity, tools) {
  const caption = {
    vendorPage: 'التحكم المتاح من صفحة الراوتر حسب ما يتيحه جهازك.',
    connector: 'التحكم من FamilyNito يتطلب إعداد الموصل وفحص توافقه.',
    identificationOnly: 'هذا المدخل للتعرف على الموديل. حالة التحكم من FamilyNito غير مؤكدة.',
    unknown: 'حالة التحكم من FamilyNito غير مؤكدة.',
  };
  const name = identity.name || identity.model || 'الموديل غير معروف';
  const model = identity.model && identity.model !== name ? `<small><bdi>${esc(identity.model)}</bdi></small>` : '';
  const address = privateRouterAddress(identity.defaultAddress)
    ? `<p>العنوان الافتراضي <bdi>${esc(identity.defaultAddress)}</bdi></p>` : '';
  const steps = Array.isArray(identity.steps) && identity.steps.length
    ? `<ol>${identity.steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>` : '';
  const links = [routerToolLink(identity, tools), routerExternalLink(identity.sourceUrl, 'فتح المصدر الرسمي')].filter(Boolean);
  return `<div class="device"><strong><bdi>${esc(name)}</bdi></strong>${model}
    <p>${esc(caption[identity.status] || caption.unknown)}</p>${identity.details ? empty(identity.details) : ''}
    ${address}${steps}${links.length ? `<div class="tools">${links.join('')}</div>` : ''}</div>`;
}

function routerVerificationTarget(inspection) {
  const model = routerLoginModels.get(inspection?.identity?.id);
  if (!model || inspection.identity.model !== model || !privateRouterAddress(inspection.address)) return null;
  if (inspection.detection !== 'manual' && (inspection.detection !== 'reported' || !inspection.reachable)) return null;
  return { address: inspection.address, model };
}

function routerVerificationView(target, canConnect) {
  const verified = routerVerification?.address === target.address && routerVerification?.model === target.model;
  const count = routerVerification?.deviceCount;
  const linked = canConnect && state.network?.ready && state.network.router?.host === target.address
    && (state.network.routerModelId || state.network.router.model) === target.model;
  const title = canConnect ? 'ربط الراوتر وعرض الأجهزة' : 'التحقق من دخول الراوتر';
  if (linked) {
    const inventory = state.deviceInventory;
    const counts = inventory?.current ? `متصلة الآن (${inventory.devices.filter((device) => device.presence === 'connected').length})`
      : inventory ? 'حالة الأجهزة قيد التحقق' : `الأجهزة المكتشفة (${(state.discovered || []).length})`;
    return `<section class="sharepanel"><h4>${title}</h4><p class="on" role="status">الراوتر متصل. ${esc(counts)}.</p>${btn('عرض الأجهزة','show-detected-devices','','primary')}</section>`;
  }
  return `<section class="sharepanel"><h4>${title}</h4>
    ${verified ? `<p id="router-verification-success" class="on" role="status">تأكد تسجيل الدخول وقراءة الأجهزة${Number.isInteger(count) && count >= 0 ? ` (${esc(count)})` : ''}.</p>` : ''}
    <form id="router-verify-form" method="post" autocomplete="off">
      <p>أدخل بيانات إدارة <bdi>${esc(target.model)}</bdi> على العنوان <bdi>${esc(target.address)}</bdi> ${canConnect ? 'لربطه وقراءة الأجهزة في فاميلي نيتو.' : 'للتحقق من الدخول وقراءة الأجهزة.'}</p>
      ${canConnect ? '<p>تُحفظ بيانات الربط مشفّرة على كمبيوتر البيت لإعادة الاتصال عند تشغيل البرنامج.</p>' : ''}
      <label>اسم مستخدم الراوتر <input id="router-login-name" dir="ltr" value="admin" required maxlength="64" autocapitalize="none" spellcheck="false"></label>
      <label>كلمة مرور إدارة الراوتر <input id="router-login-password" type="password" dir="ltr" required maxlength="256"></label>
      <button class="primary" type="submit">${canConnect ? 'ربط الراوتر' : verified ? 'إعادة التحقق' : 'تحقق من الدخول'}</button>
    </form></section>`;
}

function routerInspectionView(inspection, tools, canVerify, canConnect) {
  if (!inspection) return '';
  const detection = {
    reported: 'أبلغ الراوتر عن هذا الموديل.',
    manual: 'الموديل من إدخالك ويحتاج تأكيدًا من ملصق الراوتر.',
    conflict: 'الموديل المدخل يختلف عن الموديل الذي أعلنه الراوتر.',
    none: 'تعذر تحديد موديل الراوتر.',
  };
  const guidance = {
    'no-gateway': 'لم يُعثر على بوابة محلية. اتصل بشبكة الراوتر أو أدخل عنوانه يدويًا.',
    'invalid-address': 'استخدم عنوانًا في الشبكة المحلية المتصل بها الكمبيوتر.',
    unreachable: 'تحقق من اتصال الكمبيوتر بشبكة الراوتر ومن عنوان صفحة الإدارة.',
    unidentified: 'لعرض موديل الراوتر، اختر «إدخال يدوي» واكتب الرقم المكتوب على الملصق أو في صفحة إدارته.',
  };
  const address = privateRouterAddress(inspection.address) ? `<p>العنوان المفحوص <bdi>${esc(inspection.address)}</bdi></p>` : '';
  const connection = address ? (inspection.reachable ? 'استجابت صفحة الراوتر. ' : 'تعذر الوصول إلى صفحة الراوتر. ') : '';
  const management = inspection.address
    ? routerExternalLink(inspection.managementUrl, 'فتح صفحة إدارة الراوتر', inspection.address) : '';
  const verification = canVerify || canConnect ? routerVerificationTarget(inspection) : null;
  return `<section class="sharepanel"><h4>آخر نتيجة فحص</h4>${address}
    <p>${connection}${esc(detection[inspection.detection] || detection.none)}</p>
    ${guidance[inspection.reason] ? empty(guidance[inspection.reason]) : ''}
    ${inspection.identity ? routerIdentityView(inspection.identity, verification ? null : tools) : ''}
    ${management ? `<p>${management}</p>` : ''}
    ${verification ? routerVerificationView(verification, canConnect) : ''}</section>`;
}

// بطاقة واحدة واضحة للدخول: تفحص الراوتر تلقائيًا ثم تطلب اسم المستخدم وكلمة المرور مرة واحدة فقط.
// معالج ربط الراوتر من داخل فاميلي نيتو: ١) النوع والعنوان ٢) اسم المستخدم وكلمة السر ٣) اعتماد الربط.
// كلمة السر تبقى في الذاكرة فقط بين الخطوتين ٢ و٣، وتُمسح بعد الربط أو الرجوع أو الفشل.
let routerWizard = { step: 1, model: '', address: '', username: 'admin', password: '', checked: null, detected: '' };
function routerWizardModels(link) {
  return (link.catalog || []).filter((entry) => entry.status === 'connector' && routerLoginModels.has(entry.id))
    .map((entry) => ({ model: routerLoginModels.get(entry.id), name: entry.name, address: entry.defaultAddress || '' }));
}
function routerWizardSteps(current) {
  const names = ['نوع الراوتر والعنوان', 'اسم المستخدم وكلمة السر', 'اعتماد الربط'];
  return `<ol class="rw-steps">${names.map((name, i) => `<li class="${i + 1 < current ? 'done' : i + 1 === current ? 'now' : ''}"><b>${i + 1 < current ? '✓' : i + 1}</b><span>${esc(name)}</span></li>`).join('')}</ol>`;
}
function routerSetupWizard(link) {
  if (!isOwner()) return '';
  if (!link.canInspect || !(link.canConnectRouter || link.canVerifyRouter)) {
    return card('<h3>🔌 ربط الراوتر</h3><p>افتح فاميلي نيتو من كمبيوتر البيت المتصل بالراوتر لربطه.</p>');
  }
  const models = routerWizardModels(link);
  if (link.ready && link.router?.host && routerWizard.step !== 'again') {
    const inventory = state.deviceInventory;
    const count = inventory?.current ? inventory.devices.filter((device) => device.presence === 'connected').length : (state.discovered || []).length;
    return card(`<h3>🔌 ربط الراوتر</h3>${routerWizardSteps(4)}<p class="on" role="status"><b>✓ الراوتر مربوط:</b> <bdi>${esc(models.find((m) => m.model === link.router.model)?.name || link.router.model || link.name || '')}</bdi> على <bdi>${esc(link.router.host)}</bdi> — الأجهزة (${esc(count)}).</p>
      <p>بيانات الدخول محفوظة مشفّرة على هذا الكمبيوتر، ويدخل البرنامج للراوتر تلقائيًا عند كل تشغيل.</p>
      <div class="tools">${btn('عرض الأجهزة', 'show-detected-devices', '', 'primary')}${btn('ربط راوتر آخر', 'rw-restart')}</div>`);
  }
  const step = routerWizard.step === 'again' ? 1 : routerWizard.step;
  const chosen = models.find((m) => m.model === routerWizard.model);
  if (step === 1) {
    if (!routerWizard.address && privateRouterAddress(routerInspection?.address)) routerWizard.address = routerInspection.address;
    if (!routerWizard.model && routerInspection?.reachable && wizardModelFor(routerInspection)) {
      routerWizard.model = wizardModelFor(routerInspection);
      routerWizard.detected = routerDetectionMessage(routerInspection);
    } else if (!routerWizard.detected && routerInspection?.address) {
      routerWizard.detected = routerDetectionMessage(routerInspection);
    }
    if (!routerWizard.other && !routerWizard.model && routerInspection?.reachable) {
      const id = routerInspection.identity?.id;
      routerWizard.other = id && id !== 'unknown' ? routerInspection.identity.name : routerInspection.brand?.name || '';
    }
    const list = `<option value="">— اختر نوع الراوتر —</option>${models.map((m) => option(m.model, m.name, routerWizard.model)).join('')}`;
    return card(`<h3>🔌 ربط الراوتر</h3>${routerWizardSteps(1)}
      ${routerWizard.detected ? `<p class="${routerWizard.detected.startsWith('✓') ? 'on' : 'warn'}" role="status">${esc(routerWizard.detected)}</p>` : ''}
      ${routerWizard.error ? `<p class="warn" role="alert"><b>تعذّر المتابعة:</b> ${esc(routerWizard.error)}</p>` : ''}
      <form id="router-wizard-1" autocomplete="off">
      <label>نوع الراوتر (الموديل المكتوب على الملصق) <select id="rw-model">${list}</select></label>
      <label>اسم الراوتر (يُكتب تلقائيًا عند التعرّف، أو اكتبه من الملصق إذا لم يكن في القائمة) <input id="rw-other" maxlength="80" placeholder="مثال: ZTE MF289F أو TP-Link Archer C6" value="${esc(routerWizard.other || '')}"></label>
      <label>عنوان الراوتر (IP) <input id="rw-address" dir="ltr" maxlength="15" placeholder="${esc(chosen?.address || '192.168.1.1')}" value="${esc(routerWizard.address)}"></label>
      <div class="tools"><button type="submit" class="primary">التالي ←</button>${btn('🔍 تعرّف تلقائيًا على الراوتر', 'rw-detect')}${btn('ℹ️ بيانات الموديل', 'rw-info')}${routerInspection?.reachable && !wizardModelFor(routerInspection) && (routerInspection.brand || (routerInspection.identity?.id && routerInspection.identity.id !== 'unknown')) ? btn('🛡️ الفلترة لأي راوتر', 'dns-guide-open') : ''}</div></form>
      <small>العنوان مكتوب غالبًا على ملصق الراوتر بجانب Web Address أو IP.</small>${routerModelInfo()}`);
  }
  if (step === 'unsupported') {
    const typed = routerWizard.typed || {};
    const brand = typed.brand || routerInspection?.brand;
    if (typed.notRouter) {
      return card(`<h3>🔌 ربط الراوتر</h3>${routerWizardSteps(1)}
        <p class="warn" role="status"><b>الجهاز: <bdi>${esc(typed.name || '')}</bdi></b><br>${esc(typed.notRouter.message)}</p>
        <div class="tools">${btn('🔍 تعرّف تلقائيًا على الراوتر', 'rw-detect', '', 'primary')}${btn('→ رجوع', 'rw-back')}</div>`);
    }
    return card(`<h3>🔌 ربط الراوتر</h3>${routerWizardSteps(1)}
      <p class="warn" role="status"><b>راوترك: <bdi>${esc(typed.name || '')}</bdi>${brand ? ` — الشركة: ${esc(brand.name)}` : ''}</b><br>هذا الراوتر لا يوجد له موصّل تحكم في البرنامج حاليًا.</p>
      <p>تقدر تستخدمه الآن مع <b>الفلترة لأي راوتر</b>، وهي تحجب المواقع والتطبيقات لكل أجهزة البيت بدون موصّل. وتقدر ترسل طلب دعم لهذا الراوتر ليُضاف في تحديث قادم.</p>
      <div class="tools">${btn('🛡️ الفلترة لأي راوتر', 'dns-guide-open', '', 'primary')}${btn('نسخ طلب دعم هذا الراوتر', 'rw-copy-request')}${btn('→ رجوع', 'rw-back')}</div>`);
  }
  if (step === 2) {
    return card(`<h3>🔌 ربط الراوتر</h3>${routerWizardSteps(2)}
      <p>الراوتر: <bdi>${esc(chosen?.name || routerWizard.model)}</bdi> على <bdi>${esc(routerWizard.address)}</bdi></p>
      ${routerWizard.error ? `<p class="warn" role="alert"><b>لم ينجح الدخول:</b> ${esc(routerWizard.error)}</p>` : ''}
      <form id="router-wizard-2" autocomplete="off">
      <label>اسم المستخدم <input id="rw-user" dir="ltr" required maxlength="64" autocapitalize="none" spellcheck="false" value="${esc(routerWizard.username || 'admin')}"></label>
      <label>كلمة السر (كلمة مرور صفحة إدارة الراوتر) <input id="rw-pass" type="password" dir="ltr" required maxlength="256" autocomplete="off"></label>
      <div class="tools"><button type="submit" class="primary">التالي ←</button>${btn('→ رجوع', 'rw-back')}</div></form>`);
  }
  const checked = routerWizard.checked;
  return card(`<h3>🔌 ربط الراوتر</h3>${routerWizardSteps(3)}
    <ul class="capabilities"><li><span>الراوتر</span><small><bdi>${esc(chosen?.name || routerWizard.model)}</bdi></small></li>
    <li><span>العنوان</span><small><bdi>${esc(routerWizard.address)}</bdi></small></li>
    <li><span>اسم المستخدم</span><small><bdi>${esc(routerWizard.username)}</bdi></small></li>
    <li><span>فحص الدخول</span><small>${checked ? `✓ نجح — قرأ البرنامج ${esc(checked.deviceCount ?? 0)} جهاز` : 'يُفحص عند الاعتماد'}</small></li></ul>
    <p>عند الاعتماد يحفظ البرنامج بيانات الدخول مشفّرة ويبدأ قراءة الأجهزة والتحكم بها.</p>
    <div class="tools">${btn('✓ اعتماد الربط', 'rw-connect', '', 'primary')}${btn('→ رجوع', 'rw-back')}</div>`);
}

// عائلة AX3 تُربط بموصّل WS7100 V2 نفسه، مع تنبيه للتأكد من الملصق.
function wizardModelFor(inspection) {
  const id = inspection?.identity?.id;
  if (routerLoginModels.has(id)) return routerLoginModels.get(id);
  if (id === 'huawei-ax3-family') return 'WS7100 V2';
  // راوتر هواوي لم يعلن موديله: نجرّب موصّل عائلة LTE، والبرنامج يتأكد من الموديل عند الدخول.
  if ((!id || id === 'unknown') && inspection?.brand?.id === 'huawei' && inspection?.reachable) return 'HUAWEI-LTE';
  return '';
}

function routerDetectionMessage(inspection) {
  if (!inspection?.address) return '';
  const where = inspection.address;
  if (!inspection.reachable) return `وجد البرنامج عنوان الراوتر ${where} لكنه لا يرد. تأكد من تشغيله ومن اتصال الكمبيوتر به.`;
  const id = inspection.identity?.id;
  if (routerLoginModels.has(id)) return `✓ وجد البرنامج الراوتر: ${inspection.identity.name} على ${where}. اضغط «التالي».`;
  if (id === 'huawei-ax3-family') return `✓ وجد البرنامج راوتر من عائلة Huawei WiFi AX3 على ${where}. تأكد من الموديل على الملصق ثم اضغط «التالي».`;
  if ((!id || id === 'unknown') && inspection.brand?.id === 'huawei') return `✓ وجد البرنامج راوتر هواوي على ${where} ولم يعلن موديله. سيُجرَّب موصّل عائلة هواوي LTE/5G؛ اضغط «التالي» وأدخل كلمة مرور صفحة الراوتر.`;
  const brand = inspection.brand;
  const known = id && id !== 'unknown' ? inspection.identity?.name : '';
  if (known) return `وجد البرنامج الراوتر: ${known} على ${where}. لا يوجد موصّل تحكم لهذا الموديل بعد؛ يمكنك استخدام فلترة DNS من الكمبيوتر.`;
  if (brand?.support === 'connector') return `وجد البرنامج راوتر ${brand.name} على ${where} لكنه لم يتعرّف على الموديل. اختر الموديل من القائمة.`;
  if (brand) return `وجد البرنامج راوتر ${brand.name} على ${where}. لا يوجد موصّل تحكم لهذا النوع بعد؛ يمكنك استخدام فلترة DNS من الكمبيوتر.`;
  return `وجد البرنامج راوترًا على ${where} لكنه لم يتعرّف على نوعه. اختر النوع من القائمة.`;
}

function wizardFail(message) {
  routerWizard.error = message;
  setTimeout(() => { setNotice(message); render(); });
}

function routerWizardTyped(address, other) {
  routerWizard = { ...routerWizard, model: '', address, other, detected: '', typed: null, error: '' };
  return perform('network.inspect', { address, model: '', hint: other }, (result) => {
    routerInspection = result.inspection;
    const inspection = result.inspection || {};
    const typed = inspection.typed || { name: other };
    // إذا كان الاسم هو ما تعرّف عليه البرنامج بنفسه، نعتمد هوية الراوتر المكتشفة.
    if ((!typed.identity || typed.identity.id === 'unknown') && inspection.identity?.id && inspection.identity.id !== 'unknown') typed.identity = inspection.identity;
    if (!typed.brand && inspection.brand) typed.brand = inspection.brand;
    routerWizard.typed = typed;
    if (typed.notRouter) { routerWizard.step = 'unsupported'; return; }
    if (!inspection.reachable) return wizardFail('لم يرد الراوتر على هذا العنوان. تأكد أن الكمبيوتر متصل بشبكة الراوتر ومن العنوان.');
    const model = wizardModelFor({ identity: typed.identity }) || wizardModelFor(inspection)
      || ((typed.brand?.id === 'huawei' || /huawei|هواوي/i.test(other)) && inspection.reachable ? 'HUAWEI-LTE' : '');
    if (model) {
      routerWizard.model = model;
      routerWizard.step = 2;
      return setTimeout(() => setNotice(`تعرّف البرنامج على راوترك: ${wizardModelName(model)}.`));
    }
    routerWizard.step = 'unsupported';
  }).then(() => { if (routerWizard.step === 1 && !routerWizard.error && notice && /تعذر|لم |غير/.test(notice)) { routerWizard.error = notice; render(); } });
}
function wizardModelName(model) {
  return routerWizardModels(state.network || {}).find((m) => m.model === model)?.name || model;
}

// «بيانات الموديل»: بطاقة تجمع ما في الدليل عن الموديل وما تعرّف عليه البرنامج من الراوتر نفسه.
function routerModelInfo() {
  const info = routerWizard.info;
  if (!info) return '';
  const identity = info.identity || {};
  const brand = info.brand;
  const support = { connector: 'موصّل تحكم متوفر (قطع وإرجاع من البرنامج)', vendorPage: 'الإدارة من صفحة الراوتر، ولا موصّل بعد', unknown: 'لا موصّل تحكم بعد؛ تعمل معه «الفلترة لأي راوتر»' };
  const rows = [
    ['الاسم', identity.name && identity.id !== 'unknown' ? identity.name : info.name || '—'],
    ['الشركة', identity.manufacturer || brand?.name || info.vendor || '—'],
    ['الموديل', identity.model && identity.id !== 'unknown' ? identity.model : '—'],
    ['الدعم في البرنامج', support[identity.status] || support.unknown],
    ['العنوان الافتراضي', identity.defaultAddress || brand?.addresses?.[0] || '—'],
    ...(brand?.families ? [['العائلة', brand.families]] : []),
    ...(brand?.dnsPath ? [['مكان إعداد DNS في صفحته', brand.dnsPath]] : []),
    ...(info.address ? [['ما وجده البرنامج', `راوتر على ${info.address}${info.vendor ? ` — الشركة حسب MAC: ${info.vendor}` : ''}${info.reachable === false ? ' (لا يرد الآن)' : ''}`]] : []),
  ];
  const steps = (identity.steps || []).slice(0, 5).map((step) => `<li>${esc(step)}</li>`).join('');
  return `<div class="model-info"><h4>ℹ️ بيانات الموديل</h4>
    <ul class="capabilities">${rows.map(([label, value]) => `<li><span>${esc(label)}</span><small><bdi>${esc(value)}</bdi></small></li>`).join('')}</ul>
    ${identity.details ? `<p>${esc(identity.details)}</p>` : ''}
    ${steps ? `<ol class="model-steps">${steps}</ol>` : ''}
    ${identity.sourceUrl ? `<a class="button" href="${esc(identity.sourceUrl)}" target="_blank" rel="noopener noreferrer">صفحة الدعم الرسمية</a>` : ''}
    ${btn('إخفاء', 'rw-info-hide')}</div>`;
}

function routerWizardInfo() {
  const other = (value('rw-other') || '').trim().slice(0, 80);
  const model = value('rw-model');
  const address = value('rw-address').trim();
  const name = other || routerWizardModels(state.network || {}).find((m) => m.model === model)?.name || '';
  if (!name) return setNotice('اختر نوع الراوتر أو اكتب اسمه أولًا.');
  routerWizard = { ...routerWizard, other, model, address };
  return perform('network.inspect', { address: privateRouterAddress(address) ? address : '', model: '', hint: name }, (result) => {
    const inspection = result.inspection || {};
    const typed = inspection.typed || {};
    const known = typed.identity && typed.identity.id !== 'unknown' ? typed.identity : inspection.identity;
    routerWizard.info = { name, identity: known, brand: typed.brand || inspection.brand, vendor: inspection.vendor,
      address: inspection.address, reachable: inspection.reachable };
    routerWizard.other = other;
    routerWizard.model = model;
  });
}

function routerWizardNext1() {
  const model = value('rw-model');
  const address = value('rw-address').trim();
  const other = (value('rw-other') || '').trim().slice(0, 80);
  routerWizard.error = '';
  if (!model && !other) return wizardFail('اختر نوع الراوتر من القائمة، أو اكتب اسمه إذا لم تجده.');
  if (!privateRouterAddress(address)) return wizardFail('اكتب عنوان الراوتر مثل 192.168.3.1.');
  if (!model) return routerWizardTyped(address, other);
  // موديل مكتوب بالضبط (مثل B315s-936) له موصّله الخاص: يُفضَّل على اختيار «العائلة».
  const typedExact = other ? [...routerLoginModels.values()].find((m) => m !== 'HUAWEI-LTE' && other.toLowerCase().includes(m.toLowerCase())) : '';
  const chosenModel = model === 'HUAWEI-LTE' && typedExact ? typedExact : model;
  routerWizard = { ...routerWizard, model: chosenModel, address, other, detected: '' };
  routerInput.method = 'manual';
  routerInput.address = address;
  routerInput.model = chosenModel;
  return perform('network.inspect', { address, model: chosenModel }, (result) => {
    routerInspection = result.inspection;
    const inspection = result.inspection || {};
    if (!inspection.reachable) return wizardFail('لم يرد الراوتر على هذا العنوان. تأكد أن الكمبيوتر متصل بشبكة الراوتر ومن العنوان.');
    if (inspection.detection === 'conflict') {
      return wizardFail(`الراوتر على هذا العنوان يعرّف نفسه كـ ${inspection.identity?.model || 'موديل آخر'}. اختر النوع الصحيح.`);
    }
    routerWizard.step = 2;
  }).then(() => { if (routerWizard.step === 1 && !routerWizard.error && notice && /تعذر|لم |غير/.test(notice)) { routerWizard.error = notice; render(); } });
}

function routerWizardDetect() {
  routerInput.method = 'auto';
  autoRouterAttempted = true;
  return perform('network.inspect', { address: '', model: '' }, (result) => {
    routerInspection = result.inspection;
    const inspection = result.inspection || {};
    if (privateRouterAddress(inspection.address)) routerWizard.address = inspection.address;
    routerWizard.detected = routerDetectionMessage(inspection);
    const model = wizardModelFor(inspection);
    if (model && inspection.reachable) routerWizard.model = model;
    // راوتر معروف بالاسم لكن بلا موصّل: يُكتب اسمه تلقائيًا في خانة الاسم ليكمل المالك بالضغط على «التالي».
    const knownName = !model && inspection.reachable && inspection.identity?.id && inspection.identity.id !== 'unknown' ? inspection.identity.name
      : !model && inspection.reachable && inspection.brand ? inspection.brand.name : '';
    routerWizard.other = knownName || '';
    if (!inspection.address) setTimeout(() => setNotice('لم يُعثر على الراوتر تلقائيًا. اكتب النوع والعنوان بنفسك.'));
  });
}

function routerWizardNext2() {
  const username = value('rw-user').trim();
  const input = $('rw-pass');
  const password = input?.value ?? '';
  if (input) input.value = '';
  if (!username || username.length > 64 || !password || password.length > 256) return setNotice('اكتب اسم المستخدم وكلمة السر.');
  routerWizard = { ...routerWizard, username, password, checked: null };
  const target = { address: routerWizard.address, model: routerWizard.model };
  if (!state.network?.canVerifyRouter) { routerWizard.step = 3; return render(); }
  routerWizard.error = '';
  return perform('network.verifyRouter', { ...target, username, password }, (result) => {
    routerWizard.checked = result.verification;
    routerWizard.step = 3;
  }).then(() => {
    if (routerWizard.step !== 3) {
      routerWizard.password = '';
      // سبب الفشل يظهر داخل البطاقة نفسها حتى لا يضيع في أعلى الصفحة.
      routerWizard.error = notice || 'لم يقبل الراوتر الدخول. تحقق من كلمة المرور.';
      render();
    }
  });
}

function routerWizardConnect() {
  const { address, model, username, password } = routerWizard;
  if (!password) { routerWizard.step = 2; return render(); }
  routerWizard.password = '';
  return perform('network.connectRouter', { address, model, username, password }, (result) => {
    routerVerification = result.verification;
    routerWizard = { step: 1, model, address, username, password: '', checked: null, detected: '' };
  }).then(() => { if (!state.network?.ready) { routerWizard.step = 2; render(); } });
}

// «فحص وإصلاح الربط»: نتيجة كل خطوة مع نصيحة وزر إصلاح آمن.
let routerDiagnosis = null;
function diagnosisCard() {
  if (!isOwner() || !state.network?.canInspect) return '';
  const start = btn(routerDiagnosis ? '🩺 إعادة الفحص' : '🩺 فحص وإصلاح الربط', 'router-diagnose', '', routerDiagnosis ? '' : 'primary');
  if (!routerDiagnosis) {
    return card(`<h3>🩺 فحص وإصلاح الربط</h3><p>إذا واجهت مشكلة في ربط الراوتر أو انقطع الاتصال، اضغط الزر ليفحص البرنامج كل خطوة ويخبرك بالحل.</p>${start}${knowledgeLine()}`);
  }
  const marks = { ok: '✓', fail: '✗', warn: '!', skip: '—' };
  const fixLabels = { 'rw-open': 'فتح معالج الربط', 'network-refresh': 'إعادة الاتصال الآن', 'dns-guide-open': 'فتح دليل الفلترة لأي راوتر' };
  const rows = routerDiagnosis.checks.map((item) => `<li class="diag-${esc(item.state)}"><b>${marks[item.state] || '—'}</b><div><span>${esc(item.label)}</span>
    ${item.detail ? `<small>${esc(item.detail)}</small>` : ''}
    ${item.fix && item.state !== 'ok' ? `<p class="diag-fix">الحل: ${esc(item.fix)}</p>${item.action && fixLabels[item.action] ? btn(fixLabels[item.action], item.action) : ''}` : ''}</div></li>`).join('');
  return card(`<h3>🩺 فحص وإصلاح الربط</h3><p class="${routerDiagnosis.ok ? 'on' : 'warn'}" role="status"><b>${esc(routerDiagnosis.summary)}</b></p>
    <ol class="diag-list">${rows}</ol>
    <div class="tools">${start}${btn('نسخ التقرير', 'router-diagnose-copy')}</div>
    <small>التقرير لا يحتوي أي كلمة مرور، ويمكنك إرساله لمن يساعدك.</small>${knowledgeLine()}`);
}

function knowledgeLine() {
  const info = state.network?.knowledge;
  if (!info) return '';
  const date = info.updatedAt ? new Date(info.updatedAt).toLocaleDateString('ar-SA-u-ca-gregory') : '';
  const text = info.version ? `قاعدة معرفة الراوترات: الإصدار ${info.version}${date ? ` بتاريخ ${date}` : ''} — ${info.builtIn + info.extraBrands} شركة.`
    : `قاعدة معرفة الراوترات: المدمجة (${info.builtIn} شركة)، وتتحدث تلقائيًا كل أسبوع.`;
  return `<p class="knowledge-line"><small>${esc(text)}</small> ${info.available ? btn('تحديث الآن', 'knowledge-update') : ''}</p>${info.error ? `<p class="warn"><small>${esc(info.error)}</small></p>` : ''}`;
}

function runRouterDiagnosis() {
  return perform('network.diagnose', {}, (result) => {
    routerDiagnosis = result.diagnosis;
    setTimeout(() => setNotice(result.diagnosis?.summary || 'انتهى الفحص.'));
  });
}

// المساعد الذكي 🆘: سؤال بكلام المالك + تقرير فحص بلا كلمات مرور + صورة اختيارية، والجواب بإجراءات آمنة يضغطها بنفسه.
let assistantState = { busy: false, answer: null, actions: [], question: '', error: '' };
function assistantCard() {
  const info = state.network?.assistant;
  if (!isOwner() || !info) return card('<p>المساعد متاح لمالك البرنامج.</p>');
  if (!info.configured) {
    return card('<h3>🆘 المساعد الذكي</h3><p class="warn">المساعد الذكي غير مفعّل في هذه النسخة بعد. استخدم «🩺 فحص وإصلاح الربط» في صفحة الراوتر.</p>');
  }
  const readiness = info.ready === true ? '<p class="on">● المساعد جاهز على الخادم.</p>'
    : info.ready === false ? `<p class="warn">● المساعد غير مفعّل على الخادم بعد (لم يُضَف مفتاح Anthropic). ${btn('إعادة الفحص', 'assistant-check')}</p>`
    : `<p><small>● جاهزية الخادم غير معروفة بعد${info.probeError ? ` — ${esc(info.probeError)}` : ''}. ${btn('فحص الآن', 'assistant-check')}</small></p>`;
  const answer = assistantState.answer ? `<div class="assistant-answer" role="status"><h4>جواب المساعد</h4>
      ${assistantState.answer.split(/\n+/).map((line) => `<p>${esc(line)}</p>`).join('')}
      ${assistantState.actions.length ? `<p><b>خطوات يقترحها المساعد — لا يُنفَّذ شيء إلا إذا ضغطت:</b></p><div class="tools">${assistantState.actions
        .map((item) => item.id === 'health-open' ? btn(item.label, 'status-open', 'sec-health') : btn(item.label, item.id)).join('')}</div>` : ''}
      <small>المساعد ذكاء اصطناعي وقد يخطئ. تأكد قبل أي تغيير مهم.</small></div>` : '';
  return card(`<h3>🆘 المساعد الذكي</h3>${readiness}
    <p>اكتب مشكلتك بكلامك، وأرفق صورة للشاشة إن أردت. يقرأ المساعد تقرير الفحص ويجيبك بخطوات.</p>
    <form id="assistant-form" autocomplete="off">
      <label>ما المشكلة؟ <textarea id="assistant-question" maxlength="1000" rows="3" required placeholder="مثال: الراوتر مكتوب غير متصل من أمس">${esc(assistantState.question)}</textarea></label>
      <label class="check"><input type="checkbox" id="assistant-report" checked> أرفق تقرير الفحص (لا يحتوي أي كلمة مرور)</label>
      <label>صورة للشاشة (اختياري) <input type="file" id="assistant-image" accept="image/png,image/jpeg,image/webp"></label>
      <div class="tools"><button type="submit" class="primary" ${assistantState.busy ? 'disabled' : ''}>${assistantState.busy ? 'جارٍ سؤال المساعد…' : 'إرسال للمساعد'}</button></div>
    </form>
    <small>يُرسل سؤالك والتقرير والصورة إلى خادم المساعد عبر الإنترنت للحصول على الجواب فقط.</small>
    ${answer}`);
}

function readImageFile(file) {
  if (!file) return Promise.resolve(null);
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 1_500_000) {
    return Promise.reject(new Error('الصورة يجب أن تكون PNG أو JPEG أو WEBP وأصغر من 1.5 ميجابايت.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ type: file.type, data: String(reader.result).split(',')[1] || '' });
    reader.onerror = () => reject(new Error('تعذرت قراءة الصورة.'));
    reader.readAsDataURL(file);
  });
}

async function askAssistant() {
  if (assistantState.busy) return;
  const question = (value('assistant-question') || '').trim();
  if (question.length < 3) return setNotice('اكتب مشكلتك في جملة واحدة على الأقل.');
  const withReport = Boolean($('assistant-report')?.checked);
  const file = $('assistant-image')?.files?.[0];
  assistantState = { ...assistantState, busy: true, question, error: '' };
  render();
  try {
    const image = await readImageFile(file);
    let report = '';
    if (withReport) {
      if (state.network?.canInspect) {
        const result = await api('/api/action', { action: 'network.diagnose' }).catch(() => null);
        if (result?.diagnosis) routerDiagnosis = result.diagnosis;
      }
      report = [routerDiagnosis?.report || '', `حالة الراوتر: ${state.network?.status || ''}`,
        `فلترة DNS: ${state.network?.windowsFilter?.status || 'غير متاحة'}`].filter(Boolean).join('\n');
    }
    const result = await api('/api/assistant', { question, report, image, page: statusPanel || `tab-${tab}` });
    if (!result) return;
    const data = result.data || {};
    assistantState = { busy: false, question, answer: data.answer || '', actions: data.actions || [], error: '' };
  } catch (error) {
    assistantState = { ...assistantState, busy: false };
    setNotice(error.message || 'تعذر سؤال المساعد.');
  }
  render();
}

function routerLoginCard(link) {
  if (!isOwner() || !link.canInspect) return '';
  const canLogin = link.canConnectRouter || link.canVerifyRouter;
  const target = canLogin ? routerVerificationTarget(routerInspection) : null;
  if (target) return card(`<h3>🔑 دخول الراوتر</h3>${routerVerificationView(target, link.canConnectRouter)}`);
  if (link.ready && link.router?.host) {
    const inventory = state.deviceInventory;
    const counts = inventory?.current ? `متصلة الآن (${inventory.devices.filter((device) => device.presence === 'connected').length})`
      : inventory ? 'حالة الأجهزة قيد التحقق' : `الأجهزة المكتشفة (${(state.discovered || []).length})`;
    return card(`<h3>🔑 دخول الراوتر</h3><p class="on" role="status">تم الدخول تلقائيًا إلى <bdi>${esc(link.router.model || link.name || 'الراوتر')}</bdi> على <bdi>${esc(link.router.host)}</bdi>. ${esc(counts)}.</p>
      <p>بيانات الدخول محفوظة مشفّرة على هذا الكمبيوتر، ويعيد البرنامج الدخول وحده عند كل تشغيل.</p>${btn('عرض الأجهزة', 'show-detected-devices', '', 'primary')}`);
  }
  const searching = busy && !routerInspection;
  const unsupported = routerInspection?.identity && routerInspection.identity.status !== 'connector';
  const message = searching ? 'جارٍ البحث عن الراوتر…'
    : !routerInspection ? 'اضغط الزر ليبحث البرنامج عن الراوتر ويعرض لك خانة الأدمن وكلمة السر.'
      : unsupported ? 'هذا الموديل لا يدعم الدخول من البرنامج بعد. استخدم صفحة الراوتر أو دليل الموديلات بالأسفل.'
        : 'لم يتعرّف البرنامج على موديل مدعوم. تأكد أن الكمبيوتر متصل بشبكة الراوتر ثم أعد المحاولة، أو استخدم «إدخال يدوي» بالأسفل.';
  return card(`<h3>🔑 دخول الراوتر</h3><p>${esc(message)}</p>${btn(routerInspection ? 'إعادة البحث عن الراوتر' : 'دخول الراوتر', 'router-login-start', '', 'primary')}`);
}

function routerDetectionView(link) {
  if (!isOwner()) return '';
  const manual = routerInput.method === 'manual';
  const form = link.canInspect ? `<form id="router-inspect-form">
    <label>طريقة الفحص <select id="router-inspect-method">${option('auto', 'تلقائي', routerInput.method)}${option('manual', 'إدخال يدوي', routerInput.method)}</select></label>
    ${manual ? `<label>عنوان الراوتر المحلي <input id="router-inspect-address" dir="ltr" required maxlength="15" placeholder="192.168.3.1" value="${esc(routerInput.address)}"></label>
      <label>الموديل المكتوب على الراوتر (اختياري) <input id="router-inspect-model" dir="ltr" maxlength="80" value="${esc(routerInput.model)}"></label>`
    : '<p>يفحص FamilyNito عنوان البوابة المستخدمة على هذا الكمبيوتر.</p>'}
    <button type="submit" class="primary">فحص الراوتر</button></form>`
    : '<p>افتح FamilyNito من كمبيوتر البيت المتصل بالراوتر لإجراء الفحص.</p>';
  const guide = Array.isArray(link.catalog) && link.catalog.length
    ? `<details><summary>دليل الموديلات</summary><div class="grid">${link.catalog.map((identity) => routerIdentityView(identity, link.tools)).join('')}</div></details>` : '';
  return card(`<h3>التعرّف على الراوتر</h3>${form}${link.canInspect ? routerInspectionView(routerInspection, link.tools, false, false) : ''}${guide}`);
}

// الحل البديل لأي راوتر بدون موصّل: أربع خطوات لتوجيه DNS كل أجهزة البيت إلى محرك الفلترة في الكمبيوتر.
const dnsGuideKey = 'familynito-dns-guide';
let dnsGuideDone = (() => { try { return JSON.parse(globalThis.localStorage?.getItem(dnsGuideKey) || '{}') || {}; } catch { return {}; } })();
function saveDnsGuide() { try { globalThis.localStorage?.setItem(dnsGuideKey, JSON.stringify(dnsGuideDone)); } catch {} }
function anyRouterDnsGuide(filter) {
  if (!isOwner() || !filter || filter.status === 'unavailable') return '';
  const brand = routerInspection?.brand;
  const routerAddress = privateRouterAddress(routerInspection?.address) ? routerInspection.address : '';
  const pc = filter.address || '';
  const ready = filter.status === 'ready';
  const coverage = filter.coverage || { using: 0, total: 0 };
  const done = { engine: ready, reserve: Boolean(dnsGuideDone.reserve), router: Boolean(dnsGuideDone.router), verify: ready && coverage.using > 0 };
  const mark = (ok) => `<b class="${ok ? 'gs-ok' : ''}">${ok ? '✓' : '•'}</b>`;
  const start = filter.canStart && !ready ? btn(filter.enabled ? 'تشغيل محرك الفلترة' : 'تفعيل الفلترة', 'hotspot-filter-toggle', 'on', 'primary') : '';
  const open = routerAddress ? `<a class="button" href="http://${esc(routerAddress)}/" target="_blank" rel="noopener noreferrer">فتح صفحة الراوتر</a>` : '';
  const path = brand?.dnsPath || 'ابحث في الإعدادات عن «LAN» أو «DHCP» أو «الشبكة المحلية»، وفيها خانة «DNS».';
  return card(`<h3 id="dns-any-router">🛡️ الفلترة لأي راوتر (بدون موصّل)</h3>
    <p>إذا كان راوترك ما له موصّل في البرنامج${brand ? `، مثل راوترك ${esc(brand.name)}،` : ''} تقدر تطبّق الفلترة على كل أجهزة البيت بأربع خطوات تسويها مرة وحدة.</p>
    <ol class="guide-steps">
      <li>${mark(done.engine)}<div><strong>شغّل محرك الفلترة في هذا الكمبيوتر</strong>
        <p class="${ready ? 'on' : 'warn'}">${ready ? `يعمل ✓ — عنوان الكمبيوتر <bdi>${esc(pc)}</bdi>` : 'متوقف'}</p>${start}</div></li>
      <li>${mark(done.reserve)}<div><strong>ثبّت عنوان الكمبيوتر في الراوتر</strong>
        <p>في صفحة الراوتر ابحث عن «حجز عنوان» أو «Address Reservation» أو «Static DHCP»، واحجز العنوان <bdi>${esc(pc || '—')}</bdi> لهذا الكمبيوتر حتى لا يتغيّر.</p>
        ${btn(done.reserve ? 'تراجع' : 'تم ✓', 'dns-guide-step', 'reserve')}</div></li>
      <li>${mark(done.router)}<div><strong>غيّر DNS في إعدادات الراوتر</strong>
        <p>المكان: ${esc(path)}</p>
        <ul class="capabilities"><li><span>DNS الأساسي</span><small><bdi>${esc(pc || 'عنوان الكمبيوتر')}</bdi></small></li>
        <li><span>DNS الثانوي</span><small><bdi>${esc(pc || 'عنوان الكمبيوتر')}</bdi> (الأقوى)</small></li></ul>
        <p class="m-hint">تنبيه: بهذا الإعداد يحتاج الإنترنت أن يبقى الكمبيوتر شغالًا. إذا تبي الإنترنت يشتغل حتى لو انطفأ الكمبيوتر، ضع الثانوي = عنوان الراوتر${routerAddress ? ` (<bdi>${esc(routerAddress)}</bdi>)` : ''}، لكن الفلترة تصير أقل صرامة.</p>
        <div class="tools">${open}${btn(done.router ? 'تراجع' : 'تم ✓', 'dns-guide-step', 'router')}</div></div></li>
      <li>${mark(done.verify)}<div><strong>أعد توصيل الأجهزة وتحقّق</strong>
        <p>أطفئ الواي فاي في الجوالات وشغّله، أو أعد تشغيل الراوتر، ثم اضغط «تحقّق».</p>
        <p class="${done.verify ? 'on' : 'warn'}" role="status">${!ready ? 'شغّل المحرك أولًا.' : coverage.total
          ? `${esc(coverage.using)} من ${esc(coverage.total)} جهاز يمر على الفلترة الآن${coverage.using ? ' ✓' : ''}` : 'لم تظهر أجهزة البيت بعد.'}</p>
        ${btn('تحقّق', 'hotspot-filter-refresh', '', done.router ? 'primary' : '')}</div></li>
    </ol>
    <small>للتراجع: أرجع DNS في الراوتر إلى «تلقائي» قبل إيقاف محرك الفلترة.</small>`);
}

function hotspotFilterView(filter) {
  if (!isOwner() || !filter) return '';
  const status = { off: 'الفلترة متوقفة', ready: 'خادم DNS جاهز', waiting: 'بانتظار جاهزية اتصال الكمبيوتر بالشبكة',
    pending: 'جارٍ تجهيز خادم DNS', unavailable: 'محرك الفلترة غير متاح', error: 'تعذر تشغيل محرك الفلترة' };
  const clients = filter.devices || [];
  const rules = filter.rules || [];
  const unconfigured = clients.filter((client) => !rules.some((rule) => rule.mac === client.mac));
  const start = filter.canStart && filter.status !== 'ready'
    ? btn(filter.enabled ? 'تشغيل محرك الفلترة' : 'تفعيل الفلترة', 'hotspot-filter-toggle', 'on', 'primary') : '';
  const stop = filter.enabled && filter.canConfigure ? btn('إيقاف الفلترة', 'hotspot-filter-toggle', 'off') : '';
  const add = filter.canConfigure && !hotspotRuleDraft && unconfigured.length ? btn('إضافة حجب لجهاز', 'hotspot-rule-edit', '', 'primary') : '';
  const auto = filter.autoRules || [];
  const relayNote = filter.relay?.recent ? `<p class="warn">⚠ الراوتر يرسل طلبات DNS باسمه هو (${filter.relay.count} طلبًا) بدل أن تأتي من الأجهزة مباشرة، فلا يستطيع البرنامج معرفة أي جهاز سأل ولا تطبيق قواعد كل جهاز. الحل: في صفحة الراوتر ← إعدادات DHCP ← اجعل «DNS» يُعطى للأجهزة مباشرة (عنوان الكمبيوتر) وأوقف «DNS Relay/Proxy» إن وُجد، أو اضبط DNS يدويًا في واي فاي الجوال على ${esc(filter.address || 'عنوان الكمبيوتر')}.</p>` : '';
  const autoNote = auto.length ? `<p class="on">قواعد «حجب التطبيقات والمواقع» تصل تلقائيًا إلى ${auto.length === 1 ? 'جهاز واحد' : `${auto.length} أجهزة`}: ${auto.map((r) => `<bdi>${esc(r.name || r.mac)}</bdi>${r.applied ? ' ✓' : ' (لم يمر بالفلترة بعد)'}`).join('، ')}</p>` : '';
  const rows = rules.map((rule) => {
    const client = clients.find((item) => item.mac === rule.mac);
    const applied = filter.status === 'ready' && client && rule.applied === true;
    const application = applied ? 'قاعدة الحجب جاهزة لطلبات DNS من هذا الجهاز' : !client ? 'الجهاز غير ظاهر في الشبكة حاليًا'
      : filter.status === 'ready' ? 'بانتظار تأكيد تطبيق القاعدة' : 'القاعدة محفوظة';
    const categories = (rule.services || []).map((service) => hotspotServices.get(service)).filter(Boolean).join('، ');
    const domains = (rule.domains || []).map((domain) => `<bdi>${esc(domain)}</bdi>`).join('، ');
    const actions = filter.canConfigure && !hotspotRuleDraft ? `<div class="tools">${btn('تعديل الحجب', 'hotspot-rule-edit', rule.mac)}${btn('إزالة الحجب', 'hotspot-rule-remove', rule.mac)}</div>` : '';
    return `<div class="device"><strong>${esc(client?.name || rule.mac)}</strong><small dir="ltr">${esc(rule.mac)}</small>
      <p class="${applied ? 'on' : 'warn'}">${application}</p>
      <p>${[categories, domains].filter(Boolean).join('، ')}</p>${actions}</div>`;
  }).join('');
  const setup = filter.address
    ? `<p>في إعدادات واي فاي الجهاز المراد فلترته، اختر DNS يدوي وأدخل <bdi><strong>${esc(filter.address)}</strong></bdi> خادمًا لـ DNS. استخدم هذا العنوان وحده حتى تمر طلبات الجهاز بالفلترة.</p>`
    : '<p>يظهر عنوان DNS هنا عندما يتصل الكمبيوتر بشبكة البيت.</p>';
  const takeover = state.network?.dnsTakeover;
  const whole = takeover ? (() => {
    const on = Boolean(takeover.applied);
    const text = on ? `مفعّل: كل جهاز يتصل بالواي فاي يمر على الفلترة تلقائيًا (عنوان الكمبيوتر <bdi>${esc(takeover.applied)}</bdi>).`
      : takeover.wanted ? 'مطلوب، وينتظر أن تكون الفلترة «نشطة» ليعاد التحويل تلقائيًا.'
      : 'غير مفعّل: الفلترة تعمل فقط على الأجهزة التي ضبطت DNS فيها يدويًا.';
    const action = on || takeover.wanted
      ? btn('إرجاع الراوتر لوضعه الطبيعي', 'dns-takeover', 'off')
      : btn('تطبيق الفلترة على كل أجهزة البيت', 'dns-takeover', 'on', 'primary');
    return `<div class="sharepanel dns-whole ${on ? 'is-on' : ''}"><h4>🏠 الفلترة على كل البيت</h4><p class="${on ? 'on' : 'warn'}">${text}</p>
      ${takeover.message ? `<p class="warn">${esc(takeover.message)}</p>` : ''}
      <p><small>القواعد تبقى لكل ابن أو جهاز كما تختار؛ هذا الزر يجعل كل الأجهزة تمر على FamilyNito بدون ضبط أي جوال. الأجهزة المتصلة الآن تنتقل عند اتصالها القادم. أبقِ الكمبيوتر شغالًا؛ وإذا توقف البرنامج يُرجع الراوتر تلقائيًا.</small></p>
      <div class="tools">${takeover.busy ? '<span>جارٍ التنفيذ…</span>' : action}</div></div>`;
  })() : '';
  return card(`<h3 id="sec-dns">فلترة التطبيقات عبر DNS</h3>
    ${whole}
    <p>استخدم شبكة المودم نفسها للكمبيوتر والجهاز المراد فلترته. يبقى الكمبيوتر مشغّلًا أثناء استخدام الجهاز لخادم DNS.</p>
    ${setup}
    <p>تنطبق القواعد على طلبات DNS العادية التي تصل للبرنامج. قد تستمر الاتصالات المفتوحة أو الخدمات التي تستخدم DNS مشفّرًا.</p>
    <p>إذا تغيّر عنوان الكمبيوتر، حدّث عنوان DNS في الجهاز. قبل إيقاف المحرك، أعِد إعداد DNS السابق في الجهاز ليبقى اتصاله بالإنترنت.</p>
    <p class="${filter.status === 'ready' ? 'on' : 'warn'}" role="status">${esc(filter.message || status[filter.status] || 'حالة المحرك غير مؤكدة')}</p>
    ${start || filter.status === 'off' ? '<p>شغّل المحرك من كمبيوتر البيت. إذا ظهر طلب جدار حماية ويندوز، اسمح بالوصول على الشبكات الخاصة.</p>' : ''}
    <div class="tools">${start}${stop}${btn('تحديث حالة الفلترة والأجهزة', 'hotspot-filter-refresh')}${add}</div>
    ${relayNote}${autoNote}${rows ? `<div class="grid">${rows}</div>` : autoNote ? '' : '<p>لا توجد قواعد حجب يدوية هنا؛ القواعد تُضبط من صفحة «حجب التطبيقات والمواقع» وتصل إلى هنا تلقائيًا.</p>'}
    ${filter.canConfigure && !clients.length ? '<p>بعد توصيل الجهاز بواي فاي المودم، افتح موقعًا عليه ثم حدّث القائمة.</p>' : ''}
    ${filter.canConfigure ? hotspotRuleView(clients, unconfigured) : ''}`) + (state.network?.dnsTakeover ? '' : anyRouterDnsGuide(filter));
}

function hotspotRuleView(clients, unconfigured) {
  if (!hotspotRuleDraft) return '';
  const { originalMac, mac, services, domains } = hotspotRuleDraft;
  const clientLabel = (client) => client.name && client.name !== client.mac ? `${client.name} (${client.mac})` : `جهاز غير مسمّى (${client.mac})`;
  const picker = originalMac
    ? `<p>الجهاز <bdi>${esc(clientLabel(clients.find((item) => item.mac === originalMac) || { mac: originalMac }))}</bdi></p>`
    : `<label>الجهاز <select id="hotspot-rule-device" required>${option('', 'اختر الجهاز', mac)}${unconfigured.map((item) => option(item.mac, clientLabel(item), mac)).join('')}</select></label>`;
  return `<div class="sharepanel"><form id="hotspot-rule-form" method="post">
    <h4>${originalMac ? 'تعديل الحجب' : 'حجب تطبيقات لجهاز محدد'}</h4>${picker}
    <fieldset><legend>التطبيقات المراد حجبها</legend>${[...hotspotServices].map(([key, name]) =>
      `<label><input type="checkbox" data-hotspot-service="${key}"${services.includes(key) ? ' checked' : ''}> ${name}</label>`).join(' ')}</fieldset>
    <label>نطاقات إضافية (اختياري) <textarea id="hotspot-rule-domains" dir="ltr" rows="3" maxlength="6096" style="display:block;width:100%;font:inherit" placeholder="example.com">${esc(domains)}</textarea></label>
    <p>أدخل كل نطاق في سطر منفصل.</p>
    <div class="tools"><button type="submit" class="primary">حفظ الحجب</button>${btn('إلغاء', 'hotspot-rule-cancel')}</div>
    </form></div>`;
}

// جاهزية التشغيل 24 ساعة: علامات خضراء لكل إعداد في ويندوز.
function healthCard() {
  const health = state.network?.systemHealth;
  if (!isOwner() || (!health && !state.canConfigureFing)) return '';
  const items = health?.items || [];
  const mark = (ok) => (ok === true ? '✅' : ok === false ? '⚠️' : 'ℹ️');
  const list = items.length ? `<ul class="health-list">${items.map((item) => `<li class="${item.ok === true ? 'ok' : item.ok === false ? 'warn' : 'info'}">
    <span aria-hidden="true">${mark(item.ok)}</span><div><b>${esc(item.title)}</b><small>${esc(item.detail)}</small></div></li>`).join('')}</ul>`
    : `<p>${health?.error ? esc(health.error) : 'لم يُفحص بعد.'}</p>`;
  const tools = state.canConfigureFing ? `<div class="tools">${btn('إصلاح الآن', 'health-fix', '', health && !health.ready ? 'primary' : '')}${btn('فحص من جديد', 'health-check')}</div>` : '';
  return card(`<h3 id="sec-health">🟢 جاهزية التشغيل 24 ساعة</h3>
    <p class="${health?.ready ? 'on' : 'warn'}"><b>${health ? (health.ready ? 'جاهز: الكمبيوتر مضبوط ليبقى FamilyNito يعمل طوال اليوم.' : 'ناقص: بعض الإعدادات تحتاج ضبطًا.') : 'افحص إعدادات الكمبيوتر.'}</b></p>
    ${list}${tools}<p><small>البرنامج يصلح هذه البنود تلقائيًا كلما وجد خللًا؛ يطلب إذن ويندوز مرة واحدة فقط (أول إصلاح) ثم يعمل بصمت. يضبط ساعات النشاط (6 ص – 12 ل)، ويوقف السكون، ويمنع إطفاء بطاقة الشبكة، ويفتح منفذ DNS في جدار الحماية. تسجيل الدخول التلقائي والكيبل وإعداد BIOS تبقى قرارك.</small></p>`);
}

function healthPill() {
  const health = state.network?.systemHealth;
  if (!health) return null;
  const missing = health.items.filter((item) => item.critical && item.ok === false).length;
  return health.ready ? ['on', 'جاهز 24 ساعة'] : ['warn', `ناقص ${missing || ''}`.trim()];
}

// زر تشغيل الجهاز عن بُعد (Wake-on-LAN) للكمبيوتر واللابتوب والتلفزيون والأجهزة العامة.
const WAKE_TYPES = new Set(['كمبيوتر', 'لابتوب', 'تلفزيون', 'جهاز بث', 'ألعاب', 'بلايستيشن']);
function wakeButton(mac, type) {
  if (!isOwner() || !mac) return '';
  const general = (state.network?.approval?.general || []).some((d) => d.mac === mac);
  return WAKE_TYPES.has(type) || general ? btn('⚡ تشغيل الجهاز', 'device-wake', mac) : '';
}

function networkView() {
  return `<div id="sec-router"></div>${networkBody()}${healthCard()}`;
}

function networkBody() {
  const link = state.network || {};
  const capabilities = link.capabilities || {};
  const rows = [
    ['التحكم لكل جهاز',capabilities.deviceControl ?? capabilities.device ?? capabilities.pause],
    ['الحجب الزمني',capabilities.schedules ?? capabilities.schedule ?? capabilities.pause],
    ['فلترة نطاقات التطبيقات',capabilities.applicationFiltering],
    ['فلترة المواقع حسب النطاق',capabilities.siteFiltering],
    ['إتاحة نطاقات الخدمات الأساسية أثناء القيد',capabilities.essentialServices],
    ['تقييد DNS الخارجي',capabilities.bypassProtection],
    ['منع مشاركة الاتصال',capabilities.hotspot],
    ['رصد اتصال الواي فاي',link.wifiPresence?.ready ? 'متاح على نقاط OpenWrt المراقبة' : link.wifiPresence?.configured ? 'القراءات غير مؤكدة' : 'غير متاح من الموصل الحالي'],
  ];
  const linkName = link.name || link.router?.model || link.model || (link.configured ? 'موصل الراوتر مهيأ' : 'الربط غير مهيأ');
  const linkStatus = link.status || (link.ready ? 'متصل' : 'غير متصل');
  const setup = !link.configured && isOwner()
    ? '<p>يعرض دليل الموديلات طريقة إعداد الموصل لكل موديل مدعوم. بعد الإعداد اختر «فحص التوافق».</p>' : '';
  const capability = (flag) => !link.ready ? 'بانتظار فحص الموصل' : typeof flag === 'string' ? flag : flag ? 'مدعوم عبر الموصل' : 'غير متاح حاليًا';
  const showDevices = isOwner() && link.ready ? btn('عرض الأجهزة','show-detected-devices') : '';
  return routerSetupWizard(link) + diagnosisCard() + (isOwner() && link.canInspect ? `<details class="rw-advanced"><summary>خيارات متقدمة: الفحص اليدوي ودليل الموديلات</summary>${routerLoginCard(link)}${routerDetectionView(link)}</details>` : routerDetectionView(link)) + card(`<h3>١. وسيلة الربط</h3><p>${esc(linkName)}</p>${setup}<h3 class="step-title">٢. حالة الربط</h3>${isOwner() ? btn('فحص التوافق','network-refresh','','primary') : ''}${showDevices}<p>${esc(linkStatus)}</p><ul class="capabilities">${rows.map(([name,flag]) => `<li><span>${esc(name)}</span><small>${esc(capability(flag))}</small></li>`).join('')}</ul><h3 class="step-title">٣. حدود الحماية</h3><p>${esc(filteringDescription())} تنطبق القواعد على اتصال الأجهزة بالراوتر.</p>`) + wifiSettingsView() + hotspotFilterView(link.windowsFilter);
}

let wifiInfo = null;
const WIFI_SECURITY = { wpa2: 'WPA2 (قوية ومتوافقة مع كل الأجهزة)', wpa2wpa3: 'WPA2/WPA3 مختلط (أقوى، مع دعم الأجهزة القديمة)',
  wpa3: 'WPA3 فقط (الأقوى، قد لا تتصل الأجهزة القديمة)', open: 'مفتوحة بدون حماية', other: 'نوع آخر' };

function wifiSettingsView() {
  if (!isOwner() || !state.canConfigureFing || !state.network?.ready) return '';
  if (!wifiInfo) {
    return card(`<h3>إعدادات الواي فاي</h3><p>اقرأ إعدادات شبكة البيت من الراوتر لتغيير اسم الشبكة أو نوع الحماية أو إخفاء الشبكة أو تغيير كلمة المرور.</p>${btn('قراءة إعدادات الواي فاي', 'wifi-read', '', 'primary')}`);
  }
  const first = wifiInfo.networks[0] || {};
  const list = wifiInfo.networks.map((n) => `<li><span dir="auto">${esc(n.ssid || 'شبكة بدون اسم')}</span><small>${esc(WIFI_SECURITY[n.security] || n.security)} · ${n.hidden === null ? 'الظهور غير معروف' : n.hidden ? 'مخفية' : 'ظاهرة'}</small></li>`).join('');
  const options = wifiInfo.securityModes.map((m) => `<option value="${m}"${m === (wifiInfo.securityModes.includes(first.security) ? first.security : wifiInfo.strongest) ? ' selected' : ''}>${esc(WIFI_SECURITY[m])}${m === wifiInfo.strongest ? ' — الأقوى' : ''}</option>`).join('');
  return card(`<h3>إعدادات الواي فاي</h3><ul class="capabilities">${list}</ul>
<form id="wifi-settings-form" class="wifi-form" autocomplete="off">
<label>اسم الشبكة (SSID) <input name="ssid" dir="ltr" maxlength="32" value="${esc(first.ssid || '')}" placeholder="اسم الشبكة بالإنجليزية" autocomplete="off"></label>
<label>نوع الحماية <select name="security">${options}</select></label>
<label>ظهور الشبكة <select name="hidden"><option value="0"${first.hidden ? '' : ' selected'}>ظاهرة في قائمة الشبكات</option><option value="1"${first.hidden ? ' selected' : ''}>مخفية (تُضاف يدويًا بالاسم)</option></select></label>
<label>كلمة مرور جديدة للواي فاي (اختياري) <input name="password" type="password" minlength="8" maxlength="63" autocomplete="new-password" placeholder="اتركها فارغة إذا لا تريد تغييرها"></label>
<label>تأكيد كلمة المرور الجديدة <input name="passwordConfirm" type="password" maxlength="63" autocomplete="new-password"></label>
${wifiInfo.guest?.supported ? `<fieldset class="wifi-guest"><legend>شبكة الضيوف${wifiInfo.guest.ssid ? ` <bdi dir="auto">(${esc(wifiInfo.guest.ssid)})</bdi>` : ''}</legend>
<label>الحالة <select name="guestEnabled"><option value="0"${wifiInfo.guest.enabled ? '' : ' selected'}>متوقفة</option><option value="1"${wifiInfo.guest.enabled ? ' selected' : ''}>شغّالة للضيوف</option></select></label>
<label>كلمة مرور الضيوف (اختياري) <input name="guestPassword" type="password" minlength="8" maxlength="63" autocomplete="new-password" placeholder="اتركها فارغة إذا لا تريد تغييرها"></label>
<small>شبكة الضيوف منفصلة عن أجهزة البيت؛ أعطها للزوار بدل كلمة مرور الشبكة الرئيسية.</small></fieldset>`
  : '<p class="m-hint">شبكة الضيوف غير ظاهرة في إعدادات هذا الراوتر.</p>'}
<label>كلمة مرور المالك (للتأكيد) <input name="ownerPassword" type="password" required autocomplete="current-password"></label>
<p class="notice-warn">تنبيه: عند الحفظ يعيد الراوتر تشغيل الواي فاي، فتنقطع كل الأجهزة لحظات. إذا غيّرت كلمة المرور أو أخفيت الشبكة فيجب إعادة توصيل كل جهاز بالبيانات الجديدة، ومنها هذا الكمبيوتر إن كان متصلًا بالواي فاي.</p>
<div class="tools"><button type="submit" class="primary">تطبيق على الراوتر</button>${btn('إعادة القراءة', 'wifi-read')}</div></form>`);
}

function wifiSave() {
  const form = document.getElementById('wifi-settings-form');
  if (!form || !wifiInfo) return;
  const data = new FormData(form);
  const first = wifiInfo.networks[0] || {};
  const fields = { ownerPassword: String(data.get('ownerPassword') || '') };
  const security = String(data.get('security') || '');
  if (security && security !== first.security) fields.security = security;
  const ssid = String(data.get('ssid') || '').trim();
  if (ssid && ssid !== first.ssid) {
    if (!/^[\x20-\x7e]{1,32}$/.test(ssid)) return setNotice('اسم الشبكة من 1 إلى 32 حرفًا إنجليزيًا أو رقمًا أو رمزًا (الراوتر لا يقبل الحروف العربية).');
    fields.ssid = ssid;
  }
  const hidden = data.get('hidden') === '1';
  if (first.hidden === null || hidden !== first.hidden) fields.hidden = hidden;
  const password = String(data.get('password') || '');
  if (password) {
    if (password.length < 8) return setNotice('كلمة مرور الواي فاي 8 أحرف على الأقل.');
    if (password !== String(data.get('passwordConfirm') || '')) return setNotice('تأكيد كلمة مرور الواي فاي غير مطابق.');
    fields.password = password;
    fields.passwordConfirm = password;
  }
  if (wifiInfo.guest?.supported) {
    const guestOn = data.get('guestEnabled') === '1';
    if (guestOn !== wifiInfo.guest.enabled) fields.guestEnabled = guestOn;
    const guestPassword = String(data.get('guestPassword') || '');
    if (guestPassword) {
      if (guestPassword.length < 8) return setNotice('كلمة مرور الضيوف 8 أحرف على الأقل.');
      fields.guestPassword = guestPassword;
    }
  }
  if (!['ssid', 'security', 'hidden', 'password', 'guestEnabled', 'guestPassword'].some((key) => key in fields)) return setNotice('لم تغيّر أي إعداد.');
  const parts = [fields.ssid && `اسم الشبكة: ${fields.ssid}`, fields.security && `الحماية: ${WIFI_SECURITY[fields.security]}`, 'hidden' in fields && (fields.hidden ? 'إخفاء الشبكة' : 'إظهار الشبكة'),
    fields.password && 'تغيير كلمة المرور', 'guestEnabled' in fields && (fields.guestEnabled ? 'تشغيل شبكة الضيوف' : 'إيقاف شبكة الضيوف'),
    fields.guestPassword && 'تغيير كلمة مرور الضيوف'].filter(Boolean);
  const ssidWarning = fields.ssid ? '\nتغيير الاسم يعني أن كل الأجهزة (ومنها هذا الكمبيوتر إن كان على الواي فاي) تحتاج الاتصال بالشبكة الجديدة من جديد.' : '';
  if (!confirm(`تطبيق على الراوتر: ${parts.join('، ')}؟\nستنقطع الأجهزة لحظات وقد تحتاج لإعادة توصيلها.${ssidWarning}`)) return;
  return perform('network.wifi.update', fields, (result) => { wifiInfo = result.wifi; form.reset(); });
}

function reportsView() {
  const audit = card(`<h3>سجل الإجراءات الإدارية</h3><div class="scroll"><table><tr><th>التاريخ والوقت</th><th>الإجراء</th></tr>${(state.events || []).map((e) => `<tr><td>${esc(timeLabel(e.at || e.t))}</td><td>${esc(e.s || e.action)}</td></tr>`).join('')}</table></div><p>السجل يعرض الإجراءات الإدارية ونتائجها.</p>${isOwner() ? `<div class="tools">${btn('تصدير السجل','report-export')}${btn('حذف السجل','report-clear','','danger')}</div>` : ''}`);
  return audit + wifiAlertsView();
}

function wifiAlertsView() {
  if (!isOwner()) return '';
  const alerts = state.wifiAlerts || [];
  const entries = alerts.map((item) => {
    const row = device(item.deviceId);
    const name = row?.assignmentVersion === item.assignmentVersion ? row.n : 'جهاز بإسناد سابق';
    return `<tr><td>${esc(timeLabel(item.occurredAt))}</td><td>${esc(name)}</td><td>غاب عن نقاط الواي فاي المراقبة أثناء التقييد</td></tr>`;
  }).join('');
  return card(`<h3>تنبيهات غياب الواي فاي</h3><p>التنبيه يسجل غياب الجهاز عن نقاط OpenWrt المراقبة لمدة 90 ثانية. سبب الغياب والاتصال بأي شبكة أخرى غير معلومين.</p>${entries
    ? `<div class="scroll"><table><tr><th>وقت التنبيه</th><th>الجهاز</th><th>الحالة</th></tr>${entries}</table></div>${btn('حذف تنبيهات الواي فاي','wifi-alerts-clear','','danger')}` : '<p>لا توجد تنبيهات محفوظة.</p>'}`);
}

// التحديث التلقائي: شريط أعلى الصفحة عند توفر إصدار أحدث، وبطاقة في الإعدادات لفحص التحديثات وتثبيتها.
let updateWatch = null;
let updateNotesOpen = false;
let updateOpen = false; // الشريط الأخضر الكبير يُفتح بالضغط على زر التحديث بجانب «المساعدة»
function announceCompletedUpdate() {
  try {
    const expected = localStorage.getItem('fn-updated-to');
    if (!expected) return;
    localStorage.removeItem('fn-updated-to');
    const current = state?.network?.update?.current;
    if (current && current === expected) showToast(`✅ اكتمل التحديث 100% — تعمل الآن بالإصدار ${current}.`, 'success');
  } catch { /* localStorage اختياري */ }
}
function updateProgress(u) {
  const percent = Math.max(0, Math.min(100, Math.round(Number(u.progress) || 0)));
  const label = percent >= 100 ? 'اكتمل 100%' : `${percent}%`;
  return `<div class="update-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><div class="update-progress-bar${percent >= 100 ? ' done' : ''}" style="width:${percent}%"></div><span>${label}</span></div>`;
}
// زر المساعد في شريط الحالة: نقطة + اسم + حالة (أخضر نشط / برتقالي غير مفعّل / محايد قبل الفحص).
function helpPill() {
  const ready = state.network?.assistant?.ready;
  const [cls, label] = ready === true ? ['on', 'نشط'] : ready === false ? ['warn', 'غير مفعّل'] : ['', 'مساعدة'];
  const title = ready === true ? 'المساعد يعمل — اضغط لفتحه.' : ready === false ? 'المساعد غير مفعّل بعد — اضغط للتفاصيل.' : 'اضغط لفتح المساعد.';
  return `<button type="button" class="link-pill help-pill${cls ? ` link-${cls}` : ''}${ready === true ? ' is-ready' : ready === false ? ' is-off' : ''}" data-act="status-open" data-value="assistant" title="${esc(title)}"><i aria-hidden="true"></i><span class="link-name">المساعد</span><b>${label}</b></button>`;
}
// زر التحديث في شريط الحالة العلوي (بجانب «المساعدة»): أخضر = محدَّث، برتقالي = يتوفر تحديث أو يجري تثبيته، أحمر = فشل.
function updatePill() {
  const u = state.network?.update;
  if (!isOwner() || !u) return '';
  const busy = ['downloading', 'verifying', 'installing'].includes(u.status);
  const percent = Math.max(0, Math.min(100, Math.round(Number(u.progress) || 0)));
  let kind = 'ok', label = `محدَّث ${esc(u.current)}`, act = 'update-check', title = 'البرنامج على أحدث إصدار. اضغط لفحص التحديثات الآن.';
  if (busy) { kind = 'new is-busy'; label = `${percent}%`; act = 'update-toggle'; title = 'جارٍ تنزيل التحديث وتثبيته.'; }
  else if (u.status === 'failed') { kind = 'fail'; label = 'فشل'; act = 'update-toggle'; title = u.message || 'تعذر تطبيق التحديث. اضغط للتفاصيل.'; }
  else if (u.available) { kind = 'new'; label = `متوفر ${esc(u.latest)}`; act = 'update-toggle'; title = 'يتوفر إصدار جديد — اضغط لعرض التفاصيل والتحديث.'; }
  else if (u.error) { kind = 'fail'; label = 'تعذر الفحص'; act = 'update-check'; title = `${u.error} — اضغط للمحاولة مجددًا.`; }
  const open = act === 'update-toggle' ? ` aria-expanded="${updateOpen ? 'true' : 'false'}"` : '';
  return `<button type="button" class="link-pill update-pill is-${kind}" data-act="${act}" title="${esc(title)}"${open}><i aria-hidden="true"></i><span class="link-name">التحديث</span><b>${label}</b></button>`;
}
function updateBanner() {
  const u = state.network?.update;
  if (!isOwner() || !u) return '';
  if (['downloading', 'verifying', 'installing'].includes(u.status)) {
    return `<div class="update-banner busy" role="status"><b>⏳ ${esc(u.message || 'جارٍ التحديث…')}</b>${updateProgress(u)}<small>لا تغلق البرنامج. سيُعاد تشغيله تلقائيًا وتُحدَّث هذه الصفحة.</small></div>`;
  }
  if (!u.available || !updateOpen) return '';
  const notes = updateNotesOpen ? `<pre class="update-notes" dir="auto">${esc(u.notes || 'لا توجد ملاحظات مرفقة بهذا الإصدار.')}</pre>` : '';
  return `<div class="update-banner${updateNotesOpen ? ' open' : ''}" role="alert"><b>🟢 يتوفر تحديث جديد: الإصدار ${esc(u.latest)}</b> (لديك ${esc(u.current)})
    <div class="tools">${u.canApply ? btn('تحديث الآن', 'update-apply', '', 'primary') : '<small>التحديث يُثبَّت من كمبيوتر البيت.</small>'}${btn(updateNotesOpen ? 'إخفاء ما الجديد' : 'ما الجديد', 'update-notes')}</div>${notes}</div>`;
}
function updateCard() {
  const u = state.network?.update;
  if (!isOwner() || !u) return '';
  const checked = u.checkedAt ? `آخر فحص ${timeLabel(u.checkedAt)}` : 'لم يُفحص بعد';
  const status = u.error ? `<p class="warn">تعذر آخر فحص: ${esc(u.error)}</p>`
    : u.status === 'failed' ? `<p class="warn">${esc(u.message)}</p>`
    : ['downloading', 'verifying', 'installing'].includes(u.status) ? `<p>⏳ ${esc(u.message)}</p>${updateProgress(u)}`
    : u.available ? `<p class="on">يتوفر الإصدار ${esc(u.latest)}${u.publishedAt ? ` (نُشر ${esc(u.publishedAt.slice(0, 10))})` : ''}.</p>` : `<p class="on">لديك أحدث إصدار (${esc(u.current)}).</p>`;
  const notes = u.available && u.notes ? `<details open><summary>ما الجديد في ${esc(u.latest)}</summary><pre class="update-notes">${esc(u.notes)}</pre></details>` : '';
  return card(`<h3>تحديث البرنامج</h3><p>الإصدار الحالي <b>${esc(u.current)}</b> • ${esc(checked)}</p>${status}${notes}
    <label><input type="checkbox" data-setting="autoUpdate"${state.settings?.autoUpdate === false ? '' : ' checked'}> تثبيت التحديثات تلقائيًا (يُعاد تشغيل البرنامج ثوانيَ ثم يعمل كالمعتاد)</label>
    <label><input type="checkbox" data-setting="autoDnsFilter"${state.settings?.autoDnsFilter === false ? '' : ' checked'}> تشغيل فلترة DNS و«الفلترة على كل البيت» تلقائيًا عند ربط الراوتر (بدون زر تفعيل)</label>
    <label>متى؟ <select data-setting-value="autoUpdateWhen"${state.settings?.autoUpdate === false ? ' disabled' : ''}><option value="anytime"${state.settings?.autoUpdateWhen === 'night' ? '' : ' selected'}>فور توفر التحديث (خلال ساعة من نشره)</option><option value="night"${state.settings?.autoUpdateWhen === 'night' ? ' selected' : ''}>ليلًا فقط (بين 3 و5 فجرًا)</option></select></label>
    <p><small>يفحص البرنامج التحديثات كل يوم من موقع FamilyNito على GitHub، ولا يُثبَّت أي تحديث إلا بعد التحقق من بصمته وتوقيعه. مع التثبيت التلقائي لا تحتاج أن تفعل شيئًا؛ وبدونه يظهر لك زر «تحديث الآن». إعداداتك وأفراد عائلتك لا يتأثرون.</small></p>
    <div class="tools">${btn('فحص التحديثات الآن', 'update-check')}${u.available && u.canApply ? btn('تحديث الآن', 'update-apply', '', 'primary') : ''}</div>`);
}
function watchUpdateInstall() {
  if (updateWatch) return;
  const startedVersion = state.network?.update?.current;
  const startedAt = Date.now();
  updateWatch = setInterval(async () => {
    try {
      const result = await api('/api/state').catch(() => null);
      const version = result?.state?.network?.update?.current;
      if (version && startedVersion && version !== startedVersion) {
        clearInterval(updateWatch); updateWatch = null;
        try { localStorage.setItem('fn-updated-to', version); } catch { /* اختياري */ }
        location.reload(); return;
      }
      if (result?.state) {
        const u = result.state.network?.update;
        updateState(result.state); render();
        if (u?.status === 'failed') { clearInterval(updateWatch); updateWatch = null; showToast(u.message || 'تعذر تطبيق التحديث.', 'error'); }
      }
    } catch { /* الخادم يُعاد تشغيله */ }
    if (Date.now() - startedAt > 6 * 60 * 1000) { clearInterval(updateWatch); updateWatch = null; }
  }, 4000);
}

function privacyView() {
  return `${updateCard()}${protectionCard()}${wizardCard(true)}${privacyBody()}`;
}

// حماية الشبكة: موافقة المالك على الأجهزة الجديدة وبوابة التعريف.
function protectionCard() {
  const panel = approvalPanel();
  return panel ? card(`<h3 id="sec-approval">🛡️ حماية الشبكة من الأجهزة الجديدة</h3>${panel}`) : '';
}

function privacyBody() {
  const capabilities = state.network?.capabilities || {};
  const dns = state.network?.ready && capabilities.bypassProtection ? 'يدعم الموصل تقييد DNS الخارجي.' : 'تقييد DNS الخارجي بانتظار موصل يدعمه.';
  return card(`<h3>الخصوصية والحماية</h3>${[['bypass','تقييد DNS الخارجي على الأجهزة الخاضعة للسياسة'],['notify','إظهار إشعار سياسة الحجب في بوابة الابن']].map(([key,label]) => `<label><input type="checkbox" data-setting="${key}"${state.settings?.[key] ? ' checked' : ''}>${esc(label)}</label>`).join('')}<p>${esc(dns)} قد تحتاج مشاركة الاتصال وVPN إلى قيود على الجهاز نفسه. السجل يعرض الإجراءات الإدارية فقط.</p>`)
    + (isOwner() ? card(`<h3>إذن الأجهزة الجديدة</h3>${empty(routerReviewHelp)}`) : '')
    + domainListEditor('essentialDomains','نطاقات الخدمات الأساسية','أضف نطاقات الخدمة التي تحتاج السماح لها أثناء القيود. تعتمد الإتاحة على الموصل ودقة قوائم نطاقات الخدمة.')
    + ownerSecurityView();
}

function ownerSecurityView() {
  if (!isOwner() || !state.security) return '';
  const enabled = state.security.enabled;
  const confirmation = `<label>كلمة مرور المالك <input id="security-password" type="password" autocomplete="current-password"></label>
    ${enabled ? '<label>رمز تطبيق المصادقة <input id="security-factor" inputmode="numeric" autocomplete="one-time-code" dir="ltr" maxlength="6"></label>' : ''}`;
  const setup = mfaSetup && !enabled ? `<div class="sharepanel"><label>مفتاح إعداد FamilyNito في تطبيق المصادقة
    <input readonly dir="ltr" value="${esc(mfaSetup.secret)}" aria-describedby="mfa-instructions"></label>
    <p id="mfa-instructions">أضف المفتاح في تطبيق المصادقة كحساب يعتمد على الوقت، ثم أدخل الرمز الذي يظهر فيه.</p>
    <label>رمز التفعيل <input id="mfa-enroll-factor" inputmode="numeric" autocomplete="one-time-code" dir="ltr" maxlength="6"></label>${btn('تأكيد التفعيل','mfa-confirm','','primary')}</div>` : '';
  const codes = recoveryCodes.length ? `<div class="sharepanel"><p>احفظ هذه الرموز الآن في مكان آمن. كل رمز للاستعادة مرة واحدة.</p>
    <ul dir="ltr">${recoveryCodes.map((code) => `<li><code>${esc(code)}</code></li>`).join('')}</ul>${btn('إخفاء الرموز','recovery-hide')}</div>` : '';
  const cleanup = state.backupCleanup?.length ? `<div class="sharepanel">
    <p>أجهزة تحتاج استعادة حالتها السابقة على الراوتر</p>
    <ul>${state.backupCleanup.map(({ mac, paused, status }) => `<li><bdi dir="ltr">${esc(mac)}</bdi> • ${paused ? 'إيقاف' : 'إرجاع'} •
      ${status === 'manual' ? 'راجع حالة الجهاز في صفحة الراوتر للتحقق من هويته' : 'بانتظار التأكيد من الراوتر'}</li>`).join('')}</ul></div>` : '';
  return card(`<h3>حساب المالك</h3><p>المصادقة بخطوتين ${enabled ? 'مفعّلة' : 'متوقفة'} • رموز الاستعادة المتاحة ${esc(state.security.recoveryRemaining)}</p>
    ${confirmation}<div class="tools">${enabled ? btn('إيقاف المصادقة بخطوتين','mfa-disable','','danger') : btn('إعداد المصادقة بخطوتين','mfa-begin','','primary')}
    ${btn('إنشاء رموز استعادة جديدة','recovery-codes')}</div>${setup}${codes}`)
    + card(`<h3>النسخ الاحتياطي المشفّر</h3><p>تضم النسخة بيانات الأسرة والأجهزة والجداول والطلبات والمحادثات. استخدم حقلي التحقق أعلاه.</p>
    <label>عبارة مرور النسخة الاحتياطية <input id="backup-passphrase" type="password" autocomplete="off" minlength="16" maxlength="128"></label>
    <div class="tools">${btn('تنزيل نسخة مشفّرة','backup-save','','primary')}</div>
    <label>ملف النسخة الاحتياطية <input id="backup-file" type="file" accept=".fnv8,application/octet-stream"></label>
    ${btn('استعادة النسخة','backup-restore','','danger')}${state.backupReview ? `<div class="sharepanel"><p>استُعيدت البيانات. تبقى القواعد الحالية على الراوتر سارية أثناء مراجعة السياسات المستعادة.</p>${btn('استئناف تطبيق سياسات الشبكة','backup-resume','','primary')}</div>` : ''}${cleanup}`);
}

function phoneAppPolicy() {
  const list = scope(mobileScope);
  if (!list.length) return empty('لا أجهزة مسندة.');
  const d = findById(list, mobileDevice) || list[0];
  mobileDevice = d.id;
  const rules = state.rules || [];
  return `<label>الجهاز <select data-mobile-device>${list.map((x) => option(x.id,x.n,mobileDevice)).join('')}</select></label><p>${esc(filteringDescription())}</p>${contentStatus(d)}` + cats.map((category,i) => {
    const r = rules.find((rule) => rule.t === 'd' + d.id && rule.c === category);
    const kind = r?.kind || 'مسموح';
    return `<div class="appRow"><strong>${esc(category)}</strong><select id="mk${i}" aria-label="سياسة ${esc(category)}">${options(['مسموح','دائم','زمني'],kind)}</select>${ruleFields('m',i,r)}${btn('حفظ السياسة','mobile-rule',i)}${r ? `<p>${esc(ruleSummary(r))}</p>` : ''}</div>`;
  }).join('');
}

function chatView(child) {
  const p = child ? person(actor().personId) : person(chatPerson) || people()[0];
  if (!p) return card(empty('لا يوجد فرد مقترن بالتواصل.'));
  chatPerson = Number(p.id);
  const closed = Boolean((state.chatClosed || {})[p.id]);
  const manuallyClosed = Boolean((state.chatManualClosed || state.chatClosed || {})[p.id]);
  const schedule = state.chatSchedules?.[p.id];
  const chatSchedule = child ? '' : `<div class="sharepanel"><h3>أوقات المحادثة</h3>
    <label>اليوم <select id="chat-schedule-day">${options(days,schedule?.day || 'كل يوم')}</select></label>
    <label>من <input id="chat-schedule-from" type="time" value="${esc(schedule?.from || '16:00')}"></label>
    <label>إلى <input id="chat-schedule-to" type="time" value="${esc(schedule?.to || '20:00')}"></label>
    <div class="tools">${btn('حفظ الجدول','chat-schedule-save',p.id,'primary')}${schedule ? btn('إزالة الجدول','chat-schedule-clear',p.id) : ''}</div></div>`;
  const messages = (state.chatMessages || []).filter((m) => String(m.p ?? m.personId) === String(p.id));
  return card(`<h3>${child ? 'صفحة الابن — التواصل المحلي' : 'التواصل العائلي'}</h3>${child ? '' : `<select data-chat-person aria-label="فرد العائلة">${people().map((x) => option(x.id,x.n,p.id)).join('')}</select>`}
    <p>${closed ? 'المحادثة مغلقة' : 'المحادثة مفتوحة'}</p>${child ? '' : btn(manuallyClosed ? 'فتح القفل اليدوي' : 'إغلاق المحادثة يدويًا','chat-toggle',p.id)}${chatSchedule}
    <div class="scroll">${messages.map((m) => `<div class="requestCard"><b>${m.child || m.role === 'child' ? 'الابن' : 'ولي الأمر'}</b><p>${esc(m.text)}</p><small>${esc(timeLabel(m.createdAt || m.at))}</small></div>`).join('') || 'لا رسائل بعد'}</div>
    ${closed ? '' : `<div class="tools"><input id="chat-text" maxlength="1000" placeholder="اكتب رسالة">${btn('إرسال','chat-send',p.id)}</div>`}
    ${child ? btn('طلب مساعدة عاجلة','chat-urgent',p.id,'danger') : ''}${urgentNotices(p.id)}`);
}

function urgentNotices(personId) {
  const rows = (state.urgent || []).filter((item) => personId === undefined || String(item.p ?? item.personId) === String(personId));
  return rows.slice().reverse().map((item) => `<p class="off">${isChild() ? 'استلم خادم فاميلي نيتو طلب المساعدة' : `طلب مساعدة عاجلة من ${esc(pname(item.p ?? item.personId))}`} — ${esc(timeLabel(item.createdAt || item.at))}</p>`).join('');
}

function childAccessView() {
  if (!portalOnline) return card('<p class="warn" role="status">تعذر الاتصال ببوابة الأسرة. أعد الاتصال بالشبكة لإرسال الطلبات والرسائل.</p>');
  const status = state.accessNotice;
  const wifi = device(actor().deviceId)?.wifiAlert ? card('<p>فعّل ولي أمرك تنبيه غياب جهازك عن الواي فاي المنزلي أثناء فترات التقييد.</p>') : '';
  return wifi + (status?.message ? card(`<p class="${status.kind === 'blocked' ? 'off' : 'warn'}" role="status">${esc(status.message)}</p>${status.at ? `<small>${esc(timeLabel(status.at))}</small>` : ''}`) : '');
}

function mobileAddress(source = state.mobileUrl || (location.protocol === 'https:' ? location.origin : '')) {
  try {
    const url = new URL(source);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (url.protocol !== 'https:' || url.username || url.password || /^(localhost|127\.|0\.0\.0\.0$|\[::\]$|\[::1\]$)/.test(host)) return '';
    return new URL('/?view=mobile', url).href;
  } catch {
    return '';
  }
}

function phoneSetupControls() {
  if (!state.canConfigurePhone) return '';
  const running = phoneSetup?.status === 'running';
  const disabled = running ? ' disabled' : '';
  let help = '';
  if (phoneSetup?.helpUrl) {
    try {
      const url = new URL(phoneSetup.helpUrl);
      if (url.protocol === 'https:' && !url.username && !url.password
        && (url.hostname === 'tailscale.com' || url.hostname.endsWith('.tailscale.com'))) {
        help = `<p><a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">فتح Tailscale لإكمال الربط</a></p>`;
      }
    } catch {}
  }
  const warning = ['error', 'warning'].includes(phoneSetup?.status);
  return `<div class="sharepanel">
    <div class="tools">
      <button type="button" data-act="phone-setup" data-value="home"${disabled}>إعداد الربط داخل البيت</button>
      <button type="button" data-act="phone-setup" data-value="remote"${disabled}>إعداد الربط خارج البيت</button>
    </div>
    ${phoneSetup?.message && phoneSetup.status !== 'done' ? `<p${warning ? ' class="warn"' : ''} role="status">${esc(phoneSetup.message)}</p>` : ''}
    ${help}</div>`;
}

function shareView() {
  if (!isOwner()) return card(empty('مشاركة الصلاحيات متاحة لحساب المالك.'));
  const adultOptions = people().filter((p) => p.adult).map((p) => option(p.id,p.n)).join('');
  const scopeOptions = people().map((p) => option(p.id,p.n)).join('');
  const grants = (state.grants || []).map((g) => `<div class="sharepanel"><b>${esc(pname(g.p))}</b>
    <p>${g.role === 'full' ? 'إدارة كاملة مفوضة' : 'تحكم محدود'} • ${esc(g.scope === 'all' ? 'العائلة' : pname(g.scope))}${g.days ? ` • ${esc(g.days)} يوم` : ''} • ${g.revoked ? 'ملغى' : g.end <= Date.now() ? 'منتهي' : g.mfaReady ? 'مفعّل بخطوتين' : g.acceptedAt ? 'بانتظار إعداد المصادقة' : 'بانتظار القبول'}</p>
    ${!g.revoked ? btn('إلغاء التفويض','grant-revoke',g.id,'danger') : ''}</div>`).join('');
  const address = mobileAddress();
  const homeAccess = state.homeAccess;
  const remoteAddress = homeAccess?.remoteUrl ? mobileAddress(homeAccess.remoteUrl) : '';
  const homeSetup = homeAccess?.ready
    ? `<p>اتصل بشبكة واي فاي البيت من جوالك. قبل مسح الرمز أول مرة، <a href="/api/home-ca" download="FamilyNito-Home-CA.cer">نزّل شهادة FamilyNito</a> وانقلها إلى جوال HONOR، ثم ابحث في إعداداته عن «تثبيت شهادة CA» وثبّتها مرة واحدة.</p>`
    : `${homeAccess?.message ? `<p class="warn" role="status">${esc(homeAccess.message)}</p>` : ''}
    ${state.canConfigurePhone ? '' : '<p>للربط على واي فاي البيت، افتح هذه الصفحة على كمبيوتر البيت أو استخدم «FamilyNito V8 - إعداد ربط الجوال داخل البيت» من قائمة ابدأ.</p>'}`;
  const mobile = address ? `<div class="sharepanel">
    <p>امسح الرمز بكاميرا الجوال لفتح صفحة الاقتران.</p>
    <img src="/api/mobile-qr" width="156" height="156" alt="رمز QR لفتح صفحة اقتران الجوال">
    <label>عنوان صفحة الجوال <input id="mobile-url" type="url" dir="ltr" readonly value="${esc(address)}"></label>
    <div class="tools">${btn('نسخ الرابط','copy-mobile-url')} <a href="${esc(address)}" target="_blank" rel="noopener noreferrer">فتح صفحة الجوال</a></div>
    </div>`
    : state.canConfigurePhone ? '' : '<p>للربط عبر Tailscale، استخدم «FamilyNito V8 - إعداد ربط الجوال» من قائمة ابدأ على كمبيوتر البيت.</p>';
  const remote = remoteAddress ? `<details class="sharepanel"><summary>الرابط من خارج البيت</summary>
    <p><a href="${esc(remoteAddress)}" target="_blank" rel="noopener noreferrer">فتح رابط Tailscale</a></p>
    <img src="/api/mobile-qr?access=remote" width="156" height="156" alt="رمز QR لفتح صفحة الجوال من خارج البيت"></details>` : '';
  const homePermission = homeAccess?.ready && state.canConfigurePhone
    ? `<details class="sharepanel"><summary>إذا لم يفتح الرابط من الجوال</summary>
      <div class="tools"><button type="button" data-act="phone-allow-lan"${phoneSetup?.status === 'running' ? ' disabled' : ''}>السماح بالاتصال في ويندوز</button></div></details>` : '';
  return card(`<h3>مشاركة الجوال — الحساب الرئيسي (Master)</h3>${phoneSetupControls()}${homeSetup}${mobile}${homePermission}${remote}<p>في الجوال أدخل رمز الاقتران المكوّن من خمسة أرقام. صالح لخمس دقائق ولمرة واحدة.</p>
    <div class="tools">${btn('إنشاء رمز لجوال المالك','owner-pair','','primary')}</div>
    ${invitation ? `<div class="sharepanel"><label>رمز جوال المالك <input id="invite-code" dir="ltr" readonly value="${esc(invitation.code)}"></label><p>ينتهي ${esc(timeLabel(invitation.expiresAt))}</p></div>` : ''}
    <label>فرد العائلة <select id="grantPerson">${option('','اختر شخصًا بالغًا','')}${adultOptions}</select></label>
    <label>الصلاحيات <select id="grantRole">${option('limited','تحكم بالأجهزة والطلبات فقط','')}${option('full','إدارة كاملة مفوضة','')}</select></label>
    <label>النطاق <select id="grantScope">${option('','اختر نطاق التفويض','')}${scopeOptions}${option('all','جميع أفراد العائلة','')}</select></label>
    <label>المدة <select id="grantDuration">${option(1,'يوم','')}${option(7,'أسبوع','')}${option(30,'شهر','')}</select></label>
    <label><input id="grantAdult" type="checkbox"> تأكيد أن المستلم بالغ ومخول</label>${btn('إنشاء دعوة تفويض','grant-create','','primary')}
    <h3>التفويضات</h3>${grants || 'لا تفويضات'}<p>الحساب الرئيسي يحتفظ بحق الإلغاء والملكية.</p>`);
}

function pushControls() {
  if (!state.pushPublicKey) return '';
  if (location.protocol !== 'https:') return card(empty('افتح رابط الجوال الآمن لتفعيل إشعارات المتصفح.'));
  if (!globalThis.isSecureContext || !navigator.serviceWorker || !globalThis.PushManager || !globalThis.Notification) {
    return card(empty('إشعارات المتصفح تحتاج متصفحًا يدعمها وصفحة آمنة.'));
  }
  return card(`<h3>إشعارات المتصفح</h3><div class="tools">${btn('تفعيل الإشعارات','push-on','','primary')}${btn('إيقاف الإشعارات','push-off')}</div>`);
}

function phoneView() {
  const child = isChild();
  const menu = child ? [['request','طلب الابن'],['chat','التواصل'],['alerts','الإشعارات']] : [
    ...(isOwner() ? [['share','مشاركة الجوال']] : []), ['control','تحكم ولي الأمر'],
    ...(isOwner() ? [['chat','التواصل']] : []), ['alerts','الإشعارات (' + requests().filter(isPending).length + ')']
  ];
  if (!menu.some(([id]) => id === mobilePage)) mobilePage = menu[0][0];
  let content;
  if (mobilePage === 'request') content = requestForm() + requestCards(false);
  else if (mobilePage === 'share') content = shareView();
  else if (mobilePage === 'chat') content = chatView(child);
  else if (mobilePage === 'alerts') content = pushControls() + wifiAlertsView() + urgentNotices(child ? actor().personId : undefined) + requestCards(!child);
  else content = `<div class="controlSplit">${peopleNavigation('mobile',mobileScope,'memberRail')}<div><h3>${esc(scopeName(mobileScope))}</h3>${fullAccess() ? `<div class="tools">${btn('الأجهزة','mobile-pane','devices',mobilePane === 'devices' ? 'active' : '')}${btn('التطبيقات','mobile-pane','apps',mobilePane === 'apps' ? 'active' : '')}</div>` : ''}${fullAccess() && mobilePane === 'apps' ? phoneAppPolicy() : bulk(mobileScope,false) + deviceGrid(scope(mobileScope)) + (fullAccess() ? `<h3>جدولة السماح</h3><select id="phoneDay" aria-label="اليوم">${options(days)}</select>${timeRange('phoneFrom', 'phoneTo', '16:00', '20:00')}${btn('حفظ الفترة','phone-schedule-save','','primary')}${(state.schedules || []).filter((s) => s.t === mobileScope).map((s) => `<p>${esc(s.day)} ${esc(s.from)}–${esc(s.to)}</p>`).join('')}` : '')}</div></div>`;
  return `<div class="phone"><div class="phonehead"><span class="brand-mark"><img alt="شعار فاميلي نيتو المعتمد" src="${esc(logo())}"></span><h3>فاميلي نيتو</h3><small>واجهة الجوال • ${esc(currentMode())}</small></div>${modeBar()}${child ? childAccessView() : ''}<div class="tools phone-sections">${menu.map(([id,label]) => btn(label,'mobile-page',id,mobilePage === id ? 'active' : '')).join('')}</div>${content}</div>`;
}

function visibleTabs() {
  if (isChild()) return [10];
  if (isOwner()) return [0,12,1,2,3,4,5,6,11,7,8,9,10];
  if (fullAccess()) return [0,1,2,3,4,5,6,7,10];
  return [0,1,2,6,10];
}

const views = [dashboardView,familyView,manageDevicesView,schedulesView,rulesView,modesView,() => card('<p>تظهر بيانات الطلب كما حُفظت وقت تقديمه.</p>') + card(requestCards(true)),networkView,reportsView,privacyView,phoneView,() => chatView(false),connectedDevicesView];

function mobileNavigation(visible, quick, saving) {
  const displayButtons = [['quick','التحكم السريع'],['detail','الإدارة الكاملة']].map(([view, label]) => {
    const selected = ownerMobileView === view;
    return `<button type="button" data-act="mobile-display" data-value="${view}" aria-pressed="${selected}"${selected ? ' class="active"' : ''}>${label}</button>`;
  }).join('');
  const save = saving && !saving.saved ? btn('تثبيت التطبيق', 'save-page', '', 'mobile-save-action') : '';
  // على الجوال: الأقسام شبكة مربعات بعمودين (أيقونة + اسم) تُفتح من زر يعرض القسم الحالي، بدل شريط أفقي ضيق.
  const current = mobileTabs.find(([i]) => i === tab)?.[1] || tabs[tab] || '';
  const sections = quick ? '' : mobileTabs.filter(([i]) => visible.includes(i)).map(([i, title]) =>
    `<button type="button" data-act="tab" data-value="${i}"${i === tab ? ' class="active" aria-current="page"' : ''}>${title}</button>`).join('');
  const toggle = sections ? `<button type="button" class="mobile-sections-toggle${mobileSectionsOpen ? ' open' : ''}" data-act="mobile-sections" aria-expanded="${mobileSectionsOpen}"><span class="mobile-sections-current" data-tab="${tab}">${esc(current)}</span><b>${mobileSectionsOpen ? 'إغلاق ✕' : 'الأقسام ▾'}</b></button>` : '';
  return `<div class="mobile-nav-options">${isOwner() ? `<div class="mobile-view-tabs" role="group" aria-label="عرض الجوال">${displayButtons}</div>` : ''}${save}</div>
    ${toggle}${sections && mobileSectionsOpen ? `<nav class="mobile-nav-tabs mobile-nav-grid" aria-label="أقسام FamilyNito">${sections}</nav>` : ''}`;
}

let installPhase = null;
let installPercent = 0;
let installTimer = null;

const installIcon = (size = 72) => `<img class="install-icon" src="/app-icon-192.png" width="${size}" height="${size}" alt="">`;
const installSvg = {
  share: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>',
  add: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/></svg>',
  menu: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
};

function installSheet(body, label) {
  return `<div class="install-backdrop" aria-hidden="true"></div><section class="card mobile-save-hint install-sheet" role="dialog" aria-modal="true" aria-label="${esc(label)}"><span class="install-grip" aria-hidden="true"></span>${body}</section>`;
}

function startInstallProgress() {
  clearInterval(installTimer);
  installPhase = 'installing';
  installPercent = 4;
  render();
  installTimer = setInterval(() => {
    installPercent = Math.min(100, installPercent + (installPercent < 70 ? 6 : 3));
    const bar = $('install-bar');
    const label = $('install-percent');
    if (bar) bar.style.width = `${installPercent}%`;
    if (label) label.textContent = `${installPercent}٪`;
    if (installPercent >= 100) {
      clearInterval(installTimer);
      installPhase = 'installed';
      render();
    }
  }, 110);
}

function mobileSaveNotice(saving) {
  if (installPhase === 'installing') {
    return installSheet(`<div class="install-head">${installIcon(64)}<div><h3>جارٍ تثبيت فاميلي نيتو…</h3><small>لا تغلق الصفحة</small></div></div>
      <div class="install-progress" role="progressbar" aria-label="تقدم التثبيت" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${installPercent}"><span id="install-bar" style="width:${installPercent}%"></span></div>
      <p class="install-percent" id="install-percent">${installPercent}٪</p>`, 'تثبيت التطبيق');
  }
  if (installPhase === 'installed') {
    return installSheet(`<div class="install-done-mark">${installSvg.check}</div><h3 class="install-title">اكتمل التثبيت</h3>
      <p class="install-sub">تجد فاميلي نيتو الآن على الشاشة الرئيسية لجوالك.</p>
      <div class="install-home" aria-hidden="true"><span></span><span></span>${installIcon(58)}<span></span><b>فاميلي نيتو</b></div>
      <div class="install-actions">${btn('فتح التطبيق', 'install-open', '', 'primary')}${btn('البقاء في المتصفح', 'install-close')}</div>`, 'اكتمل التثبيت');
  }
  if (!saving || saving.saved) return '';
  if (saving.help) {
    const ios = saving.help === 'ios';
    const steps = ios
      ? [[installSvg.share, 'اضغط زر <b>مشاركة</b> أسفل الشاشة'], [installSvg.add, 'اختر <b>إضافة إلى الشاشة الرئيسية</b>'], [installSvg.check, 'اضغط <b>إضافة</b> في الأعلى']]
      : [[installSvg.menu, 'افتح قائمة المتصفح <b>⋮</b>'], [installSvg.add, 'اختر <b>تثبيت التطبيق</b> أو <b>إضافة إلى الشاشة الرئيسية</b>'], [installSvg.check, 'اضغط <b>تثبيت</b>']];
    return installSheet(`<div class="install-head">${installIcon(56)}<div><h3>ثبّت فاميلي نيتو بثلاث خطوات</h3><small>${ios ? 'في Safari على الآيفون والآيباد' : 'من قائمة المتصفح'}</small></div></div>
      <ol class="install-steps">${steps.map(([icon, text]) => `<li><span>${icon}</span><p>${text}</p></li>`).join('')}</ol>
      <div class="install-actions">${btn('فهمت', 'dismiss-save', '', 'primary')}</div>`, 'خطوات التثبيت');
  }
  if (!saving.hint) return '';
  return installSheet(`<div class="install-head">${installIcon(72)}<div><h3>فاميلي نيتو</h3><small>تطبيق إدارة إنترنت العائلة</small></div></div>
    <ul class="install-perks"><li>${installSvg.check}يفتح من الشاشة الرئيسية بضغطة</li><li>${installSvg.check}شاشة كاملة بدون شريط المتصفح</li><li>${installSvg.check}تحكم سريع بإنترنت الأبناء</li></ul>
    <div class="install-actions">${btn('تثبيت التطبيق', 'save-page', '', 'primary')}${btn('لاحقًا', 'dismiss-save')}</div>`, 'تثبيت التطبيق');
}

const FING_REASONS = {
  connection: { short: 'فعّل Local API', long: 'لا يرد Fing على المنفذ 49090. فعّل Local API من إعدادات Fing (Agent Settings).' },
  timeout: { short: 'لا يرد', long: 'Fing لم يرد خلال 8 ثوانٍ. أعد تشغيل Fing ثم انتظر دقيقة.' },
  format: { short: 'رد غير متوقع', long: 'رد Fing بصيغة غير متوقعة. حدّث Fing إلى آخر إصدار.' },
  key: { short: 'احفظ المفتاح', long: 'تعذرت قراءة المفتاح المحفوظ. الصق مفتاح Fing واحفظه من جديد.' },
  address: { short: 'عنوان غير محلي', long: 'رد على المنفذ برنامج غير Fing على هذا الكمبيوتر.' },
};

// نافذة «حالة الربط»: كل مؤشر في الأعلى يفتح تفاصيله وأزراره في مكان واحد ثابت.
let statusPanel = null;
const STATUS_ITEMS = [['assistant', '🆘 المساعد الذكي'], ['sec-router', 'الراوتر'], ['fing-setup', 'Fing'], ['fingerbank-setup', 'Fingerbank'], ['sec-dns', 'فلترة DNS'], ['sec-health', 'التشغيل الدائم']];
function forceOpen(html) {
  return html.replace(/<details class="sharepanel" id="(fing-setup|fingerbank-setup)"(?: open)?>/, '<details class="sharepanel" id="$1" open>');
}
function routerStatusView() {
  const link = state.network || {};
  const model = link.router?.model || link.name || 'الراوتر';
  const status = link.ready ? 'متصل ويعمل.' : link.configured ? 'غير متصل الآن — يحاول FamilyNito إعادة الاتصال تلقائيًا كل 10 ثوانٍ.' : 'لم يُربط بعد.';
  return (link.ready ? '' : routerSetupWizard(link)) + (link.ready ? '' : diagnosisCard()) + card(`<h3>📶 ${esc(model)}</h3><p class="${link.ready ? 'on' : 'warn'}"><b>${esc(status)}</b></p>
    ${link.status ? `<p><small>${esc(link.status)}</small></p>` : ''}
    <div class="tools">${btn('إعادة الاتصال الآن', 'network-refresh', '', 'primary')}${btn('صفحة الربط الكاملة', 'status-goto', '7')}</div>`)
    + (link.ready ? routerSetupWizard(link) + diagnosisCard() : '') + wifiSettingsView();
}
function statusCenterView() {
  const views = { 'sec-router': routerStatusView, 'fing-setup': () => card(forceOpen(fingSetupView()) || '<p>إعداد Fing متاح من كمبيوتر البيت.</p>'),
    'fingerbank-setup': () => card(forceOpen(fingerbankSetupView()) || '<p>إعداد Fingerbank متاح من كمبيوتر البيت.</p>'),
    'sec-dns': () => hotspotFilterView(state.network?.windowsFilter), 'sec-health': () => healthCard() || card('<p>الفحص متاح من كمبيوتر البيت.</p>'),
    assistant: assistantCard };
  const body = (views[statusPanel] || views['sec-router'])();
  const name = STATUS_ITEMS.find(([id]) => id === statusPanel)?.[1] || 'الراوتر';
  return `<div class="status-center"><div class="status-center-head"><h3>${esc(name)}</h3>${btn('✕ إغلاق', 'status-close')}</div>${body}</div>`;
}

function connectionStrip() {
  const link = state?.network;
  if (!link || !isOwner()) return '';
  const model = link.router?.model || link.name || 'الراوتر';
  const router = link.ready ? ['on', 'متصل'] : link.configured ? ['warn', 'غير متصل'] : ['off', 'غير مربوط'];
  const fingState = state.fingLink?.status || (state.fingConfigured ? 'checking' : 'notConfigured');
  let fing = { ready: ['on', 'متصل ومربوط'], checking: ['off', 'جارٍ الفحص'], rejected: ['bad', 'المفتاح مرفوض'],
    unavailable: ['warn', 'غير متصل — شغّل Fing'], notConfigured: ['off', 'غير مربوط'] }[fingState] || ['off', 'غير مؤكد'];
  const go = phoneViewport() ? 'mobile-section' : 'tab';
  const pill = (name, [cls, label], target, title, anchor = '') => `<button type="button" class="link-pill link-${cls}" data-act="${go === 'tab' ? 'status-open' : go}" data-value="${go === 'tab' ? anchor : target}"${go === 'tab' && statusPanel === anchor ? ' aria-current="true"' : ''} title="${esc(title)}"><i aria-hidden="true"></i><span class="link-name" dir="auto">${esc(name)}</span><b>${esc(label)}</b></button>`;
  const showFing = state.canConfigureFing || state.fingConfigured;
  if (fingState === 'unavailable' && FING_REASONS[state.fingLink?.reason]) fing[1] = `غير متصل — ${FING_REASONS[state.fingLink.reason].short}`;
  const bank = fingerbankPill();
  return `<div class="connection-strip" role="status" aria-label="حالة الربط">${pill(model, router, 7, 'الربط والشبكات', 'sec-router')}${showFing ? pill('Fing', fing, 12, 'الأجهزة المتصلة', 'fing-setup') : ''}${showFing ? pill('Fingerbank', bank, 12, 'الأجهزة المتصلة', 'fingerbank-setup') : ''}${link.windowsFilter ? pill('فلترة DNS', filterPill(), 7, 'الربط والشبكات', 'sec-dns') : ''}${healthPill() ? pill('التشغيل الدائم', healthPill(), 7, 'الربط والشبكات', 'sec-health') : ''}${link.assistant ? helpPill() : ''}${updatePill()}</div>`;
}

function filterPill() {
  const filter = state.network?.windowsFilter;
  if (!filter) return ['off', 'غير متاحة'];
  if (filter.status === 'ready') return ['on', state.network?.dnsTakeover?.applied ? 'نشطة على كل البيت' : 'نشطة'];
  if (filter.status === 'error') return ['bad', 'خطأ'];
  if (filter.enabled || filter.status === 'waiting') return ['warn', 'تنتظر — راجع الحالة'];
  return ['off', 'متوقفة'];
}

function fingerbankPill() {
  const status = state.fingerbankLink?.status || (state.fingerbankConfigured ? 'checking' : 'notConfigured');
  return { ready: ['on', 'متصل ومربوط'], checking: ['off', 'جارٍ الفحص'], rejected: ['bad', 'المفتاح مرفوض'],
    limited: ['warn', 'تجاوز الحد — انتظر ساعة'], unavailable: ['warn', 'غير متصل — تحقق من الإنترنت'], notConfigured: ['off', 'غير مربوط'] }[status] || ['off', 'غير مؤكد'];
}

function connectedDevicesView() {
  if (!isOwner()) return empty('هذا القسم لولي الأمر.');
  const identify = state.canIdentifyThisDevice ? btn('تعرّف على هذا الجهاز', 'router-identify-device') : '';
  const tools = `<div class="tools search-tools"><label>بحث <input id="router-inventory-search" type="search" maxlength="100" autocomplete="off" placeholder="اسم الجهاز أو النوع أو عنوان MAC" value="${esc(inventorySearch)}"></label>${btn('تحديث القائمة', 'network-refresh', '', 'primary')}${btn('فحص أنواع الأجهزة', 'router-detect-types')}${identify}</div>`;
  const dhcp = state.dhcpWatch;
  const dhcpNote = dhcp ? `<p class="notice-dhcp link-${dhcp.status === 'ready' ? 'on' : 'warn'}"><b>بصمة الاتصال (DHCP): ${dhcp.status === 'ready' ? 'تعمل' : 'متوقفة'}</b>
    — تعرّف على ${esc(dhcp.known)} جهاز. الجهاز «غير المعروف» يُعرف تلقائيًا عند اتصاله القادم بالواي فاي؛ لتسريع ذلك أطفئ الواي فاي في الجوال وشغّله.</p>` : '';
  const waiting = state.network?.approval?.pending?.length || 0;
  const banner = waiting ? `<button type="button" class="approval-banner" data-act="jump" data-value="9|sec-approval">⏳ ${waiting} جهاز جديد ينتظر موافقتك — اضغط هنا</button>` : '';
  return card(`${banner}${tools}${routerDeviceLabelForm()}${routerDeviceReviewForm('connected')}<div id="router-device-results">${routerDeviceResults()}</div>
    <div class="device-tools-below">${fingSetupView()}${fingerbankSetupView()}${dhcpNote}</div>`);
}

function render() {
  const target = $('body');
  if (!target) return;
  const mobile = phoneViewport();
  const quick = mobile && isOwner() && ownerMobileView === 'quick';
  const share = $('share-header');
  if (share) share.hidden = mobile || !isOwner();
  const mode = currentMode();
  document.body.classList.toggle('night', mode === 'نوم');
  document.body.classList.toggle('mobile-layout', mobile);
  document.body.classList.toggle('mobile-quick', quick);
  document.body.dataset.mode = mode;
  const status = `<div id="notice" role="status"${notice ? '' : ' hidden'}>${esc(notice)}</div>`;
  if (!state) {
    $('nav').innerHTML = '';
    target.innerHTML = status;
    return;
  }
  const loginId = actor().role === 'delegate' && actor().loginId ? `<p>معرّف دخول التفويض <bdi>${esc(actor().loginId)}</bdi></p>` : '';
  const visible = visibleTabs();
  if (!visible.includes(tab)) tab = visible[0];
  syncInventoryHash(quick);
  const canSave = mobile && homeScreen?.isPhone();
  if (canSave) homeScreen.enter();
  const saving = canSave ? homeScreen.state() : null;
  const navigation = $('nav');
  const sectionsOffset = mobile ? navigation.querySelector?.('.mobile-nav-tabs')?.scrollLeft : undefined;
  navigation.innerHTML = mobile ? mobileNavigation(visible, quick, saving)
    : visible.map((i) => btn(tabs[i],'tab',i,tab === i ? 'active' : '')).join('');
  if (sectionsOffset !== undefined) {
    const sections = navigation.querySelector('.mobile-nav-tabs');
    if (sections) sections.scrollLeft = sectionsOffset;
  }
  const consent = state.eligibleConsent ? card(`<p>يمكنك الموافقة من هذا الحساب على تطبيق سياسات الإنترنت على أجهزتك المسندة إليك.</p>${btn('أوافق على سياسات أجهزتي','person-consent',actor().personId)}`) : '';
  const content = quick ? quickOwnerControl()
    : `${updateBanner()}<div class="section-head"><div><h2>${esc(statusPanel && !mobile && isOwner() ? 'حالة الربط' : tabs[tab])}</h2></div>${connectionStrip()}${!(statusPanel && !mobile && isOwner()) && (tab === 0 || isChild()) && !(tab === 10 && (mobile || isChild())) ? `<div class="family-mode"><span>وضع العائلة</span>${modeBar()}</div>` : ''}</div>${loginId}${consent}${statusPanel && !mobile && isOwner() ? statusCenterView() : views[tab]()}`;
  const kept = Array.from(target.querySelectorAll?.('details[data-keep][open]') || []).map((d) =>
    [d.dataset.keep, Array.from(d.querySelectorAll('input[id], select[id]')).map((x) => [x.id, x.value])]);
  // إعادة الرسم الدورية لا تحرّك الصفحة: نحفظ موضع التمرير (للنافذة وللقوائم القابلة للتمرير) ونعيده.
  const scrollY = globalThis.scrollY || 0;
  const scrolled = Array.from(target.querySelectorAll?.('.scroll, .mobile-nav-tabs') || []).map((node, index) => [index, node.scrollTop, node.scrollLeft]);
  target.innerHTML = mobile ? `${mobileSaveNotice(saving)}${status}${content}` : `${content}${status}`;
  if (!pendingJump && globalThis.scrollTo && Math.abs((globalThis.scrollY || 0) - scrollY) > 2) globalThis.scrollTo(0, scrollY);
  if (scrolled.length) {
    const nodes = target.querySelectorAll('.scroll, .mobile-nav-tabs');
    for (const [index, top, left] of scrolled) { if (nodes[index]) { nodes[index].scrollTop = top; nodes[index].scrollLeft = left; } }
  }
  for (const [key, values] of kept) {
    const open = target.querySelector?.(`details[data-keep="${CSS.escape(key)}"]`);
    if (!open) continue;
    open.open = true;
    for (const [id, value] of values) { const field = open.querySelector(`#${CSS.escape(id)}`); if (field) field.value = value; }
  }
  if (pendingJump) {
    // الانتقال إلى الجزء المعني من الصفحة وفتحه.
    const spot = target.querySelector?.(`#${CSS.escape(pendingJump)}`);
    pendingJump = null;
    if (spot) {
      if (spot.tagName === 'DETAILS') spot.open = true;
      spot.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      spot.classList?.add('jump-flash');
      setTimeout(() => spot.classList?.remove('jump-flash'), 1600);
    }
  }
  if (!quick && tab === 10 && mobilePage === 'share' && isOwner() && state.canConfigurePhone && !phoneSetupLoaded) {
    phoneSetupLoaded = true;
    void readPhoneSetup();
  }
}

let lastState = '';
let pendingJump = null;
let sessionEnded = false;
let requestPending = null;
let refreshController = null;
const retryIds = new Map();

// رسالة عائمة أسفل الشاشة: تظهر أينما كان المستخدم في الصفحة، لا في أعلى الصفحة فقط.
let toastTimer = null;
function showToast(message, kind = 'info') {
  if (!message || typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return;
  let toast = document.getElementById?.('toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast';
    toast.setAttribute('role', 'status');
    document.body.appendChild(toast);
  }
  toast.textContent = message;
  toast.className = `toast toast-${kind} show`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 7000);
}

function setNotice(message) {
  notice = message;
  const status = $('notice');
  if (status) {
    status.textContent = message;
    status.hidden = !message;
  }
  if (message && message !== 'جارٍ تنفيذ الإجراء…') showToast(message, /تعذر|لم |غير |لا /.test(message) ? 'warn' : 'info');
}

async function api(path, fields, signal) {
  const response = await fetch(path, {
    cache: 'no-store',
    credentials: 'same-origin',
    signal,
    ...(fields ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-FamilyNito': '1' },
      body: JSON.stringify(fields),
    } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (response.status === 401 && !['mfaRequired','invalidMfa','invalidPassword'].includes(result.code)) {
    sessionEnded = true;
    const query = new URLSearchParams(phoneEntry() ? 'view=mobile' : '');
    const find = new URLSearchParams(location.search || '').get('find');
    if (inventoryViewFromHash() && /^[a-f0-9]{2}[:-]?[a-f0-9]{2}$/i.test(find)) query.set('find', find);
    const route = query.size ? '/?' + query : '/';
    location.replace(route + (inventoryViewFromHash() ? location.hash : ''));
    return null;
  }
  if (!response.ok) {
    const error = new Error(result.error || 'تعذر إتمام العملية.');
    error.status = response.status;
    error.code = result.code;
    throw error;
  }
  return result;
}

// حقول تتغير كل بضع ثوانٍ دون أثر مرئي (أوقات الفحص والقراءة): لا تستدعي إعادة رسم الصفحة.
const VOLATILE_KEYS = new Set(['clock', 'checkedAt', 'observedAt', 'inventoryCapturedAt', 'capturedAt', 'reportedAt', 'lastSeenAt', 'updatedAt', 'at']);
function stableSerialize(value) {
  return JSON.stringify(value, (key, item) => (VOLATILE_KEYS.has(key) ? undefined : item));
}

function updateState(next) {
  if (!next?.actor?.role) throw new Error('لم تصل بيانات الجلسة.');
  const serialized = stableSerialize(next);
  if (lastState === serialized) { state = next; return false; }
  if (!state && (phoneEntry() || phoneViewport() || next.actor.role === 'child')) {
    tab = phoneViewport() && next.actor.role === 'owner' && ownerMobileView === 'detail' ? 0 : 10;
  }
  if (!state && next.actor.role === 'owner') {
    const remembered = inventoryViewFromHash();
    if (remembered) {
      if (phoneViewport()) ownerMobileView = 'detail';
      openRouterInventory(remembered);
    }
  }
  if (inventoryReviewDraft && (next.actor.role !== 'owner' || next.deviceInventory?.router !== inventoryReviewDraft.binding)) {
    discardRouterDeviceReview();
  }
  if (hotspotRuleDraft && (next.actor.role !== 'owner' || !next.network?.windowsFilter?.canConfigure)) hotspotRuleDraft = null;
  lastState = serialized;
  state = next;
  return true;
}

function phoneEntry() {
  return location.hash === '#phone-pairing' || new URLSearchParams(location.search).get('view') === 'mobile';
}

function phoneViewport() {
  return Boolean(phoneMedia?.matches);
}

async function refresh() {
  if (requestPending || busy || sessionEnded || document.hidden) return;
  if (state && !$('router-device-results') && document.activeElement?.matches('input, select, textarea')) return;
  refreshController = new AbortController();
  requestPending = api('/api/state', undefined, refreshController.signal);
  try {
    const result = await requestPending;
    if (result && !busy) {
      const reconnected = !portalOnline;
      portalOnline = true;
      const changed = updateState(result.state);
      const firstRead = !pageReady;
      pageReady = true;
      if (firstRead || reconnected) setNotice('');
      if (firstRead) announceCompletedUpdate();
      if ((firstRead || reconnected || changed) && !updateRouterDevices()) {
        render();
      }
    }
  } catch (error) {
    if (error.name !== 'AbortError') {
      const needsBanner = portalOnline && isChild();
      portalOnline = false;
      setNotice('تعذر الاتصال بخدمة فاميلي نيتو. جارٍ إعادة المحاولة.');
      if (needsBanner) render();
      else updateRouterDevices();
    }
  } finally {
    requestPending = null;
    refreshController = null;
  }
}

function controlMessage(result, target, policy) {
  const verb = policy === 2 ? 'القطع' : 'التشغيل';
  if (result.waiting && !result.queued) return `حُفظ قرار ${verb}. ${result.waiting === 1 ? 'الجهاز غير متصل بالشبكة الآن وسيُنفَّذ عليه تلقائيًا عند اتصاله.' : `${result.waiting} أجهزة غير متصلة الآن وسيُنفَّذ عليها تلقائيًا عند اتصالها.`}`;
  if (!result.enforcement?.connected) return 'حُفظت السياسة. تعذر الاتصال بالراوتر لتأكيد التنفيذ.';
  const rows = scope(target).filter((d) => !d.protected);
  const limited = (d) => policy === 2 && result.enforcement.content && d.state === 1 && d.contentStatus === 'applied';
  const confirmed = rows.filter((d) => (d.state === policy || limited(d)) && checkDeviceState(d).confirmed).length;
  if (!confirmed) return 'حُفظت السياسة. لم يؤكد الراوتر تغيّر حالة الجهاز المستهدف.';
  if (confirmed < rows.length || result.enforcement.failed) {
    return `أكد الراوتر حالة ${confirmed} من ${rows.length} جهاز.${result.waiting ? ` ${result.waiting === 1 ? 'جهاز واحد غير متصل الآن وسيُنفَّذ عليه عند اتصاله.' : `${result.waiting} أجهزة غير متصلة وسيُنفَّذ عليها عند اتصالها.`}` : ' راجع حالة بقية الأجهزة.'}`;
  }
  if (rows.some(limited)) return 'أكد الراوتر تقييد الإنترنت مع إبقاء النطاقات الضرورية المسموح بها.';
  return policy === 2 ? 'أكد الراوتر إيقاف الإنترنت للأجهزة المستهدفة.' : 'أكد الراوتر إتاحة الإنترنت للأجهزة المستهدفة.';
}

function actionMessage(action, fields, result) {
  if (action === 'device.wifiAlert') return fields.enabled ? 'حُفظ تفضيل التنبيه. يبدأ الرصد عند توفر قراءات الواي فاي من الموصل.' : 'أُوقف تنبيه غياب الواي فاي لهذا الجهاز.';
  if (action === 'wifi.events.clear') return 'حُذفت تنبيهات غياب الواي فاي.';
  if (action === 'assistant.check') return result?.assistant?.ready === true ? 'المساعد جاهز على الخادم.' : result?.assistant?.ready === false ? 'المساعد غير مفعّل على الخادم بعد.' : (result?.assistant?.probeError || 'تعذر فحص جاهزية المساعد.');
  if (action === 'system.update.check') return result?.update?.available ? `يتوفر الإصدار ${result.update.latest}. اضغط «تحديث الآن» لتثبيته.` : 'لديك أحدث إصدار.';
  if (action === 'system.update.apply') return result?.update?.message || 'جارٍ تثبيت التحديث…';
  if (action === 'network.knowledge.update') return `قاعدة الراوترات محدّثة (الإصدار ${result?.knowledge?.version || 0}).`;
  if (action === 'network.fingerbank.save') return 'حُفظ مفتاح Fingerbank. اضغط «فحص أنواع الأجهزة» لاستخدامه.';
  if (action === 'network.fingerbank.remove') return 'أُزيل مفتاح Fingerbank.';
  if (action === 'network.fing.stabilize') return 'ظهرت رسالة ويندوز على الكمبيوتر: اضغط «نعم»، وستظهر رسالة «تم» عند الانتهاء.';
  if (action === 'network.wifi.read') return 'قُرئت إعدادات الواي فاي من الراوتر.';
  if (action === 'network.wifi.update') return 'طبّق الراوتر إعدادات الواي فاي وتأكد البرنامج منها. أعد توصيل الأجهزة إذا غيّرت الاسم أو كلمة المرور أو أخفيت الشبكة.';
  if (result.enforcement?.review) return 'حُفظ التغيير. راجع السياسات واستأنف تنفيذها من الإعدادات.';
  if (action === 'person.remove') return 'حُذف الفرد، ونُقلت أجهزته عند الحاجة، وحُفظ سجل طلبات السماح.';
  if (action === 'security.mfa.confirm') return 'فُعّلت المصادقة بخطوتين. احفظ رموز الاستعادة.';
  if (action === 'security.mfa.disable') return 'أُوقفت المصادقة بخطوتين.';
  if (action === 'security.recovery.codes') return 'أُنشئت رموز استعادة جديدة.';
  if (action === 'policy.setState') return controlMessage(result, fields.target, fields.state);
  if (action === 'device.block') return controlMessage(result, fields.target, 2);
  if (action === 'request.decide') {
    if (result.stale) return 'أُلغي الطلب بسبب تغيّر إسناد الجهاز.';
    return fields.approve ? 'حُفظ قرار الموافقة. تعرض بطاقة الجهاز حالته التي أكدها الراوتر.' : 'حُفظ قرار رفض الطلب.';
  }
  if (action === 'network.refresh') return state.network?.status || 'تعذر تحديد حالة الربط.';
  if (action === 'network.inspect' || action === 'network.verifyRouter') return '';
  if (action === 'network.connectRouter') return 'اتصل فاميلي نيتو بالراوتر. اضغط «عرض الأجهزة» لفتح القائمة.';
  if (action === 'network.configureWindowsFilter' || action === 'network.refreshWindowsFilter') return state.network?.windowsFilter?.message || '';
  if (action === 'network.deviceLabel') return 'حُفظ اسم الجهاز ونوعه في القائمة.';
  if (action === 'network.deviceReview') return fields.decision === 'approved'
    ? 'سُجّل اعتماد الجهاز داخل FamilyNito.' : 'سُجّل رفض الجهاز داخل FamilyNito.';
  if (action === 'network.detectDeviceTypes') return `النوع معروف لـ${result.identifiedCount} من أصل ${result.deviceCount} جهازًا في القائمة.`;
  if (action === 'network.identifyDevice') return `طابق فاميلي نيتو هذا الجهاز وحفظ النوع المقترح (${result.identifiedType}).`;
  if (action === 'network.fing.save') return 'حُفظ مفتاح Fing. اضغط «فحص أنواع الأجهزة» لتجربة الاتصال.';
  if (action === 'network.fing.remove') return 'حُذف مفتاح Fing.';
  if (action === 'rule.save') return state.network?.capabilities?.siteFiltering
    ? 'حُفظت القاعدة. تظهر حالة التنفيذ في بطاقة الجهاز وقت سريانها.'
    : state.network?.windowsFilter?.enabled
      ? 'حُفظت القاعدة وتُطبَّق عبر فلترة DNS على كل جهاز يمر بالفلترة (إن لم تعمل على جهاز، أعد اتصاله بالواي فاي).'
      : 'حُفظت القاعدة، لكنها لن تعمل حتى تشغّل «فلترة DNS» من صفحة الربط والشبكات؛ الراوتر الحالي لا يفلتر المواقع.';
  if (action === 'mode.set') {
    if (!result.actionable && !result.contentConfigured) return 'حُفظ الوضع. أضف نطاقات الخدمات التي تريد السماح بها.';
    if (!result.actionable && !state.network?.capabilities?.siteFiltering) return 'حُفظ الوضع. يحتاج التنفيذ إلى موصل يدعم فلترة المحتوى.';
    if (result.enforcement && !result.enforcement.connected) return 'حُفظ الوضع. تعذر الاتصال بالراوتر لتأكيد التنفيذ.';
    if (result.enforcement?.failed) return 'حُفظ الوضع. راجع حالة التنفيذ في بطاقات الأجهزة.';
    return '';
  }
  if (action === 'system.health.fix') return 'تم تشغيل الإصلاح. إذا ظهرت رسالة ويندوز اضغط «نعم»، ثم اضغط «فحص من جديد».';
  if (action === 'system.health.check') return 'تم فحص إعدادات الكمبيوتر.';
  if (action === 'device.wake') return 'أُرسلت إشارة التشغيل. إذا كان الجهاز يدعم «التشغيل عبر الشبكة» سيعمل خلال ثوانٍ.';
  if (action === 'network.portal.configure') return 'enabled' in fields ? (fields.enabled ? 'فُعّلت بوابة التعريف.' : 'أُوقفت بوابة التعريف.') : 'حُفظت الشروط.';
  if (action === 'network.approval.configure') return 'enabled' in fields ? (fields.enabled ? 'فُعّلت موافقة المالك: الأجهزة الجديدة تنتظر موافقتك.' : 'أُوقفت موافقة المالك وأُعيد الإنترنت للأجهزة المنتظرة.') : 'حُفظ الإعداد.';
  if (action === 'network.approval.decide') return { approved: 'تمت الموافقة، وعاد الإنترنت للجهاز.', general: 'أصبح جهازًا عامًا للبيت: إنترنت دائمًا.', blocked: 'حُظر الجهاز من الإنترنت.' }[fields.decision];
  if (action === 'network.dnsTakeover') return fields.enabled ? 'تم: كل جهاز يتصل بالواي فاي يمر الآن على فلترة FamilyNito. الأجهزة المتصلة تنتقل عند اتصالها القادم.' : 'أُرجع الراوتر لوضعه الطبيعي.';
  if (action === 'person.quota') return fields.minutes ? `حُفظت الحصة اليومية: ${hoursText(fields.minutes)}. يُفصل الإنترنت تلقائيًا عند انتهائها.` : 'أُلغيت الحصة اليومية.';
  if (action === 'quota.extra') return 'أُضيفت 30 دقيقة لحصة اليوم.';
  if (action === 'schedule.save' && fields.from === SLEEP.from && fields.to === SLEEP.to && fields.kind === 'block') return 'فُعّل وضع النوم: يُفصل الإنترنت يوميًا من 10 مساءً حتى 6 صباحًا.';
  if (action === 'push.subscribe') return 'فُعّلت إشعارات FamilyNito على هذا المتصفح.';
  if (action === 'push.unsubscribe') return 'أُوقفت إشعارات FamilyNito على هذا المتصفح.';
  if (action === 'chat.send' || action === 'chat.urgent') return result.deliveredToServer ? 'استلمت خدمة فاميلي نيتو الرسالة.' : 'تعذر تأكيد استلام الرسالة.';
  if (action === 'pair.create' && fields.kind === 'owner') return '';
  if (result.invite) return 'أُنشئ رمز اقتران لمرة واحدة.';
  if (action === 'request.create') return 'حُفظ طلب السماح.';
  return result.enforcement && !result.enforcement.connected ? 'حُفظ التغيير. تعذر تأكيد حالة الراوتر.' : 'حُفظ التغيير.';
}

// يعرض سبب الفشل بجانب الزر الذي ضُغط، لا في أعلى الصفحة فقط.
function showInlineError(trigger, message, extraHtml = '') {
  if (!trigger || typeof trigger.closest !== 'function' || !trigger.isConnected) return;
  const host = trigger.closest('.tools, .rule-actions, .device, .card') || trigger.parentElement;
  host?.querySelectorAll('.inline-error').forEach((node) => node.remove());
  const note = document.createElement('div');
  note.className = 'inline-error warn';
  note.setAttribute('role', 'alert');
  note.innerHTML = `<p>${esc(message)}</p>${extraHtml}`;
  (trigger.closest('.tools, .rule-actions') || trigger).insertAdjacentElement('afterend', note);
}

// فرد بالغ لم يوافق بعد: نقترح تحويله إلى ابن حتى تُطبَّق القيود فورًا.
function personIdForTarget(target) {
  if (typeof target !== 'string') return null;
  if (target.startsWith('p')) return target.slice(1);
  if (target.startsWith('d')) return device(target.slice(1))?.p ?? null;
  return null;
}
function consentFixFor(fields) {
  if (!isOwner()) return '';
  const id = personIdForTarget(fields.target ?? fields.t);
  const members = id != null ? [person(id)].filter(Boolean) : people().filter((p) => p.adult && !p.consentedAt);
  if (!members.length) return '';
  return `<p><small>${members.length === 1 ? `«${esc(members[0].n)}» مسجّل كبالغ` : 'هؤلاء مسجّلون كبالغين'}، والبالغ لا تُطبَّق عليه القيود حتى يوافق من جهازه. إن كان ابنًا فحوّله الآن:</small></p>${members.map((m) => btn(`اعتبر ${esc(m.n)} ابنًا وطبّق القيود`, 'person-child', m.id, 'primary')).join('')}`;
}

async function perform(action, fields = {}, onSuccess) {
  if (busy || !state || sessionEnded) return;
  busy = true;
  const trigger = document.activeElement;
  const couldDisable = trigger instanceof HTMLButtonElement || trigger instanceof HTMLSelectElement;
  if (couldDisable) trigger.disabled = true;
  setNotice('جارٍ تنفيذ الإجراء…');
  try {
    refreshController?.abort();
    const scopePerson = actor().scope?.personId;
    const target = scopePerson && fields.target === 'all' ? `p${scopePerson}` : fields.target;
    const result = await api('/api/action', { action, ...fields, target });
    if (!result) return;
    updateState(result.state);
    onSuccess?.(result);
    notice = actionMessage(action, fields, result);
    showToast(notice, 'ok');
    if (['network.refresh','network.detectDeviceTypes','network.identifyDevice'].includes(action) && updateRouterDevices()) setNotice(notice);
    else render();
  } catch (error) {
    const message = error.status ? error.message : 'تعذر تأكيد العملية. تحقق من الاتصال وحاول مجددًا.';
    setNotice(message);
    showInlineError(trigger, message, error.code === 'consentRequired' ? consentFixFor(fields) : '');
    if (action === 'network.detectDeviceTypes') {
      routerTypeScan = { error: error.status ? error.message : 'تعذر الاتصال بخدمة فحص الأنواع.' };
      updateRouterDevices();
    }
    if (['request.decide', 'network.configureWindowsFilter'].includes(action) && error.status === 409) {
      const result = await api('/api/state').catch(() => null);
      if (result && updateState(result.state)) render();
    }
    if (trigger instanceof HTMLSelectElement && trigger.dataset.selectDevice) {
      trigger.value = String(device(trigger.dataset.selectDevice)?.state ?? '');
    }
    if (trigger instanceof HTMLSelectElement && trigger.dataset.reassign) {
      trigger.value = String(device(trigger.dataset.reassign)?.p ?? '');
    }
    if (trigger.matches?.('[data-setting]')) {
      trigger.checked = Boolean(state.settings?.[trigger.dataset.setting]);
    }
  } finally {
    if (couldDisable) trigger.disabled = false;
    busy = false;
  }
}

function discardRouterDeviceReview() {
  inventoryReviewDraft = null;
  $('router-device-review-editor')?.remove();
}

function openRouterDeviceReview(mac, preconnect) {
  const inventory = state.deviceInventory;
  const candidates = preconnect ? inventory?.reviewedUnseen : inventory?.devices;
  const entry = candidates?.find((device) => device.mac === mac);
  const canOpen = preconnect ? canRecordRouterReview(inventory) && (!mac || entry) : canReviewRouterDevice(inventory, entry);
  if (!canOpen) return setNotice('حدّث قائمة الراوتر قبل تسجيل المراجعة.');
  inventoryLabelMac = '';
  inventoryReviewDraft = {
    mac, binding: inventory.router, preconnect, enterMac: preconnect && !entry,
    name: entry?.review?.name || '', type: entry?.review?.type || '',
  };
  render();
  $(inventoryReviewDraft.enterMac ? 'router-device-review-mac' : 'router-device-review-name')?.focus();
}

function saveRouterDeviceReview(decision) {
  const draft = inventoryReviewDraft;
  if (!draft || !isOwner() || busy || sessionEnded || !['approved','rejected'].includes(decision)) return;
  const inventory = state.deviceInventory;
  if (inventory?.router !== draft.binding) {
    discardRouterDeviceReview();
    return setNotice('تغيّر الراوتر. اختر الجهاز من القائمة الحالية.');
  }
  const device = inventory.devices.find(({ mac }) => mac === draft.mac);
  if (!(draft.preconnect ? canRecordRouterReview(inventory) : canReviewRouterDevice(inventory, device))) {
    return setNotice('حدّث قائمة الراوتر وتحقق من اتصال الجهاز قبل المتابعة.');
  }
  const mac = (draft.enterMac ? value('router-device-review-mac') : draft.mac).trim().toLowerCase().replaceAll('-', ':');
  if (!/^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac) || mac === '00:00:00:00:00:00' || (parseInt(mac.slice(0, 2), 16) & 1)) {
    return setNotice('أدخل عنوان MAC صالحًا للجهاز.');
  }
  const name = value('router-device-review-name').trim();
  const type = value('router-device-review-type');
  if (!name || name.length > 80 || !types.includes(type)) return setNotice('أدخل اسم الجهاز واختر نوعه قبل تسجيل القرار.');
  return perform('network.deviceReview', {
    binding: draft.binding, mac, name, type, decision, ...(draft.preconnect ? { preconnect: true } : {}),
  }, discardRouterDeviceReview);
}

function scanRouterDeviceTypes() {
  if (!isOwner() || busy || sessionEnded) return;
  routerTypeScan = { pending: true };
  updateRouterDevices();
  return perform('network.detectDeviceTypes', {}, (result) => { routerTypeScan = result; });
}

function configureFing(remove = false) {
  if (!isOwner() || !state.canConfigureFing || busy || sessionEnded || (remove && !state.fingConfigured)) return;
  const input = $('fing-api-key');
  const apiKey = (input?.value ?? '').trim();
  if (input) input.value = '';
  if (!remove && (apiKey.length < 8 || apiKey.length > 64 || /[\s\p{C}]/u.test(apiKey))) {
    return setNotice('أدخل مفتاح Fing من 8 إلى 64 حرفًا بدون مسافات.');
  }
  return perform(remove ? 'network.fing.remove' : 'network.fing.save', remove ? {} : { apiKey }, () => {
    routerTypeScan = null;
  });
}

function clearRouterVerification() {
  routerVerification = null;
  $('router-verification-success')?.remove();
}

function inspectRouter() {
  if (!isOwner() || !state.network?.canInspect || busy) return;
  const manual = routerInput.method === 'manual';
  const address = manual ? value('router-inspect-address').trim() : '';
  const model = manual ? value('router-inspect-model').trim() : '';
  if (manual && !privateRouterAddress(address)) return setNotice('أدخل عنوان IPv4 محليًا مثل 192.168.3.1.');
  if (!manual) autoRouterAttempted = true;
  routerInput.address = manual ? address : routerInput.address;
  routerInput.model = manual ? model : routerInput.model;
  clearRouterVerification();
  return perform('network.inspect', { address, model }, (result) => { routerInspection = result.inspection; });
}

function verifyRouterLogin() {
  const connect = state.network?.canConnectRouter;
  if (!isOwner() || !state.network?.canInspect || (!state.network.canVerifyRouter && !connect) || busy || sessionEnded) return;
  const target = routerVerificationTarget(routerInspection);
  if (!target) return;
  const username = value('router-login-name').trim();
  const passwordInput = $('router-login-password');
  const password = passwordInput?.value ?? '';
  if (passwordInput) passwordInput.value = '';
  clearRouterVerification();
  if (!username || username.length > 64 || !password || password.length > 256) {
    return setNotice('أدخل اسم مستخدم الراوتر وكلمة مرور الإدارة.');
  }
  return perform(connect ? 'network.connectRouter' : 'network.verifyRouter', { ...target, username, password }, (result) => {
    routerVerification = result.verification;
  });
}

function securityCredentials() {
  const password = value('security-password');
  const factor = value('security-factor').trim();
  if ($('security-password')) $('security-password').value = '';
  if ($('security-factor')) $('security-factor').value = '';
  return { password, factor };
}

async function backupAction(restore) {
  if (busy || !isOwner() || sessionEnded) return;
  const passphrase = value('backup-passphrase');
  if (passphrase.length < 16) return setNotice('أدخل عبارة مرور النسخة الاحتياطية. الحد الأدنى 16 حرفًا.');
  const file = restore ? $('backup-file')?.files?.[0] : null;
  if (restore && (!file || file.size > 8 * 1024 * 1024)) return setNotice('اختر ملف نسخة احتياطية بحجم لا يتجاوز 8 ميجابايت.');
  if (restore && !confirm('استعادة النسخة تستبدل بيانات الأسرة الحالية وتلغي الاقترانات والتفويضات السابقة. هل تريد المتابعة؟')) return;
  const credentials = securityCredentials();
  $('backup-passphrase').value = '';
  busy = true;
  refreshController?.abort();
  setNotice(restore ? 'جارٍ التحقق من النسخة واستعادتها…' : 'جارٍ تشفير النسخة الاحتياطية…');
  try {
    const fields = { ...credentials, passphrase };
    if (restore) {
      const data = new Uint8Array(await file.arrayBuffer());
      let binary = '';
      for (let offset = 0; offset < data.length; offset += 16384) {
        binary += String.fromCharCode(...data.subarray(offset, offset + 16384));
      }
      fields.file = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
      const result = await api('/api/backup/restore', fields);
      if (!result) return;
      updateState(result.state);
      notice = 'استُعيدت البيانات. راجع سياسات الأجهزة قبل استئناف التنفيذ.';
      render();
    } else {
      const response = await fetch('/api/backup/save', {
        method: 'POST', cache: 'no-store', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-FamilyNito': '1' }, body: JSON.stringify(fields),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        if (response.status === 401 && !result.code) return location.replace('/');
        throw new Error(result.error || 'تعذر إنشاء النسخة الاحتياطية.');
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'FamilyNito-backup.fnv8';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('أُنشئت النسخة المشفّرة. احتفظ بعبارة مرورها في مكان آمن.');
    }
  } catch (error) {
    setNotice(error.message || 'تعذر التعامل مع النسخة الاحتياطية.');
  } finally { busy = false; }
}

function withRetryId(action, fields) {
  const signature = JSON.stringify([action, fields]);
  if (!retryIds.has(signature)) retryIds.set(signature, clientId());
  return perform(action, { ...fields, clientId: retryIds.get(signature) }, () => retryIds.delete(signature));
}

function changeScope(key, target) {
  if (key === 'dash') dashScope = target;
  if (key === 'manage') manageScope = target;
  if (key === 'schedule') { scheduleScope = target; scheduleView = 'allow'; }
  if (key === 'filter') filterScope = target;
  if (key === 'mobile') mobileScope = target;
  if (key === 'mode') modeScope = target;
  if (key === 'quick' && isOwner()) quickScope = target;
  render();
}

function setDevicePolicy(target, policy) {
  if (policy === 1 || policy === 3) {
    if (!fullAccess()) {
      setNotice('يحتاج الحجب الجزئي أو الزمني صلاحية إدارة السياسات.');
      render();
      return;
    }
    if (policy === 1) {
      filterScope = target;
      tab = 4;
    } else {
      scheduleScope = target;
      scheduleView = 'allow';
      tab = 3;
    }
    render();
    return;
  }
  if (!target.startsWith('d') && !confirm(`${policy === 2 ? 'إيقاف الإنترنت' : 'تشغيل الإنترنت'} — ${scopeName(target)}؟`)) {
    render();
    return;
  }
  return perform('policy.setState', { target, state: policy });
}

function saveSchedule(phone) {
  const [target, day, from, to] = phone
    ? [mobileScope, value('phoneDay'), value('phoneFrom'), value('phoneTo')]
    : [scheduleScope, value('day'), value('from'), value('to')];
  return perform('schedule.save', { target, day, from, to, kind: 'allow' });
}

// بعد الحفظ أو الإلغاء تُطوى بطاقة التطبيق حتى تبقى القائمة مرتبة.
function closeRuleEditor(index) {
  document.querySelectorAll?.(`details[data-keep="rule-${index}"]`).forEach((node) => { node.open = false; });
}

function removeRule(target, category, onSuccess) {
  const rule = (state.rules || []).find((r) => r.t === target && r.c === category);
  if (rule) return perform('rule.remove', { id: rule.id }, onSuccess);
  setNotice('لا توجد قاعدة محفوظة لهذا الاختيار.');
}

function chooseMode(mode) {
  const target = tab === 5 ? modeScope : tab === 10 ? mobileScope : 'all';
  const duration = mode === 'عادي' ? null : Number(value('mode-duration') || modeDuration);
  if (duration !== null && (!Number.isInteger(duration) || duration < 1 || duration > 1440)) {
    setNotice('حدد مدة بين دقيقة و1440 دقيقة.');
    return;
  }
  return perform('mode.set', { mode, target, duration });
}

async function copyMobileUrl() {
  const address = mobileAddress();
  if (!address) return;
  try {
    await navigator.clipboard.writeText(address);
    setNotice('تم نسخ رابط الجوال.');
  } catch {
    const input = $('mobile-url');
    input.focus();
    input.select();
    setNotice('انسخ الرابط المحدد.');
  }
}

async function readPhoneSetup(fields) {
  if (!isOwner() || !state.canConfigurePhone || phoneSetupPending || sessionEnded) return;
  phoneSetupPending = true;
  if (fields) {
    phoneSetup = { mode: fields.mode, status: 'running', message: 'جارٍ إعداد ربط الجوال…' };
    render();
  }
  const wasRunning = phoneSetup?.status === 'running';
  try {
    phoneSetup = (await api('/api/phone-setup', fields))?.setup ?? null;
    if (wasRunning && ['done', 'warning'].includes(phoneSetup?.status)) {
      refreshController?.abort();
      const latest = await api('/api/state').catch(() => null);
      if (latest) updateState(latest.state);
    }
  } catch (error) {
    if (wasRunning && !error.status) {
      phoneSetup = { ...phoneSetup, message: 'تعذر قراءة حالة الربط مؤقتًا. جارٍ إعادة المحاولة…' };
    } else {
      phoneSetup = { status: 'error', message: error.status ? error.message : 'تعذر الاتصال بخدمة إعداد الجوال. حاول مرة أخرى.' };
    }
  } finally {
    phoneSetupPending = false;
    if (tab === 10 && mobilePage === 'share' && !sessionEnded) render();
    if (phoneSetup?.status === 'running' && !sessionEnded) setTimeout(readPhoneSetup, 1500);
  }
}

function pushKey(value) {
  const address = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(address.padEnd(Math.ceil(address.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
}

async function managePush(enable) {
  if (pushBusy || !state.pushPublicKey) return;
  pushBusy = true;
  try {
    let registration;
    if (enable) {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return setNotice('اسمح بإشعارات الموقع من إعدادات المتصفح.');
      registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    } else registration = await navigator.serviceWorker.getRegistration('/');
    if (!registration) return setNotice('لا يوجد اشتراك إشعارات على هذا المتصفح.');
    const existing = await registration.pushManager.getSubscription();
    if (!enable) {
      if (!existing) return setNotice('لا يوجد اشتراك إشعارات على هذا المتصفح.');
      let removed = false;
      await perform('push.unsubscribe', { endpoint: existing.endpoint }, () => { removed = true; });
      if (removed) await existing.unsubscribe().catch(() => {});
      return;
    }
    if (!registration.active) await Promise.race([navigator.serviceWorker.ready, new Promise((resolve) => setTimeout(resolve, 4000))]);
    const subscription = existing || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushKey(state.pushPublicKey) });
    let saved = false;
    await perform('push.subscribe', { subscription: subscription.toJSON() }, () => { saved = true; });
    if (!saved && !existing) await subscription.unsubscribe().catch(() => {});
  } catch {
    setNotice('تعذر ضبط إشعارات المتصفح.');
  } finally {
    pushBusy = false;
  }
}

function withClientId(action, fields) {
  const identity = JSON.stringify([action, fields]);
  let id = retryIds.get(identity);
  if (!id) {
    if (retryIds.size >= 32) retryIds.delete(retryIds.keys().next().value);
    id = clientId();
    retryIds.set(identity, id);
  }
  return perform(action, { ...fields, clientId: id }, () => retryIds.delete(identity));
}

function editHotspotRule(mac) {
  const filter = state.network?.windowsFilter;
  if (!isOwner() || !filter?.canConfigure) return;
  const rule = filter.rules?.find((item) => item.mac === mac);
  if (mac && !rule) return;
  hotspotRuleDraft = { originalMac: mac, mac, services: [...(rule?.services || [])], domains: (rule?.domains || []).join('\n'),
    rulesVersion: filter.rulesVersion };
  render();
  ($('hotspot-rule-device') || $('hotspot-rule-domains'))?.focus();
}

function saveHotspotRule() {
  const filter = state.network?.windowsFilter;
  if (!isOwner() || !filter?.canConfigure || !hotspotRuleDraft) return;
  const { originalMac, mac, services, domains: domainText, rulesVersion } = hotspotRuleDraft;
  const rules = filter.rules || [];
  if (rulesVersion !== filter.rulesVersion) {
    return setNotice('تغيّرت قواعد الحجب. أغلق التعديل وافتحه مرة ثانية لقراءة القائمة الحالية.');
  }
  if (originalMac && !rules.some((item) => item.mac === originalMac)) {
    hotspotRuleDraft = null;
    render();
    return setNotice('لم تعد القاعدة موجودة. أضف قاعدة جديدة للجهاز.');
  }
  if (!originalMac && (!filter.devices?.some((client) => client.mac === mac) || rules.some((item) => item.mac === mac))) {
    return setNotice('اختر جهازًا ظاهرًا في الشبكة بلا قاعدة حجب.');
  }
  const domains = [...new Set(domainText.split(/[\s,،]+/u).filter(Boolean).map((domain) => domain.toLowerCase()))];
  if (!services.length && !domains.length) return setNotice('اختر تطبيقًا واحدًا على الأقل أو أدخل نطاقًا للحجب.');
  const next = [...rules.filter((item) => item.mac !== mac), { mac, services, domains }];
  return writeHotspotRules(filter, next, () => { hotspotRuleDraft = null; });
}

function removeHotspotRule(mac) {
  const filter = state.network?.windowsFilter;
  if (!isOwner() || !filter?.canConfigure || !filter.rules?.some((item) => item.mac === mac)) return;
  return writeHotspotRules(filter, filter.rules.filter((item) => item.mac !== mac));
}

function writeHotspotRules(filter, rules, onSuccess) {
  return perform('network.configureWindowsFilter', { enabled: filter.enabled, rulesVersion: filter.rulesVersion,
    rules: rules.map(({ mac, services, domains }) => ({ mac, services, domains })) }, onSuccess);
}

function handleAction(action, selected) {
  const id = Number(selected);
  switch (action) {
    case 'wizard-hide':
      wizardHidden = true;
      try { globalThis.localStorage?.setItem(wizardKey, '1'); } catch {}
      setNotice('أُخفي المعالج. تجده دائمًا في «الإعدادات والحماية».');
      break;
    case 'mobile-sections': mobileSectionsOpen = !mobileSectionsOpen; break;
    case 'update-notes': updateNotesOpen = !updateNotesOpen; break;
    case 'update-toggle': updateOpen = !updateOpen; break;
    case 'status-open':
      if (!isOwner()) return;
      if (selected === 'sec-update') { statusPanel = null; tab = 9; globalThis.scrollTo?.(0, 0); break; }
      statusPanel = STATUS_ITEMS.some(([key]) => key === selected) ? selected : 'sec-router';
      globalThis.scrollTo?.(0, 0);
      break;
    case 'status-close':
      statusPanel = null;
      break;
    case 'rw-detect': if (routerWizard.step === 'unsupported') routerWizard.step = 1; return routerWizardDetect();
    case 'rw-info': return routerWizardInfo();
    case 'rw-info-hide': routerWizard.info = null; break;
    case 'router-diagnose': return runRouterDiagnosis();
    case 'assistant-ask': return askAssistant();
    case 'knowledge-update': return perform('network.knowledge.update');
    case 'dns-guide-step':
      if (!['reserve', 'router'].includes(selected)) return;
      dnsGuideDone[selected] = !dnsGuideDone[selected];
      saveDnsGuide();
      break;
    case 'dns-guide-open':
      statusPanel = isOwner() ? 'sec-dns' : null;
      globalThis.scrollTo?.(0, 0);
      break;
    case 'router-diagnose-copy':
      if (!routerDiagnosis) return;
      return (navigator.clipboard?.writeText(routerDiagnosis.report) || Promise.reject())
        .then(() => setNotice('نُسخ التقرير. يمكنك لصقه في رسالة.'), () => setNotice('تعذر النسخ تلقائيًا.'));
    case 'rw-open':
      routerWizard = { ...routerWizard, step: 1, password: '' };
      if (state.network?.ready) routerWizard.step = 'again';
      if (!(statusPanel === 'sec-router')) { statusPanel = null; tab = 7; }
      globalThis.scrollTo?.(0, 0);
      break;
    case 'rw-next1': return routerWizardNext1();
    case 'rw-next2': return routerWizardNext2();
    case 'rw-connect': return routerWizardConnect();
    case 'rw-back':
      routerWizard.password = '';
      routerWizard.step = routerWizard.step === 3 ? 2 : 1;
      break;
    case 'rw-copy-request': {
      const typed = routerWizard.typed || {};
      const text = ['طلب دعم راوتر — فاميلي نيتو', `الاسم كما كتبه المالك: ${typed.name || ''}`,
        `الشركة: ${(typed.brand || routerInspection?.brand)?.name || 'غير معروفة'}`, `الشركة حسب عنوان MAC: ${routerInspection?.vendor || 'غير معروفة'}`,
        `عنوان الراوتر: ${routerWizard.address || ''}`, ...(routerInspection?.evidence || []).map((line) => `• ${line}`)].join('\n');
      return (navigator.clipboard?.writeText(text) || Promise.reject())
        .then(() => setNotice('نُسخ طلب الدعم (بلا كلمات مرور). أرسله لصاحب البرنامج.'), () => setNotice('تعذر النسخ تلقائيًا.'));
    }
    case 'rw-restart':
      routerWizard = { step: 'again', model: '', address: '', username: 'admin', password: '', checked: null, detected: '' };
      break;
    case 'router-login-start':
      if (!isOwner()) return;
      routerInput.method = 'auto';
      return inspectRouter();
    case 'status-goto':
      statusPanel = null;
      tab = Number(selected);
      globalThis.scrollTo?.(0, 0);
      break;
    case 'jump': {
      const [where, anchor] = String(selected).split('|');
      const next = Number(where);
      if (!Number.isInteger(next) || !views[next]) return;
      if (next !== 9) { mfaSetup = null; recoveryCodes = []; }
      tab = next;
      pendingJump = anchor || null;
      break;
    }
    case 'tab':
      mobileSectionsOpen = false;
      statusPanel = null;
      if (id !== 9) { mfaSetup = null; recoveryCodes = []; }
      tab = id;
      if (phoneViewport()) globalThis.scrollTo?.(0, 0);
      break;
    case 'mobile-display':
      if (!isOwner() || !phoneViewport() || !['quick', 'detail'].includes(selected)) return;
      ownerMobileView = selected;
      try { globalThis.localStorage?.setItem(mobileViewKey, selected); } catch {}
      if (selected === 'detail') tab = 0;
      globalThis.scrollTo?.(0, 0);
      break;
    case 'mobile-section':
      if (!isOwner() || !phoneViewport() || !visibleTabs().includes(id)) return;
      ownerMobileView = 'detail';
      tab = id;
      globalThis.scrollTo?.(0, 0);
      break;
    case 'm-scope':
      if (typeof selected === 'string' && /^(?:all|p[\w-]{1,64})$/u.test(selected)) mScope = selected;
      break;
    case 'm-tab':
      if (['net', 'apps', 'devices'].includes(selected)) mTab = selected;
      break;
    case 'm-app': return mobileAppToggle(selected);
    case 'dns-takeover': {
      if (!isOwner()) return;
      const on = selected === 'on';
      if (!confirm(on ? 'تطبيق الفلترة على كل أجهزة البيت؟\nسيغيّر البرنامج إعداد DNS في الراوتر ليكون كمبيوتر FamilyNito، ويبقى الراوتر احتياطيًا.\nأبقِ هذا الكمبيوتر شغالًا.'
        : 'إرجاع الراوتر لوضعه الطبيعي؟\nستعود الأجهزة لاستخدام الراوتر مباشرة عند اتصالها القادم.')) return;
      return perform('network.dnsTakeover', { enabled: on });
    }
    case 'health-check':
      if (!isOwner()) return;
      return perform('system.health.check');
    case 'health-fix':
      if (!isOwner()) return;
      if (!confirm('سيظهر طلب إذن من ويندوز (نعم/لا). اضغط «نعم» ليضبط البرنامج إعدادات التشغيل الدائم.')) return;
      return perform('system.health.fix');
    case 'device-wake':
      if (!isOwner()) return;
      return perform('device.wake', { mac: selected });
    case 'portal-toggle':
      if (!isOwner()) return;
      if (selected === 'on' && !confirm('تفعيل بوابة التعريف؟\nالأجهزة غير المعروفة والجديدة لن يعمل عليها الإنترنت حتى توافق على شروطك وتعرّف نوعها.\nالأجهزة المسجلة للأبناء والأجهزة العامة لا تتأثر.')) return;
      return perform('network.portal.configure', { enabled: selected === 'on', terms: $('portal-terms')?.value });
    case 'portal-terms':
      if (!isOwner()) return;
      return perform('network.portal.configure', { terms: $('portal-terms')?.value || '' });
    case 'approval-toggle':
      if (!isOwner()) return;
      if (selected === 'on' && !confirm('تفعيل موافقة المالك؟\nالأجهزة الموجودة الآن تبقى متصلة، وأي جهاز جديد يُقطع عنه الإنترنت حتى توافق عليه.')) return;
      return perform('network.approval.configure', { enabled: selected === 'on' });
    case 'approval-decide': {
      if (!isOwner()) return;
      const [mac, decision] = String(selected).split('|');
      if (decision === 'blocked' && !confirm('حظر هذا الجهاز من الإنترنت؟')) return;
      return perform('network.approval.decide', { mac, decision });
    }
    case 'quota-extra':
      if (!isOwner()) return;
      return perform('quota.extra', { id, minutes: 30 });
    case 'sleep-on':
      if (!isOwner()) return;
      return perform('schedule.save', { target: `p${id}`, day: 'كل يوم', from: SLEEP.from, to: SLEEP.to, kind: 'block' });
    case 'sleep-off':
      if (!isOwner()) return;
      return perform('schedule.remove', { id });
    case 'quick-partial':
      if (!isOwner() || typeof selected !== 'string' || !/^(?:all|[pd][\w-]{1,64})$/u.test(selected)) return;
      if (phoneViewport() && /^(?:all|p)/u.test(selected)) { mScope = selected; mTab = 'apps'; break; }
      filterScope = selected;
      if (phoneViewport()) ownerMobileView = 'detail';
      tab = 4;
      globalThis.scrollTo?.(0, 0);
      break;
    case 'mobile-router-scan':
      if (!isOwner() || !phoneViewport() || !state.network?.ready || !portalOnline || busy || sessionEnded) return;
      ownerMobileView = 'detail';
      openRouterInventory('connected');
      render();
      $('router-device-results')?.scrollIntoView({ block: 'start' });
      return scanRouterDeviceTypes();
    case 'save-page': {
      if (!phoneViewport() || !homeScreen?.isPhone()) return;
      globalThis.scrollTo?.(0, 0);
      const wasSaved = homeScreen.state().saved;
      return homeScreen.save()?.then?.(() => { if (!wasSaved && homeScreen.state().saved) startInstallProgress(); });
    }
    case 'install-open':
      installPhase = null;
      setNotice('افتح «فاميلي نيتو» من الشاشة الرئيسية لجوالك.');
      if (/Android/i.test(globalThis.navigator?.userAgent || '')) try { globalThis.open?.('/?view=mobile', '_blank'); } catch {}
      break;
    case 'install-close': installPhase = null; break;
    case 'dismiss-save': return homeScreen?.dismiss();
    case 'open-share': tab = 10; mobilePage = 'share'; break;
    case 'scope': return changeScope(...selected.split(':'));
    case 'manage-view': manageView = selected; break;
    case 'inventory-view':
      if (!Object.hasOwn(inventoryTabs, selected)) return;
      inventoryView = selected;
      if (updateRouterDevices()) {
        syncInventoryHash(false);
        return;
      }
      break;
    case 'router-device-label':
      if (!isOwner() || !state.deviceInventory?.devices.some((device) => device.mac === selected)) return;
      discardRouterDeviceReview();
      inventoryLabelMac = selected;
      render();
      $('router-device-alias')?.focus();
      return;
    case 'router-device-label-save':
      if (!inventoryLabelMac) return;
      return perform('network.deviceLabel', { mac: inventoryLabelMac, alias: value('router-device-alias'),
        type: value('router-device-type') }, () => { inventoryLabelMac = ''; });
    case 'router-device-label-cancel': inventoryLabelMac = ''; break;
    case 'router-device-review': return openRouterDeviceReview(selected, false);
    case 'router-device-review-before': return openRouterDeviceReview(selected, true);
    case 'router-device-review-save': return saveRouterDeviceReview(selected);
    case 'router-device-review-cancel': discardRouterDeviceReview(); break;
    case 'router-detect-types': return scanRouterDeviceTypes();
    case 'router-identify-device': return perform('network.identifyDevice');
    case 'schedule-view': scheduleView = selected; break;
    case 'mobile-page': mobilePage = selected; break;
    case 'mobile-pane': mobilePane = selected; break;
    case 'clear-filters': Object.keys(filters).forEach((key) => { filters[key] = ''; }); break;
    case 'person-add': return perform('person.add', { n: value('pn').trim(), sex: value('ps'), adult: $('adult').checked }, () => { manageView = 'list'; });
    case 'assistant-check': return perform('assistant.check');
    case 'update-check': return perform('system.update.check');
    case 'update-apply': {
      const u = state.network?.update;
      if (!u?.available) return setNotice('لا يوجد تحديث متاح الآن.');
      if (!confirm(`تثبيت الإصدار ${u.latest} الآن؟\nسيُعاد تشغيل البرنامج خلال دقيقة تقريبًا، وتبقى إعداداتك كما هي.`)) return;
      return perform('system.update.apply', {}, () => { showToast(`بدأ تنزيل الإصدار ${u.latest}…`); watchUpdateInstall(); });
    }
    case 'person-child': return perform('person.setAdult', { id, adult: false });
    case 'person-adult': return perform('person.setAdult', { id, adult: true });
    case 'person-remove': {
      const member = person(id);
      if (!member) return;
      const assigned = scope('p' + id);
      const reassignTo = assigned.length ? numerical('delete-person-' + id) : undefined;
      if (assigned.length && !reassignTo) return setNotice('اختر الفرد الذي ستُنقل إليه الأجهزة أولًا.');
      const move = reassignTo ? ` ستُنقل أجهزته إلى ${pname(reassignTo)}.` : '';
      if (!confirm(`حذف ${member.n} ومحادثته العائلية؟${move} سيبقى سجل طلبات السماح.`)) return;
      return perform('person.remove', { id, reassignTo });
    }
    case 'device-add': {
      addDeviceError = '';
      const newPerson = value('dp') === 'new';
      if (!value('dn').trim()) addDeviceError = 'اكتب اسم الجهاز.';
      else if (!/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(value('dm').trim())) addDeviceError = 'عنوان MAC غير صحيح؛ صيغته مثل 26:8c:87:f0:2a:9e.';
      else if (!value('dp')) addDeviceError = 'اختر فرد العائلة الذي يملك هذا الجهاز، أو اختر «فرد جديد» واكتب اسمه.';
      else if (newPerson && !value('dpn').trim()) addDeviceError = 'اكتب اسم الفرد الجديد.';
      if (addDeviceError) { const keep = { dn: value('dn'), dm: value('dm'), dt: value('dt'), dp: value('dp'), dpn: $('dpn')?.value || '' }; render(); for (const [k, v] of Object.entries(keep)) if ($(k)) $(k).value = v; $('new-person')?.classList.toggle('hidden', keep.dp !== 'new'); $('dp')?.focus(); return; }
      const deviceFields = { n: value('dn').trim(), type: value('dt'), mac: value('dm').trim() };
      if (!newPerson) return perform('device.add', { ...deviceFields, p: numerical('dp') }, () => { manageView = 'list'; addDeviceError = ''; });
      return perform('person.add', { n: value('dpn').trim(), sex: value('dps'), adult: $('dpa').checked }, (result) => {
        if (result?.id) setTimeout(() => perform('device.add', { ...deviceFields, p: result.id }, () => { manageView = 'list'; addDeviceError = ''; }), 0);
      });
    }
    case 'show-detected-devices':
      if (!isOwner() || !state.network?.ready) return;
      openRouterInventory();
      break;
    case 'discovered-add': {
      const discovered = (state.discovered || []).find((d) => d.mac === selected);
      if (!discovered?.canControl || devices().some((device) => device.mac === selected)) return setNotice('هذا الجهاز غير متاح للإضافة من نتائج الراوتر.');
      // نموذج الإضافة يعيش في «إدارة الأجهزة والأبناء»: ننتقل إليه من أي صفحة (مثل «الأجهزة المتصلة»).
      manageView = 'add';
      tab = 2;
      statusPanel = null;
      render();
      const reported = state.deviceInventory?.devices.find((device) => device.mac === selected);
      if ($('dn')) $('dn').value = reported?.alias || discovered.name || '';
      if ($('dm')) $('dm').value = discovered.mac;
      const suggested = reported?.userType || reported?.type || discovered.type;
      if ($('dt')) $('dt').value = types.includes(suggested) ? suggested : 'أخرى';
      $('dp')?.focus();
      globalThis.scrollTo?.(0, 0);
      setNotice(`اكتمل تعبئة بيانات «${discovered.name || discovered.mac}». اختر فرد العائلة ثم اضغط «إضافة».`);
      return;
    }
    case 'allow': return setDevicePolicy(selected, 0);
    case 'pause': return setDevicePolicy(selected, 2);
    case 'time-preset': {
      const [fromId, toId, from, to] = String(selected).split('|');
      const fromInput = $(fromId), toInput = $(toId);
      if (!fromInput || !toInput) return;
      fromInput.value = from; toInput.value = to;
      refreshTimeRange(fromInput.closest?.('[data-time-range]'));
      return;
    }
    case 'inventory-type':
      inventoryTypeFilter = selected;
      updateRouterDevices();
      return;
    case 'schedule-save': return saveSchedule(false);
    case 'phone-schedule-save': return saveSchedule(true);
    case 'schedule-remove':
      if (!confirm('حذف هذه الفترة من الجدول؟')) return;
      return perform('schedule.remove', { id });
    case 'timed-block': {
      const daysToBlock = selected === 'custom' ? numerical('blockdays') : id;
      if (!Number.isInteger(daysToBlock) || daysToBlock < 1 || daysToBlock > 365) return setNotice('حدد مدة بين يوم و365 يومًا.');
      if (!confirm(`قطع الإنترنت لمدة ${daysToBlock} يوم — ${scopeName(scheduleScope)}؟`)) return;
      return perform('device.block', { target: scheduleScope, minutes: daysToBlock * 1440 });
    }
    case 'cancel-block': return perform('device.unblock', { id });
    case 'rule-save': return perform('rule.save', { target: filterScope, category: cats[id], mode: value('rk' + id), from: value('rf' + id), to: value('rt' + id), day: value('rd' + id) }, () => closeRuleEditor(id));
    case 'rule-remove': return removeRule(filterScope, cats[id], () => closeRuleEditor(id));
    case 'domain-save': return perform('rule.save', { target: filterScope, category: value('domain').trim().toLowerCase(), mode: value('domain-kind'), from: value('domain-f0'), to: value('domain-t0'), day: value('domain-d0') });
    case 'domain-remove': return perform('rule.remove', { id });
    case 'mobile-rule': {
      const target = 'd' + mobileDevice;
      const mode = value('mk' + id);
      if (mode === 'مسموح') return removeRule(target, cats[id]);
      return perform('rule.save', { target, category: cats[id], mode, from: value('mf' + id), to: value('mt' + id), day: value('md' + id) });
    }
    case 'mode': return chooseMode(selected);
    case 'domains-save': {
      if (!domainSettings.has(selected)) return;
      const domains = value(selected).trim().split(/[\s,،]+/u).filter(Boolean);
      return perform('settings.update', { key: selected, value: domains });
    }
    case 'request-create': return withClientId('request.create', { deviceId: actor().deviceId, minutes: numerical('reqmin'), reason: value('reqreason').trim() });
    case 'request-approve':
    case 'request-reject': return perform('request.decide', { id, approve: action === 'request-approve' });
    case 'network-inspect': return inspectRouter();
    case 'network-verify': return verifyRouterLogin();
    case 'network-refresh': return perform('network.refresh');
    case 'hotspot-filter-refresh':
      if (!isOwner() || !state.network?.windowsFilter) return;
      return perform('network.refreshWindowsFilter');
    case 'hotspot-filter-toggle': {
      const filter = state.network?.windowsFilter;
      if (!isOwner() || !filter) return;
      if (selected === 'on' && filter.canStart && filter.status !== 'ready') return perform('network.configureWindowsFilter', { enabled: true });
      if (selected === 'off' && filter.enabled && filter.canConfigure) return perform('network.configureWindowsFilter', { enabled: false });
      return;
    }
    case 'hotspot-rule-edit': return editHotspotRule(selected);
    case 'hotspot-rule-save': return saveHotspotRule();
    case 'hotspot-rule-remove': return removeHotspotRule(selected);
    case 'hotspot-rule-cancel': hotspotRuleDraft = null; break;
    case 'fing-save': return configureFing();
    case 'fingerbank-save': return configureFingerbank();
    case 'fingerbank-remove': return configureFingerbank(true);
    case 'fing-stabilize': return perform('network.fing.stabilize', {});
    case 'wifi-read': return perform('network.wifi.read', {}, (result) => { wifiInfo = result.wifi; });
    case 'wifi-save': return wifiSave();
    case 'fing-remove': return configureFing(true);
    case 'report-export': location.assign('/api/report'); return;
    case 'report-clear':
      if (!confirm('حذف السجل الإداري المحفوظ؟')) return;
      return perform('report.clear');
    case 'wifi-alerts-clear':
      if (!confirm('حذف سجل تنبيهات غياب الواي فاي؟')) return;
      return perform('wifi.events.clear');
    case 'chat-send': {
      const message = value('chat-text').trim();
      if (!message) return setNotice('اكتب رسالة أولًا.');
      return withClientId('chat.send', { personId: id, text: message });
    }
    case 'chat-toggle': return perform('chat.toggle', { personId: id });
    case 'chat-schedule-save': return perform('chat.schedule.save', { personId: id, day: value('chat-schedule-day'), from: value('chat-schedule-from'), to: value('chat-schedule-to') });
    case 'chat-schedule-clear': return perform('chat.schedule.clear', { personId: id });
    case 'chat-urgent': return withClientId('chat.urgent', { personId: id });
    case 'mfa-begin': return perform('security.mfa.begin', securityCredentials(), (result) => { mfaSetup = result; recoveryCodes = []; });
    case 'mfa-confirm': {
      if (!mfaSetup) return;
      const factor = value('mfa-enroll-factor').trim();
      $('mfa-enroll-factor').value = '';
      return perform('security.mfa.confirm', { challenge: mfaSetup.challenge, factor }, (result) => {
        mfaSetup = null;
        recoveryCodes = result.recoveryCodes || [];
      });
    }
    case 'mfa-disable': return perform('security.mfa.disable', securityCredentials(), () => { mfaSetup = null; recoveryCodes = []; });
    case 'recovery-codes':
      if (state.security.recoveryRemaining && !confirm('إنشاء رموز جديدة يلغي الرموز السابقة. هل تريد المتابعة؟')) return;
      return perform('security.recovery.codes', securityCredentials(), (result) => { recoveryCodes = result.recoveryCodes || []; });
    case 'recovery-hide': recoveryCodes = []; break;
    case 'backup-save': return backupAction(false);
    case 'backup-restore': return backupAction(true);
    case 'backup-resume':
      if (!confirm('استئناف إرسال السياسات المستعادة إلى الراوتر؟')) return;
      return perform('backup.resume');
    case 'push-on': return managePush(true);
    case 'push-off': return managePush(false);
    case 'person-consent': return perform('person.consent', { id });
    case 'grant-create': return perform('grant.create', { personId: numerical('grantPerson'), role: value('grantRole'), scope: value('grantScope'), days: numerical('grantDuration'), adult: $('grantAdult').checked }, (result) => { invitation = result.invite; });
    case 'grant-revoke': return perform('grant.revoke', { id }, () => { invitation = null; });
    case 'owner-pair': return perform('pair.create', { kind: 'owner' }, (result) => { invitation = result.invite; });
    case 'phone-setup':
      if (phoneSetup?.status !== 'running' && ['home', 'remote'].includes(selected)) return readPhoneSetup({ mode: selected });
      return;
    case 'phone-allow-lan':
      if (phoneSetup?.status !== 'running') return readPhoneSetup({ mode: 'home', firewall: true });
      return;
    case 'copy-mobile-url': return copyMobileUrl();
    case 'child-pair': {
      const current = device(id);
      if (!current) return;
      return perform('pair.create', { kind: 'child', personId: current.p, deviceId: id }, (result) => {
        invitation = result.invite;
        tab = 10;
        mobilePage = 'share';
      });
    }
    case 'fullscreen': return document.documentElement.requestFullscreen?.().catch(() => setNotice('ملء الشاشة غير متاح حاليًا.'));
    case 'logout':
      if (busy) return;
      return api('/api/logout', {}).then(() => location.replace(phoneEntry() ? '/?view=mobile' : '/')).catch(() => setNotice('تعذر إغلاق الجلسة. حاول مجددًا.'));
    default: return;
  }
  render();
  const routerOpened = (action === 'tab' && tab === 7) || (action === 'status-open' && statusPanel === 'sec-router');
  if (routerOpened && !autoRouterAttempted && routerInput.method === 'auto') return inspectRouter();
}

document.addEventListener('click', (event) => {
  const control = event.target.closest('button[data-act]');
  if (!control || busy || sessionEnded) return;
  if (!state && !['fullscreen', 'logout'].includes(control.dataset.act)) return;
  handleAction(control.dataset.act, control.dataset.value || '');
});

document.addEventListener('submit', (event) => {
  const actions = { 'router-inspect-form': 'network-inspect', 'router-verify-form': 'network-verify',
    'router-wizard-1': 'rw-next1', 'router-wizard-2': 'rw-next2', 'assistant-form': 'assistant-ask',
    'fing-setup-form': 'fing-save', 'fingerbank-setup-form': 'fingerbank-save', 'wifi-settings-form': 'wifi-save', 'router-device-review-form': 'router-device-review-save',
    'hotspot-rule-form': 'hotspot-rule-save' };
  if (!Object.hasOwn(actions, event.target.id)) return;
  event.preventDefault();
  if (busy || sessionEnded) return;
  handleAction(actions[event.target.id], event.submitter?.value || '');
});

// منع تكبير/تصغير الصفحة بالخطأ من قرصة لوحة اللمس (تصل للمتصفح كعجلة مع Ctrl)؛ تكبير المتصفح يبقى من لوحة المفاتيح.
document.addEventListener('wheel', (event) => { if (event.ctrlKey) event.preventDefault(); }, { passive: false });

document.addEventListener('change', (event) => {
  const control = event.target;
  if (busy || !state || sessionEnded) return;
  if (control.dataset.settingValue) {
    return perform('settings.update', { key: control.dataset.settingValue, value: control.value });
  }
  if (control.id === 'dp') {
    $('new-person')?.classList.toggle('hidden', control.value !== 'new');
    if (control.value === 'new') $('dpn')?.focus();
    return;
  }
  if (hotspotRuleDraft && control.id === 'hotspot-rule-device') {
    hotspotRuleDraft.mac = control.value;
    return;
  }
  if (hotspotRuleDraft && hotspotServices.has(control.dataset.hotspotService)) {
    const service = control.dataset.hotspotService;
    hotspotRuleDraft.services = control.checked
      ? [...new Set([...hotspotRuleDraft.services, service])]
      : hotspotRuleDraft.services.filter((item) => item !== service);
    return;
  }
  if (control.matches?.('[data-approval-auto]')) {
    perform('network.approval.configure', { autoGeneral: control.checked });
    return;
  }
  if (control.dataset.quota) {
    perform('person.quota', { id: Number(control.dataset.quota), minutes: Number(control.value) });
    return;
  }
  if (control.id === 'router-inventory-kind') {
    inventoryTypeFilter = control.value;
    updateRouterDevices();
    return;
  }
  if (control.id === 'router-inspect-method') {
    if (control.value === 'manual' && !routerInput.address && privateRouterAddress(routerInspection?.address)) {
      routerInput.address = routerInspection.address;
    }
    routerInput.method = control.value;
    routerInspection = null;
    clearRouterVerification();
    render();
    $('router-inspect-method')?.focus();
    return;
  }
  const { selectScope, selectDevice, reassign, filter, setting, wifiAlert, chatPerson: chatPicker, mobileDevice: mobilePicker } = control.dataset;
  if (selectScope) return changeScope(selectScope, control.value);
  if (selectDevice && control.value !== '') return setDevicePolicy('d' + selectDevice, Number(control.value));
  if (reassign) {
    const current = device(reassign);
    const p = Number(control.value);
    if (!p || !current || p === current.p) return render();
    if (!confirm(`نقل ${current.n} إلى ${pname(p)}؟ ستُلغى طلبات السماح المعلقة لهذا الإسناد.`)) return render();
    return perform('device.assign', { id: current.id, p });
  }
  if (filter && filter !== 'query') { filters[filter] = control.value; return render(); }
  if (wifiAlert) {
    const enabled = control.checked;
    control.checked = Boolean(device(wifiAlert)?.wifiAlert);
    return perform('device.wifiAlert', { id: Number(wifiAlert), enabled });
  }
  if (setting) {
    const checked = control.checked;
    control.checked = ['autoUpdate', 'autoDnsFilter'].includes(setting) ? state.settings?.[setting] !== false : Boolean(state.settings?.[setting]);
    return perform('settings.update', { key: setting, value: checked });
  }
  if (chatPicker !== undefined) { chatPerson = Number(control.value); return render(); }
  if (mobilePicker !== undefined) { mobileDevice = Number(control.value); return render(); }
});

document.addEventListener('input', (event) => {
  const control = event.target;
  if (control.matches?.('[data-time-input]')) {
    refreshTimeRange(control.closest('[data-time-range]'));
    return;
  }
  if (hotspotRuleDraft && control.id === 'hotspot-rule-domains') {
    hotspotRuleDraft.domains = control.value;
    return;
  }
  if (inventoryReviewDraft && control.id.startsWith('router-device-review-')) {
    const field = control.id.slice('router-device-review-'.length);
    inventoryReviewDraft[field] = control.value;
    return;
  }
  if (control.id === 'router-inventory-search') {
    inventorySearch = control.value;
    updateRouterDevices();
    return;
  }
  if (control.id === 'mode-duration') modeDuration = control.value;
  if (control.id === 'router-inspect-address') routerInput.address = control.value;
  if (control.id === 'router-inspect-model') routerInput.model = control.value;
  if (control.dataset.filter !== 'query') return;
  filters.query = control.value;
  const { selectionStart, selectionEnd } = control;
  render();
  const current = document.querySelector('[data-filter="query"]');
  current?.focus();
  current?.setSelectionRange(selectionStart, selectionEnd);
});

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.target.id !== 'chat-text' || event.isComposing || busy) return;
  event.preventDefault();
  handleAction('chat-send', String(chatPerson));
});

homeScreen?.onChange(() => { if (state && phoneViewport() && homeScreen.isPhone()) render(); });
try {
  if (globalThis.matchMedia?.('(display-mode: standalone)')?.matches && globalThis.localStorage?.getItem('family-nito.welcome') !== '1') {
    globalThis.localStorage.setItem('family-nito.welcome', '1');
    setTimeout(() => setNotice('أهلًا بك في تطبيق فاميلي نيتو.'), 1200);
  }
} catch {}
phoneMedia?.addEventListener?.('change', render);
render();
refresh();
setInterval(refresh, 5000);
document.addEventListener('visibilitychange', refresh);
globalThis.addEventListener?.('pageshow', refresh);
globalThis.addEventListener?.('focus', refresh);
globalThis.addEventListener?.('hashchange', () => {
  if (!state) return;
  if (location.hash === '#phone-pairing') {
    tab = 10;
    mobilePage = 'control';
  } else {
    const view = inventoryViewFromHash();
    if (!view || !isOwner()) return;
    if (phoneViewport()) ownerMobileView = 'detail';
    openRouterInventory(view);
  }
  render();
});

