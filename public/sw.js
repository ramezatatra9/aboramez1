// Service Worker لنظام مبيعات وجرد أبو رامز (PWA Service Worker)
const CACHE_VERSION = 'aboramez-pos-v18.3.0-fast-load-catalog-auth';
const STATIC_CACHE = `static-${CACHE_VERSION}`;
const DYNAMIC_CACHE = `dynamic-${CACHE_VERSION}`;

// الملفات الأساسية للتخزين المؤقت المسبق
const CORE_ASSETS = [
  '/',
  '/index.html',
  '/css/fonts.css',
  '/fonts/InterVariable.woff2',
  '/fonts/thmanyah-sans-Light.woff2',
  '/fonts/thmanyah-sans-Regular.woff2',
  '/fonts/thmanyah-sans-Medium.woff2',
  '/fonts/thmanyah-sans-Bold.woff2',
  '/fonts/thmanyah-sans-Black.woff2',
  '/css/style.css',
  '/css/admin-modern.css',
  '/css/display-settings.css',
  '/css/admin-themes.css',
  '/css/checks-manager.css',
  '/css/pin-screen.css',
  '/css/settings-dashboard.css',
  '/js/modules/tafqeet.js',
  '/js/modules/audio-synth.js',
  '/js/modules/installment-calc.js',
  '/js/permission-guard.js',
  '/js/app.js',
  '/js/home-dashboard.js',
  '/js/admin-ui.js',
  '/js/display-settings.js',
  '/js/checks-manager.js',
  '/js/warranties.js',
  '/js/brandsAudit.js',
  '/js/aiImageStudio.js',
  '/js/pwa.js',
  '/js/html2pdf.bundle.min.js',
  '/js/device-identity.js',
  '/js/pin-barcode.js',
  '/js/settings-dashboard.js',
  '/js/html5-qrcode.min.js',
  '/manifest.json',
  '/images/company-logo.png',
  '/icons/icon.svg',
  '/icons/icon-192x192.png',
  '/icons/icon-512x512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-64x64.png'
];

// مرحلة التثبيت: حفظ الملفات الأساسية في الكاش
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => {
      console.log('[Service Worker] Pre-caching core assets');
      return cache.addAll(CORE_ASSETS).catch((err) => {
        console.warn('[Service Worker] Non-critical precache error:', err);
      });
    }).then(() => self.skipWaiting())
  );
});

// مرحلة التفعيل: تنظيف الكاش القديم
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== STATIC_CACHE && key !== DYNAMIC_CACHE) {
            console.log('[Service Worker] Removing old cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// اعتراض واستجابة الطلبات (Fetch Event)
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // 1. لا نتدخل في طلبات POST / PUT / DELETE (تذهب مباشرة للخادم)
  if (request.method !== 'GET') {
    return;
  }

  // 2. مسارات المصادقة والأجهزة والإدارة والحسابات: اتصال مباشر بالشبكة فقط بدون كاش إطلاقاً
  const noCachePrefixes = [
    '/api/auth/',
    '/api/admin/',
    '/api/telegram/',
    '/api/settings',
    '/api/backups',
    '/api/invoices',
    '/api/receipts',
    '/api/vouchers',
    '/api/customers',
    '/api/suppliers',
    '/api/products',
    '/api/barcodes',
    '/api/inventory',
    '/api/warranties',
    '/api/brands-classification',
    '/api/dashboard'
  ];
  if (noCachePrefixes.some(p => url.pathname.startsWith(p))) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' })).catch(() => {
        return new Response(
          JSON.stringify({ success: false, offline: true, error: 'تعذر الاتصال بالخادم للتحقق الآمن' }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );
    return;
  }

  // 3. جميع طلبات الـ API (بما فيها /api/products و /api/settings): Network-First دائماً لضمان ظهور التحديثات فوراً
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-store' }))
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(DYNAMIC_CACHE).then((cache) => {
              cache.put(request, clone);
            });
          }
          return networkResponse;
        })
        .catch(() => {
          return caches.match(request).then((cachedResponse) => {
            if (cachedResponse) {
              return cachedResponse;
            }
            return new Response(
              JSON.stringify({
                success: false,
                offline: true,
                error: 'أنت تعمل حالياً في وضع غير متصل بالإنترنت'
              }),
              { headers: { 'Content-Type': 'application/json' } }
            );
          });
        })
    );
    return;
  }

  // 4. طلبات التنقل بين الصفحات (HTML Navigation)
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => {
        return caches.match('/index.html');
      })
    );
    return;
  }

  // 5. ملفات JS و CSS: Network-First لضمان تحميل أحدث نسخة دائماً عند F5
  if (url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(STATIC_CACHE).then((cache) => {
              cache.put(request, clone);
            });
          }
          return networkResponse;
        })
        .catch(() => {
          return caches.match(request, { ignoreSearch: true });
        })
    );
    return;
  }

  // 6. بقية الملفات الثابتة (Fonts, Images): Stale-While-Revalidate
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(STATIC_CACHE).then((cache) => {
              cache.put(request, clone);
            });
          }
          return networkResponse;
        })
        .catch(() => {
          // خطأ في الشبكة، نستمر بالاعتماد على الكاش
        });

      return cachedResponse || fetchPromise;
    })
  );
});

// الاستماع لرسائل التحديث المباشر
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
