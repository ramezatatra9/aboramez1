# تطبيق لوحة إدارة شركة أبو رامز (APK & IPA)

مشروع Capacitor معزول في مجلد `mobile-app/` بحيث لا يؤثر إطلاقاً على نشر الموقع في **Vercel** أو **Render**.

- **الرابط المرتبط:** `https://admin-aboramez.ramez.pro`
- **معرّف التطبيق (Bundle / Package ID):** `pro.ramez.aboramez.admin`
- **اسم التطبيق:** `أبو رامز`
- **الأيقونة وشاشة البداية (Splash):** مولّدة تلقائياً من أيقونات الموقع الأصلية.
- **الروابط الخارجية:** روابط واتساب (`wa.me`) والاتصال (`tel:`) والبريد (`mailto:`) تُفتح خارج التطبيق مباشرة.
- **وضع عدم الاتصال:** صفحة عربية جاهزة (`www/offline.html`) مع زر إعادة المحاولة.
- **الصلاحيات:** الإنترنت فقط (`INTERNET` و`ACCESS_NETWORK_STATE`) بدون طلب صلاحيات الكاميرا أو الصور.

## أولاً: تغيير رابط الموقع لاحقاً
عدّل حقل `server.url` و `server.allowNavigation` في `mobile-app/capacitor.config.json` (ومسار `TARGET_URL` في `www/index.html` و `www/offline.html`) ثم شغّل `npx cap sync`.

## ثانياً: الحصول على APK و IPA تلقائياً عبر GitHub Actions
1. ارفع التعديلات إلى مستودع GitHub (`ramezatatra9/aboramez1`).
2. افتح تبويب **Actions** في المستودع.
3. اختر **Build Mobile Apps (APK & Unsigned IPA)** واضغط **Run workflow** (يعمل أيضاً تلقائياً عند أي تعديل داخل `mobile-app/`).
4. بعد انتهاء البناء، حمّل الملفين من قسم **Artifacts**:
   - `aboramez-admin-apk` → ملف **Android `.apk`** جاهز للتثبيت مباشرة.
   - `aboramez-admin-ios-ipa` → ملف **iOS `.ipa` غير موقّع**.

## ثالثاً: تثبيت ملف iOS (`.ipa` غير الموقّع) بدون حساب مطوّر Apple
بما أن الملف غير موقّع، لا يمكن تثبيته مباشرة على آيفون إلا عبر أداة تثبيت (Sideloading):
- **Sideloadly** (الأسهل على Windows وmacOS): وصّل الآيفون بالكابل، اسحب ملف `aboramez-admin-unsigned.ipa`، أدخل Apple ID العادي (مجاني) واضغط Start. بعدها فعّل الوثوق بالتطبيق من: *الإعدادات ← عام ← إدارة VPN والجهاز*. (يحتاج تجديد كل 7 أيام بالحساب المجاني).
- **AltStore / SideStore**: بديل مفتوح المصدر للتثبيت والتجديد تلقائياً.
- **TrollStore**: للأجهزة المتوافقة فقط (تثبيت دائم بدون تجديد).

## رابعاً: البناء المحلي لملف APK
```bash
cd mobile-app
npm install
npx cap sync android
cd android
./gradlew assembleDebug
```
الناتج يكون في: `mobile-app/android/app/build/outputs/apk/debug/app-debug.apk`.
