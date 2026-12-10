# FamilyNito 8.0.33

برنامج لإدارة اتصال أجهزة العائلة بالإنترنت. تشمل الحزمة واجهتي ويندوز والجوال، والجداول والأوضاع الذكية، وطلبات السماح والتواصل العائلي، وفلترة DNS للأجهزة التي تستخدم خادم FamilyNito.

- `FamilyNito-V8/` يحتوي خادم البرنامج والواجهات ومصدر مثبّت ويندوز والاختبارات.
- `home-internet-control/` يحتوي مصادر موصلات الراوتر وأدوات OpenWrt.

## التثبيت

للتثبيت على Windows ‏64 بت، نزّل `FamilyNito-V8-Setup-8.0.33.exe` من صفحة **Releases**. يحتوي المثبّت على Node.js وموصلات الراوتر المطلوبة. ملفات الموصل والبصمات مرفقة بالإصدار أيضًا.

راجع [دليل الاستخدام](FamilyNito-V8/README-AR.txt) و[نتائج التحقق](FamilyNito-V8/TEST-RESULTS.txt).

## التشغيل من المصدر

يتطلب Node.js 24 أو أحدث. من مجلد `FamilyNito-V8` شغّل `npm ci --ignore-scripts` ثم `node server.cjs`، وافتح `http://127.0.0.1:8817`. لتشغيل الاختبارات استخدم `node --test`.

## بناء مثبّت ويندوز

ضع نسختَي `MawaeedAlNet-Setup-1.7.1.exe` و`FamilyNito-V8-OpenWrt-8.0.31.zip` من مرفقات الإصدار في جذر المستودع. نزّل الأرشيف الرسمي `node-v24.23.0-win-x64.zip` من Node.js، ثم نفّذ من جذر المستودع بعد تثبيت تبعيات Node.js:

```powershell
& .\FamilyNito-V8\Build-Installer.ps1 -RuntimeArchive '<path-to-node-archive>'
```

يتحقق برنامج البناء من بصمات المدخلات قبل إنشاء المثبّت.
