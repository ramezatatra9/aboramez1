/* ==========================================================================
   ABU RAMEZ PREMIUM ELECTRONICS — STOREFRONT APPLICATION
   Preserves 100% of existing API endpoints, cart, order, and WhatsApp logic
   ========================================================================== */

(() => {
  'use strict';

  const STORE_PAGE_SIZE = 24;
  const CART_KEY = 'aboramez_cart_v1';
  const WISH_KEY = 'aboramez_wishlist_v1';
  const COMPARE_KEY = 'aboramez_compare_v1';
  const RECENT_KEY = 'aboramez_recent_v1';
  const MAX_COMPARE_ITEMS = 6;
  const MAX_RECENT_ITEMS = 10;
  const DEFAULT_LOGO_URL = '/images/company-logo.png?v=2';
  const prefersReducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // State
  let allProducts = [];
  let filteredProducts = [];
  let popularProductIds = [];
  let categoriesList = [];
  let brandsList = [];
  let offersList = [];
  let bundlesList = [];
  let resolvedBundles = [];
  let faqItemsList = [];
  let customerReviewsList = [];
  let deliveryZonesList = [];
  let selectedDeliveryZoneId = '';
  let selectedDeliveryCity = '';
  let customDeliveryCity = '';
  let featuredConfig = {
    enabled: true,
    mode: 'auto',
    eyebrow: 'مختارات المعرض',
    title: 'أجهزة مميزة مختارة لك',
    subtitle: 'أصناف مختارة من معرضنا جاهزة للطلب والتوصيل السريع',
    productIds: []
  };
  let storeConfig = {};
  let companySettings = {
    name: 'معرض أبو رامز للأجهزة الكهربائية',
    phone: '',
    whatsapp: '',
    address: '',
    currency: 'شيكل',
    logo: DEFAULT_LOGO_URL
  };

  let activeCategory = 'all';
  let activeBrand = 'all';
  let activeQuickFilter = 'all'; // 'all' | 'instock' | 'offer' | 'under500' | 'mid' | 'over1500'
  let priceFilterMin = '';
  let priceFilterMax = '';
  let catalogViewMode = (() => {
    try { return localStorage.getItem('aboramez_store_view_v1') === 'list' ? 'list' : 'grid'; } catch (_) { return 'grid'; }
  })();
  let searchQuery = '';
  let showAllCategories = false;
  let storeCurrentPage = 1;
  let searchDebounceTimer = null;

  let cart = loadStorage(CART_KEY, []);
  let wishlist = loadStorage(WISH_KEY, []);
  let compareList = loadStorage(COMPARE_KEY, []).slice(0, MAX_COMPARE_ITEMS);
  let recentlyViewed = loadStorage(RECENT_KEY, []).slice(0, MAX_RECENT_ITEMS);
  let activeProductContext = null; // Last viewed product for smart WhatsApp context
  let qvGalleryList = [];
  let qvGalleryIndex = 0;

  // Hero Slider State
  let heroIndex = 0;
  let heroTimer = null;
  let heroTouchStartX = 0;

  // Utilities
  function loadStorage(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function saveStorage(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (_) {
      // Ignore storage quota errors silently
    }
  }

  function escapeHtml(str) {
    if (str === undefined || str === null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escapeAttr(str) {
    return escapeHtml(str);
  }

  function formatMoney(amount) {
    const num = Math.round(parseFloat(amount) || 0);
    const cur = companySettings.currency || 'شيكل';
    return `<span class="num-en">${num.toLocaleString('en-US')}</span> <span class="price-cur">${escapeHtml(cur)}</span>`;
  }

  function formatMoneyPlain(amount) {
    const num = Math.round(parseFloat(amount) || 0);
    const cur = companySettings.currency || 'شيكل';
    return `${num.toLocaleString('en-US')} ${cur}`;
  }

  function getWaPrefix() {
    const raw = (companySettings.whatsapp || companySettings.phone || '').replace(/[^\d+]/g, '');
    if (!raw) return '';
    if (raw.startsWith('+')) return raw.slice(1);
    return raw.startsWith('0') ? '970' + raw.slice(1) : raw;
  }

  function buildWaUrl(message) {
    const prefix = getWaPrefix();
    const encoded = message ? `?text=${encodeURIComponent(message)}` : '';
    return prefix ? `https://wa.me/${prefix}${encoded}` : `https://wa.me/${encoded}`;
  }

  function getProductOldPrice(p) {
    const sell = Math.round(parseFloat(p.sellPrice) || 0);
    const candidate = parseFloat(p.oldPrice || p.originalPrice || p.compareAtPrice || p.beforeDiscountPrice) || 0;
    if (candidate > sell && sell > 0) return Math.round(candidate);
    return 0;
  }

  function getProductDiscountPct(p) {
    const oldP = getProductOldPrice(p);
    const sell = Math.round(parseFloat(p.sellPrice) || 0);
    if (!oldP || !sell || oldP <= sell) return 0;
    const pct = Math.round(((oldP - sell) / oldP) * 100);
    return pct > 0 && pct < 95 ? pct : 0;
  }

  function getCategoryIconId(name) {
    const n = String(name || '').toLowerCase();
    if (/ثلاج|فريزر|تبريد|fridge|freezer/.test(n)) return 'i-fridge';
    if (/شاش|تلفز|tv|oled|qled/.test(n)) return 'i-tv';
    if (/مكيف|تكييف|كنديشن|ac|air/.test(n)) return 'i-ac';
    if (/غاز|طباخ|فرن|مايكرو|stove|oven/.test(n)) return 'i-stove';
    return 'i-appliance';
  }

  function svgIcon(id, cls = 'icon icon-md') {
    return `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
  }

  function triggerBump(el) {
    if (!el) return;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  // Toast Notifications
  function showToast(message, type = 'success') {
    const stack = document.getElementById('toastStack');
    if (!stack) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const iconId = type === 'error' ? 'i-x' : 'i-check-circle';
    toast.innerHTML = `${svgIcon(iconId, 'icon icon-md toast-icon')}<span>${escapeHtml(message)}</span>`;
    stack.appendChild(toast);

    setTimeout(() => {
      toast.classList.add('out');
      setTimeout(() => toast.remove(), 260);
    }, 2800);
  }

  // ========================================================================
  // 1. Initial Store Load from Public API
  // ========================================================================
  async function initStore() {
    updateCartBadge();
    updateWishlistBadge();

    try {
      const res = await fetch('/api/public/store-data', { cache: 'no-store' });
      const data = await res.json();
      if (data && data.success) {
        allProducts = Array.isArray(data.products) ? data.products : [];
        popularProductIds = Array.isArray(data.popularProductIds) ? data.popularProductIds.map(String) : [];
        categoriesList = Array.isArray(data.categories) ? data.categories : [];
        brandsList = Array.isArray(data.brands) ? data.brands : [];
        offersList = Array.isArray(data.offers) ? data.offers : [];
        bundlesList = Array.isArray(data.bundles) ? data.bundles : [];
        faqItemsList = Array.isArray(data.faqItems) ? data.faqItems : [];
        customerReviewsList = Array.isArray(data.customerReviews) ? data.customerReviews : [];
        deliveryZonesList = Array.isArray(data.deliveryZones) ? data.deliveryZones : [];
        if (data.featuredConfig && typeof data.featuredConfig === 'object') {
          featuredConfig = { ...featuredConfig, ...data.featuredConfig };
        }
        storeConfig = data.storeSettings || {};
        if (data.company) {
          companySettings = { ...companySettings, ...data.company };
        }

        // Prune wishlist/cart items only if price/meta needs refresh (never drop valid items unexpectedly)
        renderCompanyInfo();
        renderCategoriesSection();
        renderMegaAndMobileCategories();
        renderOffersSection();
        renderBundlesSection();
        renderCustomerReviewsSection();
        renderFaqSection();
        renderFeaturedSection();
        renderPopularSection();
        renderRecentSection();
        renderBrandsSection();
        renderFooterCategories();
        applyFiltersAndSort();
        applySeoLandingContext();
        renderCompareBar();
        updateSmartFloatingWa();
        checkSharedCartFromUrl();
        checkPromoPopup(data.popupOffer);
      } else {
        showCatalogErrorState();
      }
    } catch (err) {
      console.error('Failed to load store data:', err);
      showCatalogErrorState();
    } finally {
      observeReveals();
    }
  }

  function applySeoLandingContext() {
    const ctx = window.__SEO_LANDING__;
    if (!ctx || typeof ctx !== 'object') return;
    if (ctx.category) {
      const catLower = String(ctx.category).toLowerCase();
      const matchedCat = categoriesList.find(c => String(c.name || '').toLowerCase() === catLower)
        || categoriesList.find(c => String(c.name || '').toLowerCase().includes(catLower));
      activeCategory = matchedCat ? matchedCat.name : ctx.category;
    }
    if (ctx.brand) {
      const brandLower = String(ctx.brand).toLowerCase();
      const matchedBrand = brandsList.find(b => String(b.name || '').toLowerCase() === brandLower)
        || brandsList.find(b => String(b.name || '').toLowerCase().includes(brandLower));
      activeBrand = matchedBrand ? matchedBrand.name : ctx.brand;
    }
    const productsSec = document.getElementById('productsSection');
    if (productsSec) {
      let bcNav = document.getElementById('seoBreadcrumbNav');
      if (!bcNav && Array.isArray(ctx.breadcrumbs) && ctx.breadcrumbs.length) {
        bcNav = document.createElement('nav');
        bcNav.id = 'seoBreadcrumbNav';
        bcNav.className = 'seo-breadcrumb-bar container';
        bcNav.setAttribute('aria-label', 'مسار التنقل');
        bcNav.innerHTML = ctx.breadcrumbs.map((b, i) => {
          const isLast = i === ctx.breadcrumbs.length - 1;
          return (i > 0 ? '<span class="bc-sep">/</span>' : '')
            + (isLast
                ? `<span class="bc-current">${escapeHtml(b.name)}</span>`
                : `<a href="${escapeAttr(b.url)}">${escapeHtml(b.name)}</a>`);
        }).join('');
        productsSec.prepend(bcNav);
      }
      if (ctx.title) {
        setText('productsHeadingTitle', ctx.title);
      }
      if (ctx.description) {
        setText('productsSubtitle', ctx.description);
      }
    }
    renderCategoriesSection();
    renderBrandsSection();
    applyFiltersAndSort();
    setTimeout(() => {
      productsSec?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 180);
  }

  function showCatalogErrorState() {
    const countEl = document.getElementById('prodsCountText');
    const grid = document.getElementById('productsGrid');
    if (countEl) countEl.textContent = 'تعذر تحميل المنتجات حالياً';
    if (grid) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">${svgIcon('i-appliance', 'icon icon-lg')}</div>
          <h3>تعذر الاتصال بالمتجر في هذه اللحظة</h3>
          <p>يرجى التحقق من اتصال الإنترنت وإعادة المحاولة.</p>
          <button type="button" class="btn-outline-pill" onclick="window.location.reload()">إعادة المحاولة</button>
        </div>
      `;
    }
    const catGrid = document.getElementById('categoriesGrid');
    if (catGrid) catGrid.innerHTML = '';
  }

  // ========================================================================
  // 2. Company & Brand Info Rendering
  // ========================================================================
  function renderCompanyInfo() {
    const name = companySettings.name || 'شركة أبو رامز';
    document.title = `${name} | معرض ومتجر الأجهزة الكهربائية والمنزلية`;

    setText('headerCompanyName', name);
    setText('footerTitle', name);
    setText('copyCompany', name);

    // Permanent Company Logo (falls back to bundled official logo)
    const logo = companySettings.logo || DEFAULT_LOGO_URL;
    const logoBg = logo.includes('company-logo') ? '#000' : '#fff';
    const html = `<img src="${escapeAttr(logo)}" alt="${escapeAttr(name)}" onerror="this.src='${DEFAULT_LOGO_URL}'">`;
    const mark = document.getElementById('brandMarkBox');
    const fMark = document.getElementById('footerBrandMark');
    if (mark) { mark.innerHTML = html; mark.style.background = logoBg; }
    if (fMark) { fMark.innerHTML = html; fMark.style.background = logoBg; }

    // Phone & WhatsApp Links
    const phone = companySettings.phone || '';
    const cleanPhone = phone.replace(/[^\d+]/g, '');
    const fullWa = buildWaUrl(`مرحباً ${name}، أود الاستفسار عن الأجهزة المتوفرة في المعرض.`);

    if (cleanPhone) {
      const annPhone = document.getElementById('announcementPhoneLink');
      const annPhoneText = document.getElementById('announcementPhoneText');
      const fPhoneSocial = document.getElementById('footerPhoneSocial');
      if (annPhone) annPhone.href = `tel:${cleanPhone}`;
      if (annPhoneText) annPhoneText.textContent = phone;
      if (fPhoneSocial) fPhoneSocial.href = `tel:${cleanPhone}`;
      setText('footerPhone', `هاتف: ${phone}`);
    }

    if (companySettings.address) {
      setText('footerAddress', companySettings.address);
      setText('footerMapAddress', companySettings.address);
    }

    ['headerWaDirect', 'heroWaBtn', 'heroSlide2Wa', 'floatingWaBtn', 'mbnWaLink', 'footerWaSocial'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.href = fullWa;
    });

    // Social links (Facebook, Instagram, TikTok) configured from Admin Store Manager
    const setSocialLink = (id, url) => {
      const el = document.getElementById(id);
      if (!el) return;
      const clean = String(url || '').trim();
      if (/^https?:\/\//i.test(clean)) {
        el.href = clean;
        el.style.display = '';
      } else {
        el.style.display = 'none';
      }
    };
    setSocialLink('footerFacebookSocial', storeConfig.facebookUrl);
    setSocialLink('footerInstagramSocial', storeConfig.instagramUrl);
    setSocialLink('footerTiktokSocial', storeConfig.tiktokUrl);

    // Showroom Google Map & Hours
    const mapAddress = (companySettings.address || 'يعبد - الشارع الرئيسي').trim();
    setText('footerMapAddress', mapAddress);
    const mapOpenBtn = document.getElementById('footerOpenMapBtn');
    const configuredMapUrl = String(storeConfig.googleMapsUrl || '').trim();
    const mapDirectUrl = /^https?:\/\//i.test(configuredMapUrl)
      ? configuredMapUrl
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapAddress)}`;
    if (mapOpenBtn) mapOpenBtn.href = mapDirectUrl;
    const mapIframe = document.getElementById('footerMapIframe');
    if (mapIframe && mapAddress) {
      const embedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(mapAddress)}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
      if (mapIframe.dataset.lastQuery !== mapAddress) {
        mapIframe.src = embedUrl;
        mapIframe.dataset.lastQuery = mapAddress;
      }
    }

    // Apply all Admin CMS storefront texts immediately (no code edit or GitHub push needed)
    const setHtmlLines = (id, val) => {
      if (!val) return;
      const el = document.getElementById(id);
      if (el) el.innerHTML = escapeHtml(val).replace(/\n/g, '<br>');
    };
    const setIf = (id, val) => { if (val) setText(id, val); };

    setHtmlLines('heroTitle', storeConfig.heroTitle);
    setIf('heroSubtitle', storeConfig.heroSubtitle);
    setIf('heroBadge', storeConfig.heroBadge);
    setIf('heroPrimaryBtnText', storeConfig.heroPrimaryBtnText);
    setIf('heroSecondaryBtnText', storeConfig.heroSecondaryBtnText);

    setIf('heroSlide2Badge', storeConfig.heroSlide2Badge);
    setHtmlLines('heroSlide2Title', storeConfig.heroSlide2Title);
    setIf('heroSlide2Subtitle', storeConfig.heroSlide2Subtitle);

    setIf('heroSlide3Badge', storeConfig.heroSlide3Badge);
    setHtmlLines('heroSlide3Title', storeConfig.heroSlide3Title);
    setIf('heroSlide3Subtitle', storeConfig.heroSlide3Subtitle);

    setIf('announcementContent', storeConfig.announcementText);
    if (storeConfig.workHours) {
      setText('announcementHoursText', storeConfig.workHours);
      setText('footerHours', storeConfig.workHours);
      setText('footerMapHours', storeConfig.workHours);
    }

    setIf('trustTitle1', storeConfig.trust1Title);
    setIf('trustDesc1', storeConfig.trust1Desc);
    setIf('trustTitle2', storeConfig.trust2Title);
    setIf('trustDesc2', storeConfig.trust2Desc);
    setIf('trustTitle3', storeConfig.trust3Title);
    setIf('trustDesc3', storeConfig.trust3Desc);
    setIf('trustTitle4', storeConfig.trust4Title);
    setIf('trustDesc4', storeConfig.trust4Desc);

    setIf('catsEyebrow', storeConfig.catsEyebrow);
    setIf('catsTitle', storeConfig.catsTitle);
    setIf('catsSubtitle', storeConfig.catsSubtitle);

    setIf('offersEyebrow', storeConfig.offersEyebrow);
    setIf('offersTitle', storeConfig.offersTitle);
    setIf('offersSubtitle', storeConfig.offersSubtitle);

    setIf('brandsEyebrow', storeConfig.brandsEyebrow);
    setIf('brandsTitle', storeConfig.brandsTitle);
    setIf('brandsSubtitle', storeConfig.brandsSubtitle);

    setIf('productsEyebrow', storeConfig.productsEyebrow);
    setIf('productsTitle', storeConfig.productsTitle || storeConfig.catalogTitle);
    setIf('productsHeadingTitle', storeConfig.productsTitle);
    setIf('productsSubtitle', storeConfig.productsSubtitle);

    // Additional full-CMS fields (100% admin-controlled storefront)
    setIf('headerBrandSub', storeConfig.brandSubText);
    if (storeConfig.seoTitle) {
      document.title = storeConfig.seoTitle;
    }
    if (storeConfig.seoDescription) {
      const descMeta = document.querySelector('meta[name="description"]');
      if (descMeta) descMeta.setAttribute('content', storeConfig.seoDescription);
    }

    // Hero Slide 1/2/3 custom images (overrides <picture> <source> srcset when set)
    const applyHeroImage = (imgId, url) => {
      const clean = String(url || '').trim();
      if (!clean) return;
      const img = document.getElementById(imgId);
      if (!img) return;
      const pic = img.closest('picture');
      if (pic) {
        pic.querySelectorAll('source').forEach(srcEl => { srcEl.srcset = clean; });
      }
      img.src = clean;
    };
    applyHeroImage('heroSlide1Img', storeConfig.heroSlide1Image);
    applyHeroImage('heroSlide2Img', storeConfig.heroSlide2Image);
    applyHeroImage('heroSlide3Img', storeConfig.heroSlide3Image);

    setIf('heroSlide2PrimaryBtnText', storeConfig.heroSlide2PrimaryBtnText);
    setIf('heroSlide2SecondaryBtnText', storeConfig.heroSlide2SecondaryBtnText);
    setIf('heroSlide3PrimaryBtnText', storeConfig.heroSlide3PrimaryBtnText);
    setIf('heroSlide3SecondaryBtnText', storeConfig.heroSlide3SecondaryBtnText);

    setIf('bundlesEyebrowText', storeConfig.bundlesEyebrow);
    setIf('bundlesTitle', storeConfig.bundlesTitle);
    setIf('bundlesSubtitle', storeConfig.bundlesSubtitle);

    setIf('popularEyebrowText', storeConfig.popularEyebrow);
    setIf('popularTitle', storeConfig.popularTitle);
    setIf('popularSubtitle', storeConfig.popularSubtitle);

    setIf('recentEyebrowText', storeConfig.recentEyebrow);
    setIf('recentTitle', storeConfig.recentTitle);
    setIf('recentSubtitle', storeConfig.recentSubtitle);

    setIf('reviewsEyebrow', storeConfig.reviewsEyebrow);
    setIf('reviewsTitle', storeConfig.reviewsTitle);
    setIf('reviewsSubtitle', storeConfig.reviewsSubtitle);

    setIf('faqEyebrow', storeConfig.faqEyebrow);
    setIf('faqTitle', storeConfig.faqTitle);
    setIf('faqSubtitle', storeConfig.faqSubtitle);

    setIf('footerMapEyebrow', storeConfig.footerMapEyebrow);
    setIf('footerMapTitle', storeConfig.footerMapTitle);
    setIf('footerBottomTagline', storeConfig.footerBottomTagline);

    setIf('footerAboutText', storeConfig.aboutText);
    setIf('footerPolicyTitle', storeConfig.footerPolicyTitle);
    setIf('footerPolicyText', storeConfig.policyText);
    setIf('copyCompany', storeConfig.copyrightText || name);

    updateOpenStatusBadges();
  }

  let openStatusInterval = null;

  function parseWorkHoursRange(text) {
    const fallback = { openMin: 8 * 60, closeMin: 21 * 60, openLabel: '8:00 ص', closeLabel: '9:00 م', fridayClosed: false };
    if (!text) return fallback;
    const normalized = String(text)
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
    const fridayClosed = /الجمعة\s*(مغلق|إجازة|عطلة)|عدا\s*الجمعة|باستثناء\s*الجمعة/.test(normalized);
    const matches = Array.from(normalized.matchAll(/(\d{1,2})(?::(\d{2}))?\s*(ص|صباحاً|صباحا|م|مساءً|مساءا|am|pm)?/gi));
    const parsedTimes = [];
    for (const m of matches) {
      let h = parseInt(m[1], 10);
      const min = m[2] ? parseInt(m[2], 10) : 0;
      if (h > 23 || min > 59) continue;
      const mer = (m[3] || '').toLowerCase();
      let isPm = mer.startsWith('م') || mer === 'pm';
      let isAm = mer.startsWith('ص') || mer === 'am';
      if (!isPm && !isAm && parsedTimes.length === 1 && h >= 1 && h <= 11 && parsedTimes[0].totalMin < 12 * 60) {
        // Infer PM for closing time when only opening had AM or both omitted
        isPm = true;
      }
      if (isPm && h < 12) h += 12;
      if (isAm && h === 12) h = 0;
      const labelH = h === 0 ? 12 : (h > 12 ? h - 12 : h);
      const labelMer = h >= 12 ? 'م' : 'ص';
      parsedTimes.push({
        totalMin: h * 60 + min,
        label: `${labelH}:${String(min).padStart(2, '0')} ${labelMer}`
      });
      if (parsedTimes.length === 2) break;
    }
    if (parsedTimes.length === 2) {
      return {
        openMin: parsedTimes[0].totalMin,
        closeMin: parsedTimes[1].totalMin,
        openLabel: parsedTimes[0].label,
        closeLabel: parsedTimes[1].label,
        fridayClosed
      };
    }
    return { ...fallback, fridayClosed };
  }

  function getPalestineNowParts() {
    const now = new Date();
    const tzList = ['Asia/Hebron', 'Asia/Jerusalem'];
    for (const tz of tzList) {
      try {
        const fmt = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        });
        const parts = fmt.formatToParts(now);
        const h = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10) % 24;
        const m = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
        const wd = parts.find(p => p.type === 'weekday')?.value || '';
        return { minutes: h * 60 + m, weekday: wd };
      } catch (e) { /* fallback */ }
    }
    const wdMap = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    return { minutes: now.getHours() * 60 + now.getMinutes(), weekday: wdMap[now.getDay()] };
  }

  function updateOpenStatusBadges() {
    const ids = ['headerOpenStatusBadge', 'footerOpenStatusBadge', 'footerMapOpenStatusBadge'];
    const hoursText = (storeConfig && storeConfig.workHours)
      || document.getElementById('footerHours')?.textContent
      || 'يومياً 8:00 ص - 9:00 م';
    const range = parseWorkHoursRange(hoursText);
    const { minutes, weekday } = getPalestineNowParts();
    const isFridayOff = range.fridayClosed && weekday === 'Fri';
    let isOpen = false;
    if (!isFridayOff) {
      if (range.closeMin > range.openMin) {
        isOpen = minutes >= range.openMin && minutes < range.closeMin;
      } else {
        // Overnight schedule safety
        isOpen = minutes >= range.openMin || minutes < range.closeMin;
      }
    }

    const label = isOpen ? 'مفتوح الآن' : 'مغلق الآن';
    const tip = isOpen
      ? `المعرض مفتوح الآن — يُغلق الساعة ${range.closeLabel} (بتوقيت فلسطين)`
      : (isFridayOff
          ? `المعرض مغلق اليوم (الجمعة) — يفتح غداً الساعة ${range.openLabel}`
          : `المعرض مغلق الآن — يفتح الساعة ${range.openLabel} (بتوقيت فلسطين)`);

    ids.forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.className = `open-status-pill ${isOpen ? 'is-open' : 'is-closed'}`;
      el.innerHTML = `<span class="status-dot" aria-hidden="true"></span><span>${label}</span>`;
      el.title = tip;
    });

    if (!openStatusInterval) {
      openStatusInterval = setInterval(updateOpenStatusBadges, 60000);
    }
  }

  function updateSmartFloatingWa() {
    const name = companySettings.name || 'شركة أبو رامز';
    const floatBtn = document.getElementById('floatingWaBtn');
    const floatTip = document.getElementById('floatingWaTip');
    const mbnWa = document.getElementById('mbnWaLink');

    let msg = `مرحباً ${name}، أود الاستفسار عن الأجهزة المتوفرة في المتجر.\nالصفحة: ${window.location.href}`;
    let tip = 'تواصل معنا عبر واتساب';

    if (activeProductContext && activeProductContext.name) {
      const p = activeProductContext;
      const pUrl = `${window.location.origin}/p/${encodeURIComponent(p.id)}`;
      msg = `مرحباً ${name}،\nأود الاستفسار عن المنتج الذي أتصفحه الآن:\nالصنف: ${p.name}${p.code ? `\nالكود: ${p.code}` : ''}\nالسعر: ${formatMoneyPlain(p.sellPrice)}\nالرابط: ${pUrl}`;
      tip = `استفسر عن: ${String(p.name).slice(0, 26)}${p.name.length > 26 ? '…' : ''}`;
    } else if (searchQuery && searchQuery.trim()) {
      const q = searchQuery.trim();
      msg = `مرحباً ${name}، أبحث حالياً عن "${q}" في متجركم وأود المساعدة في اختيار الجهاز الأنسب.\nالرابط: ${window.location.href}`;
      tip = `استفسر عن بحث: ${q.slice(0, 22)}`;
    } else if (activeCategory !== 'all' && activeBrand !== 'all') {
      msg = `مرحباً ${name}، أتصفح حالياً قسم "${activeCategory}" (ماركة ${activeBrand}) وأود الاستفسار.\nالرابط: ${window.location.href}`;
      tip = `استفسر عن ${activeCategory} - ${activeBrand}`;
    } else if (activeCategory !== 'all') {
      msg = `مرحباً ${name}، أتصفح حالياً قسم "${activeCategory}" وأود الاستفسار عن الموديلات المتوفرة.\nالرابط: ${window.location.href}`;
      tip = `استفسر عن قسم ${activeCategory}`;
    } else if (activeBrand !== 'all') {
      msg = `مرحباً ${name}، أتصفح حالياً منتجات ماركة "${activeBrand}" وأود الاستفسار.\nالرابط: ${window.location.href}`;
      tip = `استفسر عن ماركة ${activeBrand}`;
    }

    const url = buildWaUrl(msg);
    if (floatBtn) {
      floatBtn.href = url;
      floatBtn.setAttribute('aria-label', tip);
    }
    if (floatTip) floatTip.textContent = tip;
    if (mbnWa) mbnWa.href = url;
  }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  // ========================================================================
  // 3. Hero Slider + Subtle Parallax & Desktop Pointer Drift
  // ========================================================================
  function initHeroSlider() {
    const hero = document.getElementById('heroSection');
    const slides = document.querySelectorAll('.hero-slide');
    if (!hero || slides.length <= 1) return;

    startHeroAutoplay();

    hero.addEventListener('mouseenter', () => {
      hero.classList.add('paused');
      stopHeroAutoplay();
    });
    hero.addEventListener('mouseleave', () => {
      hero.classList.remove('paused');
      startHeroAutoplay();
    });

    // Touch swipe for mobile
    hero.addEventListener('touchstart', (e) => {
      heroTouchStartX = e.changedTouches[0].screenX;
    }, { passive: true });
    hero.addEventListener('touchend', (e) => {
      const delta = e.changedTouches[0].screenX - heroTouchStartX;
      if (Math.abs(delta) > 48) {
        if (delta > 0) nextHeroSlide(); // RTL intuitive swipe
        else prevHeroSlide();
      }
    }, { passive: true });

    // Subtle scroll parallax & desktop cursor drift (disabled when reduced motion is enabled)
    if (!prefersReducedMotion) {
      let ticking = false;
      window.addEventListener('scroll', () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          const y = window.scrollY;
          if (y < 900) {
            const offset = Math.round(y * 0.16);
            hero.style.setProperty('--parallax-y', `${offset}px`);
          }
          ticking = false;
        });
      }, { passive: true });

      if (window.matchMedia('(pointer: fine)').matches) {
        let moveRaf = null;
        hero.addEventListener('mousemove', (e) => {
          if (moveRaf) return;
          moveRaf = requestAnimationFrame(() => {
            const rect = hero.getBoundingClientRect();
            const nx = ((e.clientX - rect.left) / rect.width - 0.5) * -10;
            const ny = ((e.clientY - rect.top) / rect.height - 0.5) * -6;
            const activeMedia = hero.querySelector('.hero-slide.active .hero-media');
            if (activeMedia) {
              const py = hero.style.getPropertyValue('--parallax-y') || '0px';
              activeMedia.style.transform = `translate3d(${nx.toFixed(1)}px, calc(${py} + ${ny.toFixed(1)}px), 0) scale(1.045)`;
            }
            moveRaf = null;
          });
        });
        hero.addEventListener('mouseleave', () => {
          hero.querySelectorAll('.hero-media').forEach(m => { m.style.transform = ''; });
        });
      }
    }
  }

  function startHeroAutoplay() {
    if (prefersReducedMotion) return;
    stopHeroAutoplay();
    heroTimer = setInterval(nextHeroSlide, 6500);
  }

  function stopHeroAutoplay() {
    if (heroTimer) {
      clearInterval(heroTimer);
      heroTimer = null;
    }
  }

  function goToHeroSlide(index) {
    const slides = document.querySelectorAll('.hero-slide');
    const dots = document.querySelectorAll('.hero-dot');
    if (!slides.length) return;
    heroIndex = ((index % slides.length) + slides.length) % slides.length;

    slides.forEach((s, i) => s.classList.toggle('active', i === heroIndex));
    dots.forEach((d, i) => {
      d.classList.remove('active');
      if (i === heroIndex) {
        void d.offsetWidth;
        d.classList.add('active');
      }
    });
    startHeroAutoplay();
  }

  function nextHeroSlide() {
    goToHeroSlide(heroIndex + 1);
  }

  function prevHeroSlide() {
    goToHeroSlide(heroIndex - 1);
  }

  // ========================================================================
  // 4. Categories Rendering (Grid, Mega Menu, Mobile Drawer, Footer)
  // ========================================================================
  function getCategoryCounts() {
    const counts = {};
    allProducts.forEach(p => {
      const c = p.category || 'عام';
      counts[c] = (counts[c] || 0) + 1;
    });
    return counts;
  }

  function toggleAllCategoriesView() {
    showAllCategories = !showAllCategories;
    renderCategoriesSection();
    if (!showAllCategories) {
      const sec = document.getElementById('categoriesSection');
      if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function renderCategoriesSection() {
    const sec = document.getElementById('categoriesSection');
    const grid = document.getElementById('categoriesGrid');
    if (!sec || !grid) return;

    if (!categoriesList.length) {
      sec.style.display = 'none';
      return;
    }
    sec.style.display = 'block';

    const counts = getCategoryCounts();
    const visible = showAllCategories ? categoriesList : categoriesList.slice(0, 8);

    grid.innerHTML = visible.map(cat => {
      const count = counts[cat.name] || 0;
      const isActive = activeCategory === cat.name;
      const iconId = getCategoryIconId(cat.name);
      const mediaHtml = cat.image
        ? `<img src="${escapeAttr(cat.image)}" alt="${escapeAttr(cat.name)}" loading="lazy" data-fallback-icon="${iconId}" onerror="handleCategoryImgError(this)">`
        : `<div class="cat-visual-fallback">${svgIcon(iconId, '')}</div>`;

      return `
        <button type="button" class="cat-card ${isActive ? 'active' : ''}" data-cat="${escapeAttr(cat.name)}" onclick="filterByCategory(this.dataset.cat)">
          <div class="cat-visual">${mediaHtml}</div>
          <div class="cat-body">
            <div>
              <div class="cat-name">${escapeHtml(cat.name)}</div>
              <div class="cat-count"><span class="num-en">${count}</span> صنف متوفر</div>
            </div>
            <span class="cat-arrow" aria-hidden="true">${svgIcon('i-chevron-left', 'icon icon-sm')}</span>
          </div>
        </button>
      `;
    }).join('');

    const toggleWrap = document.getElementById('categoriesToggleWrap');
    const toggleText = document.getElementById('btnToggleCatText');
    const toggleIcon = document.getElementById('btnToggleCatIcon');
    if (toggleWrap && toggleText && toggleIcon) {
      if (categoriesList.length <= 8) {
        toggleWrap.style.display = 'none';
      } else {
        toggleWrap.style.display = 'flex';
        toggleText.textContent = showAllCategories
          ? 'عرض أقسام أقل'
          : `عرض كافة أقسام المعرض (${categoriesList.length})`;
        toggleIcon.style.transform = showAllCategories ? 'rotate(180deg)' : 'rotate(0deg)';
      }
    }
  }

  function handleCategoryImgError(img) {
    const iconId = img.dataset.fallbackIcon || 'i-appliance';
    const wrap = img.parentElement;
    if (wrap) wrap.innerHTML = `<div class="cat-visual-fallback">${svgIcon(iconId, '')}</div>`;
  }

  function renderMegaAndMobileCategories() {
    const counts = getCategoryCounts();
    const megaGrid = document.getElementById('megaCatsGrid');
    const mobileList = document.getElementById('mobileCatsList');

    const megaHtml = categoriesList.map(cat => `
      <button type="button" class="mega-cat-link" data-cat="${escapeAttr(cat.name)}" onclick="filterByCategory(this.dataset.cat); closeCatsDropdown();">
        <span>${escapeHtml(cat.name)}</span>
        <span class="mega-cat-count">${counts[cat.name] || 0}</span>
      </button>
    `).join('');

    const mobileHtml = categoriesList.map(cat => `
      <button type="button" class="mobile-nav-link" data-cat="${escapeAttr(cat.name)}" onclick="filterByCategory(this.dataset.cat); closeMobileMenu();">
        <span>${escapeHtml(cat.name)}</span>
        <span class="mega-cat-count">${counts[cat.name] || 0}</span>
      </button>
    `).join('');

    if (megaGrid) megaGrid.innerHTML = megaHtml || '<div style="grid-column:1/-1;color:var(--muted);font-size:0.84rem;padding:8px">لا توجد أقسام مضافة بعد</div>';
    if (mobileList) mobileList.innerHTML = mobileHtml || '';
  }

  function renderFooterCategories() {
    const list = document.getElementById('footerCatsList');
    if (!list || !categoriesList.length) return;
    list.innerHTML = categoriesList.slice(0, 6).map(cat => `
      <li><a href="#productsSection" data-cat="${escapeAttr(cat.name)}" onclick="filterByCategory(this.dataset.cat); return false;">${escapeHtml(cat.name)}</a></li>
    `).join('');
  }

  // ========================================================================
  // 5. Offers Section (Real Offers Only — Hidden if Empty)
  // ========================================================================
  function renderOffersSection() {
    const sec = document.getElementById('offersSection');
    const grid = document.getElementById('offersGrid');
    const navLink = document.getElementById('navOffersLink');
    const mobLink = document.getElementById('mobileOffersLink');
    const heroBtn = document.getElementById('heroSecondaryBtn');

    if (!offersList.length) {
      if (sec) sec.style.display = 'none';
      if (navLink) navLink.style.display = 'none';
      if (mobLink) mobLink.style.display = 'none';
      return;
    }

    if (sec) sec.style.display = 'block';
    if (navLink) navLink.style.display = '';
    if (mobLink) mobLink.style.display = '';
    if (heroBtn) {
      heroBtn.href = '#offersSection';
      heroBtn.innerHTML = `<span>شاهد العروض</span>`;
    }

    grid.innerHTML = offersList.map(offer => {
      const media = offer.image
        ? `<img src="${escapeAttr(offer.image)}" alt="${escapeAttr(offer.title)}" loading="lazy">`
        : `<div class="cat-visual-fallback">${svgIcon('i-tag', '')}</div>`;
      return `
        <article class="offer-card reveal">
          <div class="offer-content">
            <span class="offer-badge">${escapeHtml(offer.badge || 'عرض خاص')}</span>
            <h3 class="offer-title">${escapeHtml(offer.title)}</h3>
            ${offer.subtitle ? `<p class="offer-subtitle">${escapeHtml(offer.subtitle)}</p>` : ''}
            <button type="button" class="offer-cta" data-cat="${escapeAttr(offer.linkCategory || '')}" onclick="handleOfferClick(this.dataset.cat)">
              <span>استعرض العرض</span>
              ${svgIcon('i-arrow-left', 'icon icon-sm')}
            </button>
          </div>
          <div class="offer-media">${media}</div>
        </article>
      `;
    }).join('');
  }

  function handleOfferClick(cat) {
    if (cat) filterByCategory(cat);
    const el = document.getElementById('productsSection');
    if (el) el.scrollIntoView({ behavior: 'smooth' });
  }

  // ========================================================================
  // 5b. Home & Bride Bundle Deals (Admin-configured or Smart Real-Catalog)
  // ========================================================================
  function pickProductByKeywords(pool, keywords, usedIds) {
    for (const p of pool) {
      if (!p || usedIds.has(String(p.id))) continue;
      const inStock = p.stockQty === undefined || parseFloat(p.stockQty) > 0;
      const price = parseFloat(p.sellPrice) || 0;
      if (!inStock || price <= 0) continue;
      const hay = `${p.name || ''} ${p.category || ''}`.toLowerCase();
      if (keywords.some(k => hay.includes(k))) {
        usedIds.add(String(p.id));
        return p;
      }
    }
    return null;
  }

  function buildResolvedBundles() {
    const prodById = new Map(allProducts.map(p => [String(p.id), p]));
    const configured = (Array.isArray(bundlesList) ? bundlesList : [])
      .filter(b => b && b.enabled !== false && Array.isArray(b.productIds) && b.productIds.length > 0)
      .map((b, idx) => {
        const items = b.productIds.map(id => prodById.get(String(id))).filter(Boolean);
        if (items.length < 2) return null;
        const regularSum = items.reduce((s, p) => s + Math.round(parseFloat(p.sellPrice) || 0), 0);
        const oldSum = items.reduce((s, p) => s + Math.round(getProductOldPrice(p) || parseFloat(p.sellPrice) || 0), 0);
        const baseSum = Math.max(regularSum, oldSum);
        const configuredPrice = Math.round(parseFloat(b.bundlePrice) || 0);
        const configuredPct = Math.max(0, Math.min(50, parseFloat(b.discountPct) || 0));
        let finalTotal = regularSum;
        if (configuredPrice > 0 && configuredPrice < baseSum) {
          finalTotal = configuredPrice;
        } else if (configuredPct > 0) {
          finalTotal = Math.round(regularSum * (1 - configuredPct / 100));
        }
        const savings = Math.max(0, baseSum - finalTotal);
        const savingsPct = baseSum > 0 ? Math.round((savings / baseSum) * 100) : 0;
        return {
          id: String(b.id || ('bundle_' + idx)),
          title: b.title || 'باقة توفير متكاملة',
          subtitle: b.subtitle || 'اختر هذه الباقة المتكاملة وأضف جميع أجهزتها إلى السلة بضغطة واحدة',
          badge: b.badge || 'باقة العرسان والبيت',
          items,
          originalTotal: baseSum,
          regularTotal: regularSum,
          bundleTotal: finalTotal,
          savings,
          savingsPct,
          isCustom: true
        };
      })
      .filter(Boolean);

    if (configured.length > 0) return configured;

    // Fallback: auto-compose real catalog bundles so storefront showcases real in-stock sets immediately
    const pool = allProducts.filter(p => (p.stockQty === undefined || parseFloat(p.stockQty) > 0) && (parseFloat(p.sellPrice) || 0) > 0);
    const autoList = [];

    const used1 = new Set();
    const kitchenItems = [
      pickProductByKeywords(pool, ['ثلاج', 'براد', 'fridge'], used1),
      pickProductByKeywords(pool, ['غسال', 'washer'], used1),
      pickProductByKeywords(pool, ['طباخ', 'غاز', 'فرن', 'stove', 'oven'], used1),
      pickProductByKeywords(pool, ['شاش', 'تلفز', 'tv'], used1)
    ].filter(Boolean);
    if (kitchenItems.length >= 2) {
      const reg = kitchenItems.reduce((s, p) => s + Math.round(parseFloat(p.sellPrice) || 0), 0);
      const oldS = kitchenItems.reduce((s, p) => s + Math.round(getProductOldPrice(p) || parseFloat(p.sellPrice) || 0), 0);
      const hasRealDiscount = oldS > reg;
      const savings = hasRealDiscount ? (oldS - reg) : 0;
      autoList.push({
        id: 'auto_kitchen_bundle',
        title: 'باقة المطبخ الكاملة',
        subtitle: kitchenItems.map(p => p.category || p.name.split(' ')[0]).slice(0, 4).join(' + '),
        badge: 'باقة تجهيز البيت والعرسان',
        items: kitchenItems,
        originalTotal: Math.max(reg, oldS),
        regularTotal: reg,
        bundleTotal: reg,
        savings,
        savingsPct: oldS > 0 && savings > 0 ? Math.round((savings / oldS) * 100) : 0,
        isCustom: false
      });
    }

    const used2 = new Set([...used1]);
    const livingItems = [
      pickProductByKeywords(pool, ['مكيف', 'كنديشن', 'ac', 'split'], used2),
      pickProductByKeywords(pool, ['نشاف', 'مجفف', 'dryer', 'جلاي', 'صحون'], used2),
      pickProductByKeywords(pool, ['مكنس', 'vacuum', 'مايكرو', 'خلاط', 'مكوا'], used2)
    ].filter(Boolean);
    if (livingItems.length >= 2) {
      const reg = livingItems.reduce((s, p) => s + Math.round(parseFloat(p.sellPrice) || 0), 0);
      const oldS = livingItems.reduce((s, p) => s + Math.round(getProductOldPrice(p) || parseFloat(p.sellPrice) || 0), 0);
      const savings = oldS > reg ? (oldS - reg) : 0;
      autoList.push({
        id: 'auto_comfort_bundle',
        title: 'باقة الراحة والمنزل العصري',
        subtitle: livingItems.map(p => p.category || p.name.split(' ')[0]).slice(0, 4).join(' + '),
        badge: 'توفير إضافي للباقة',
        items: livingItems,
        originalTotal: Math.max(reg, oldS),
        regularTotal: reg,
        bundleTotal: reg,
        savings,
        savingsPct: oldS > 0 && savings > 0 ? Math.round((savings / oldS) * 100) : 0,
        isCustom: false
      });
    }

    return autoList;
  }

  function renderBundlesSection() {
    const sec = document.getElementById('bundlesSection');
    const grid = document.getElementById('bundlesGrid');
    const navLink = document.getElementById('navBundlesLink');
    if (!sec || !grid) return;

    resolvedBundles = buildResolvedBundles();
    if (!resolvedBundles.length) {
      sec.style.display = 'none';
      if (navLink) navLink.style.display = 'none';
      return;
    }

    sec.style.display = 'block';
    if (navLink) navLink.style.display = '';
    const currencyLabel = companySettings.currency || 'شيكل';

    grid.innerHTML = resolvedBundles.map(b => {
      const thumbsHtml = b.items.map((p, i) => {
        const img = p.thumb || p.image || '';
        const box = `<div class="bundle-thumb-box" title="${escapeAttr(p.name)}">${img ? `<img src="${escapeAttr(img)}" alt="${escapeAttr(p.name)}" loading="lazy">` : svgIcon('i-appliance', 'icon icon-sm')}</div>`;
        return (i > 0 ? '<span class="bundle-plus">+</span>' : '') + box;
      }).join('');

      const listHtml = b.items.map(p => {
        const price = Math.round(parseFloat(p.sellPrice) || 0);
        return `
          <li>
            <span class="bundle-item-name">${escapeHtml(p.name)}</span>
            <span class="bundle-item-price num-en">${price.toLocaleString('en-US')} ${escapeHtml(currencyLabel)}</span>
          </li>
        `;
      }).join('');

      const savePillHtml = b.savings > 0
        ? `<span class="bundle-save-pill">وفّر ${b.savings.toLocaleString('en-US')} ${escapeHtml(currencyLabel)}${b.savingsPct > 0 ? ` (${b.savingsPct}%)` : ''}</span>`
        : `<span class="bundle-save-pill">${b.items.length} أجهزة معاً</span>`;

      return `
        <article class="bundle-card">
          <div class="bundle-head">
            <span class="bundle-badge">${svgIcon('i-sparkles', 'icon icon-sm')}<span>${escapeHtml(b.badge)}</span></span>
            ${savePillHtml}
          </div>
          <div>
            <h3 class="bundle-title">${escapeHtml(b.title)}</h3>
            <p class="bundle-sub">${escapeHtml(b.subtitle)}</p>
          </div>
          <div class="bundle-thumbs-row">${thumbsHtml}</div>
          <ul class="bundle-items-list">${listHtml}</ul>
          <div class="bundle-price-bar">
            <div class="bundle-price-meta">
              ${b.savings > 0 ? `<span class="bundle-old-total num-en">${b.originalTotal.toLocaleString('en-US')} ${escapeHtml(currencyLabel)}</span>` : ''}
              <span class="bundle-new-total num-en">${b.bundleTotal.toLocaleString('en-US')} ${escapeHtml(currencyLabel)}</span>
            </div>
            <div class="bundle-savings-caption">
              ${b.savings > 0
                ? `إجمالي التوفير: ${b.savings.toLocaleString('en-US')} ${escapeHtml(currencyLabel)}`
                : 'توصيل مجاني + فحص وكفالة'}
            </div>
          </div>
          <button type="button" class="btn-bundle-add" data-bundle-id="${escapeAttr(b.id)}" onclick="addBundleToCart(this.dataset.bundleId)">
            ${svgIcon('i-cart', 'icon icon-md')}
            <span>أضف الباقة كلها للسلة بضغطة واحدة</span>
          </button>
        </article>
      `;
    }).join('');
  }

  function addBundleToCart(bundleId) {
    const bundle = resolvedBundles.find(b => String(b.id) === String(bundleId));
    if (!bundle || !Array.isArray(bundle.items) || !bundle.items.length) return;

    // Distribute exact bundle discount proportionally when admin configured a custom bundleTotal < regularTotal
    const ratio = (bundle.regularTotal > 0 && bundle.bundleTotal > 0 && bundle.bundleTotal < bundle.regularTotal)
      ? (bundle.bundleTotal / bundle.regularTotal)
      : 1;

    bundle.items.forEach(p => {
      const basePrice = Math.round(parseFloat(p.sellPrice) || 0);
      const itemPrice = Math.round(basePrice * ratio);
      const existing = cart.find(it => String(it.id) === String(p.id));
      if (existing) {
        existing.qty += 1;
        if (ratio < 1 && itemPrice < existing.price) existing.price = itemPrice;
      } else {
        cart.push({
          id: String(p.id),
          name: p.name,
          price: itemPrice,
          image: p.thumb || p.image || '',
          code: p.code || '',
          qty: 1
        });
      }
    });

    saveStorage(CART_KEY, cart);
    updateCartBadge(true);
    openCartDrawer();
    showToast(`تمت إضافة "${bundle.title}" (${bundle.items.length} أجهزة) إلى السلة! 🎉`, 'success');
  }

  // ========================================================================
  // 5c. Verified Customer Reviews Strip (Google / Facebook)
  // ========================================================================
  function renderCustomerReviewsSection() {
    const sec = document.getElementById('reviewsSection');
    const wrap = document.getElementById('reviewsContentWrap');
    const aggBadge = document.getElementById('reviewsAggregateBadge');
    if (sec && storeConfig && storeConfig.reviewsEnabled === false) {
      sec.style.display = 'none';
      return;
    }
    if (sec) sec.style.display = '';
    if (!wrap) return;

    const reviews = (Array.isArray(customerReviewsList) ? customerReviewsList : [])
      .filter(r => r && r.author && r.text);

    const mapsHref = (storeConfig && storeConfig.googleMapsUrl && /^https?:\/\//i.test(storeConfig.googleMapsUrl))
      ? storeConfig.googleMapsUrl
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(companySettings.address || 'يعبد - الشارع الرئيسي')}`;
    const fbHref = (storeConfig && storeConfig.facebookUrl && /^https?:\/\//i.test(storeConfig.facebookUrl))
      ? storeConfig.facebookUrl
      : '';

    if (!reviews.length) {
      if (aggBadge) aggBadge.innerHTML = '';
      wrap.innerHTML = `
        <div class="reviews-invite-box">
          <div class="reviews-invite-copy">
            <h3>ثقتكم هي رأس مال معرضنا</h3>
            <p>اطّلع على تجارب زبائننا الحقيقية أو شاركنا تقييمك بعد الشراء عبر Google أو Facebook.</p>
          </div>
          <div class="reviews-invite-actions">
            <a href="${escapeAttr(mapsHref)}" target="_blank" rel="noopener" class="btn-review-link google">
              <span>⭐ تقييماتنا على Google</span>
            </a>
            ${fbHref ? `<a href="${escapeAttr(fbHref)}" target="_blank" rel="noopener" class="btn-review-link facebook"><span>👍 صفحتنا على Facebook</span></a>` : ''}
          </div>
        </div>
      `;
      return;
    }

    const avg = Math.round((reviews.reduce((s, r) => s + Math.min(5, Math.max(1, parseFloat(r.rating) || 5)), 0) / reviews.length) * 10) / 10;
    const avgStars = '★'.repeat(Math.round(avg)) + '☆'.repeat(Math.max(0, 5 - Math.round(avg)));

    if (aggBadge) {
      aggBadge.innerHTML = `
        <div class="reviews-agg-badge">
          <span class="reviews-agg-score num-en">${avg.toFixed(1)}</span>
          <div>
            <div class="reviews-stars" aria-label="تقييم ${avg} من 5">${avgStars}</div>
            <div class="reviews-agg-count">بناءً على ${reviews.length} تقييم موثّق</div>
          </div>
        </div>
      `;
    }

    wrap.innerHTML = `
      <div class="reviews-grid">
        ${reviews.map(r => {
          const stars = Math.min(5, Math.max(1, Math.round(parseFloat(r.rating) || 5)));
          const srcRaw = String(r.source || 'Google').toLowerCase();
          const isFb = srcRaw.includes('face') || srcRaw.includes('فيس');
          const srcLabel = isFb ? 'Facebook ✓' : 'Google ✓';
          return `
            <article class="review-card">
              <div class="review-card-head">
                <div class="review-author">${escapeHtml(r.author)}</div>
                <span class="review-source-pill ${isFb ? 'facebook' : 'google'}">${srcLabel}</span>
              </div>
              <div class="reviews-stars" aria-label="${stars} نجوم">${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}</div>
              <p class="review-text">"${escapeHtml(r.text)}"</p>
              ${r.date ? `<div class="review-date">${escapeHtml(r.date)}</div>` : ''}
            </article>
          `;
        }).join('')}
      </div>
    `;
  }

  // ========================================================================
  // 5d. Dynamic FAQ Section (Controlled from Admin Store Manager)
  // ========================================================================
  function renderFaqSection() {
    const sec = document.getElementById('faqSection');
    const wrap = document.getElementById('faqListWrap');
    if (!sec) return;
    if (storeConfig && storeConfig.faqEnabled === false) {
      sec.style.display = 'none';
      return;
    }
    sec.style.display = '';
    if (!wrap) return;
    const list = (Array.isArray(faqItemsList) ? faqItemsList : [])
      .filter(f => f && String(f.q || '').trim() && String(f.a || '').trim());
    if (!list.length) return;
    wrap.innerHTML = list.map((f, i) => `
      <details class="faq-item"${i === 0 ? ' open' : ''}>
        <summary>${escapeHtml(f.q)}</summary>
        <p>${escapeHtml(f.a)}</p>
      </details>
    `).join('');
  }

  // ========================================================================
  // 6. Featured Showroom Picks (Controlled from Admin Store Manager)
  // ========================================================================
  function renderFeaturedSection() {
    const sec = document.getElementById('featuredSection');
    const strip = document.getElementById('featuredStrip');
    if (!sec || !strip) return;

    if (featuredConfig.enabled === false) {
      sec.style.display = 'none';
      return;
    }

    if (featuredConfig.eyebrow) setText('featuredEyebrow', featuredConfig.eyebrow);
    if (featuredConfig.title) setText('featuredTitle', featuredConfig.title);
    if (featuredConfig.subtitle) setText('featuredSubtitle', featuredConfig.subtitle);

    const byId = new Map(allProducts.map(p => [String(p.id), p]));
    const manualIds = Array.isArray(featuredConfig.productIds) ? featuredConfig.productIds.map(String) : [];
    let picks = manualIds.map(id => byId.get(id)).filter(Boolean);

    if (featuredConfig.mode === 'manual') {
      if (picks.length === 0) {
        sec.style.display = 'none';
        return;
      }
    } else {
      // Auto mode: manual picks first, then fill up to 4 with in-stock products with images
      const pickedIds = new Set(picks.map(p => String(p.id)));
      const autoFill = allProducts.filter(p => !pickedIds.has(String(p.id)) && p.isAvailable && (p.thumb || p.image));
      picks = [...picks, ...autoFill].slice(0, Math.max(4, manualIds.length));
      if (picks.length < 2) {
        sec.style.display = 'none';
        return;
      }
    }

    sec.style.display = 'block';
    strip.innerHTML = picks.map(p => buildProductCardHtml(p, true)).join('');
  }

  // ========================================================================
  // 6b. Most Requested & Recently Viewed Horizontal Carousels
  // ========================================================================
  function renderPopularSection() {
    const sec = document.getElementById('popularSection');
    const strip = document.getElementById('popularStrip');
    if (!sec || !strip) return;
    if (storeConfig && storeConfig.popularEnabled === false) {
      sec.style.display = 'none';
      return;
    }

    const byId = new Map(allProducts.map(p => [String(p.id), p]));
    let picks = popularProductIds.map(id => byId.get(String(id))).filter(Boolean);

    // Fallback: if store has fewer than 3 ordered products yet, show top in-stock products with images
    if (picks.length < 3) {
      const used = new Set(picks.map(p => String(p.id)));
      const fallback = allProducts.filter(p => !used.has(String(p.id)) && p.isAvailable && (p.thumb || p.image));
      // Prefer products that have discounts or multiple images or higher stock
      fallback.sort((a, b) => {
        const scoreA = (getProductDiscountPct(a) > 0 ? 3 : 0) + ((Array.isArray(a.images) && a.images.length > 1) ? 2 : 0) + (a.warranty ? 1 : 0);
        const scoreB = (getProductDiscountPct(b) > 0 ? 3 : 0) + ((Array.isArray(b.images) && b.images.length > 1) ? 2 : 0) + (b.warranty ? 1 : 0);
        return scoreB - scoreA;
      });
      picks = [...picks, ...fallback].slice(0, 8);
    } else {
      picks = picks.slice(0, 10);
    }

    if (picks.length < 2) {
      sec.style.display = 'none';
      return;
    }

    sec.style.display = 'block';
    strip.innerHTML = picks.map(p => `<div class="h-carousel-item" role="listitem">${buildProductCardHtml(p)}</div>`).join('');
  }

  function recordRecentlyViewed(id) {
    const strId = String(id || '').trim();
    if (!strId) return;
    recentlyViewed = [strId, ...recentlyViewed.filter(x => String(x) !== strId)].slice(0, MAX_RECENT_ITEMS);
    saveStorage(RECENT_KEY, recentlyViewed);
    renderRecentSection();
  }

  function clearRecentlyViewed() {
    recentlyViewed = [];
    saveStorage(RECENT_KEY, recentlyViewed);
    renderRecentSection();
    showToast('تم مسح سجل المشاهدات الأخيرة');
  }

  function renderRecentSection() {
    const sec = document.getElementById('recentSection');
    const strip = document.getElementById('recentStrip');
    if (!sec || !strip) return;
    if (storeConfig && storeConfig.recentEnabled === false) {
      sec.style.display = 'none';
      return;
    }

    const byId = new Map(allProducts.map(p => [String(p.id), p]));
    const items = recentlyViewed.map(id => byId.get(String(id))).filter(Boolean);

    if (!items.length) {
      sec.style.display = 'none';
      strip.innerHTML = '';
      return;
    }

    sec.style.display = 'block';
    strip.innerHTML = items.map(p => `<div class="h-carousel-item" role="listitem">${buildProductCardHtml(p)}</div>`).join('');
  }

  function scrollCarouselStrip(stripId, direction) {
    const el = document.getElementById(stripId);
    if (!el) return;
    const step = Math.max(260, Math.round(el.clientWidth * 0.72));
    // RTL scrollLeft convention varies by browser; scrollBy handles negative/positive smoothly
    el.scrollBy({ left: direction * step, behavior: 'smooth' });
  }

  // ========================================================================
  // 7. Brands Section
  // ========================================================================
  function renderBrandsSection() {
    const sec = document.getElementById('brandsSection');
    const grid = document.getElementById('brandsGrid');
    if (!sec || !grid) return;

    if (!brandsList.length) {
      sec.style.display = 'none';
      return;
    }
    sec.style.display = 'block';

    let html = `
      <button type="button" class="brand-chip ${activeBrand === 'all' ? 'active' : ''}" onclick="filterByBrand('all')">
        ${svgIcon('i-sparkles', 'icon icon-sm')}
        <span>جميع الماركات</span>
      </button>
    `;

    html += brandsList.map(b => {
      const logo = b.logo ? `<img src="${escapeAttr(b.logo)}" alt="" loading="lazy">` : '';
      return `
        <button type="button" class="brand-chip ${activeBrand === b.name ? 'active' : ''}" data-brand="${escapeAttr(b.name)}" onclick="filterByBrand(this.dataset.brand)">
          ${logo}
          <span>${escapeHtml(b.name)}</span>
        </button>
      `;
    }).join('');

    grid.innerHTML = html;
  }

  // ========================================================================
  // 8. Filtering, Search Suggestions & Sorting
  // ========================================================================
  function filterByCategory(cat) {
    activeCategory = (activeCategory === cat) ? 'all' : cat;
    activeProductContext = null;
    renderCategoriesSection();
    applyFiltersAndSort();
    const target = document.getElementById('productsSection');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function filterByBrand(brand) {
    activeBrand = brand;
    activeProductContext = null;
    renderBrandsSection();
    applyFiltersAndSort();
  }

  function clearCategoryFilter() {
    activeCategory = 'all';
    renderCategoriesSection();
    applyFiltersAndSort();
  }

  function clearBrandFilter() {
    activeBrand = 'all';
    renderBrandsSection();
    applyFiltersAndSort();
  }

  function toggleInStockOnly() {
    // Removed button from storefront UI; kept as safe no-op for backward compatibility
    applyFiltersAndSort();
  }

  function filterInStockQuick() {
    const target = document.getElementById('productsSection');
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function handleSearchInput(val) {
    const wasSearching = document.body.classList.contains('store-search-mode');
    searchQuery = val || '';
    const dInput = document.getElementById('storeSearchInput');
    const mInput = document.getElementById('mobileSearchInput');
    if (dInput && dInput.value !== searchQuery) dInput.value = searchQuery;
    if (mInput && mInput.value !== searchQuery) mInput.value = searchQuery;

    const dClear = document.getElementById('searchClearBtn');
    const mClear = document.getElementById('mobileSearchClearBtn');
    if (dClear) dClear.classList.toggle('visible', Boolean(searchQuery));
    if (mClear) mClear.classList.toggle('visible', Boolean(searchQuery));

    const isSearching = Boolean(searchQuery.trim());
    document.body.classList.toggle('store-search-mode', isSearching);
    hideSearchSuggestions();
    if (isSearching && !wasSearching) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }

    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      applyFiltersAndSort();
    }, 90);
  }

  // Smart Arabic/English normalization, synonyms & typo-tolerant fuzzy search
  const SEARCH_SYNONYM_GROUPS = [
    ['تلفزيون', 'تلفاز', 'شاشه', 'شاشات', 'tv', 'television', 'سمارت'],
    ['ثلاجه', 'ثلاجات', 'براد', 'برادات', 'تلاجه', 'تلاجات', 'fridge', 'refrigerator'],
    ['فريزر', 'فريزرات', 'مجمد', 'مجمدات', 'ديب فريزر', 'freezer'],
    ['مكيف', 'مكيفات', 'كنديشن', 'كونديشن', 'كوندشن', 'كندشن', 'تكييف', 'سبليت', 'سبلت', 'ac', 'air conditioner', 'ايركونديشن'],
    ['جلايه', 'جلايات', 'غساله صحون', 'غساله اطباق', 'غسالات صحون', 'غساله جلي', 'dishwasher'],
    ['غساله', 'غسالات', 'غساله ملابس', 'اوتوماتيك', 'washer', 'washing machine'],
    ['نشافه', 'نشافات', 'مجفف', 'مجففات', 'مجففه', 'dryer'],
    ['طباخ', 'طباخات', 'غاز', 'غازات', 'بوتاجاز', 'بتوجاز', 'بوتجاز', 'موقد', 'stove', 'cooker'],
    ['فرن', 'افران', 'بلت ان', 'builtin', 'oven'],
    ['مايكروويف', 'مايكرويف', 'ميكروويف', 'ميكرويف', 'مايكرو', 'microwave'],
    ['مكنسه', 'مكانس', 'vacuum', 'هوفر', 'hoover'],
    ['مكواه', 'مكوايه', 'مكوي', 'كاويه', 'كوي', 'iron'],
    ['خلاط', 'خلاطات', 'خفاقه', 'مطحنه', 'كبه', 'محضره طعام', 'blender', 'mixer'],
    ['عجانه', 'عجان', 'stand mixer'],
    ['قلايه هوائيه', 'ايرفراير', 'air fryer', 'airfryer', 'مقلاه هوائيه'],
    ['غلايه', 'كيتل', 'كتل', 'ابريق كهربائي', 'kettle'],
    ['دفايه', 'دفايات', 'مدفاه', 'صوبه', 'هيتر', 'heater'],
    ['سخان', 'بويلر', 'سخان مياه', 'water heater'],
    ['مروحه', 'مراوح', 'fan'],
    ['كولر', 'مبرد مياه', 'مبرد ماء', 'براد ماء', 'dispenser', 'water cooler'],
    ['شفاط', 'مدخنه', 'hood'],
    ['lg', 'ال جي', 'الجي', 'لج'],
    ['samsung', 'سامسونج', 'سامسونغ', 'سمسونج', 'سامسونق'],
    ['bosch', 'بوش'],
    ['beko', 'بيكو'],
    ['midea', 'ميديا'],
    ['gree', 'جري', 'غري'],
    ['tcl', 'تي سي ال'],
    ['hisense', 'هايسنس'],
    ['haier', 'هاير'],
    ['sharp', 'شارب'],
    ['panasonic', 'باناسونيك', 'بناسونيك'],
    ['philips', 'فيليبس', 'فليبس'],
    ['kenwood', 'كينوود', 'كينود'],
    ['braun', 'براون'],
    ['tefal', 'تيفال'],
    ['delonghi', 'ديلونجي', 'ديلونغي'],
    ['electrolux', 'الكترولوكس'],
    ['whirlpool', 'ويرلبول'],
    ['indesit', 'اندست', 'اندسيت'],
    ['ariston', 'اريستون'],
    ['toshiba', 'توشيبا'],
    ['hitachi', 'هيتاشي'],
    ['sony', 'سوني'],
    ['vestel', 'فستل', 'فيستل'],
    ['fagor', 'فاغور', 'فاجور'],
    ['aux', 'اوكس'],
    ['hoover', 'هوفر'],
    ['candy', 'كاندي'],
    ['zanker', 'زانكر'],
    ['zanussi', 'زانوسي']
  ];

  function normalizeSearchText(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/[^\u0600-\u06FFa-z0-9\s/+.-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const NORMALIZED_SYNONYM_GROUPS = SEARCH_SYNONYM_GROUPS.map(group =>
    Array.from(new Set(group.map(term => normalizeSearchText(term)).filter(Boolean)))
  );

  function stripArabicDefinite(token) {
    if (token && token.length > 3 && token.startsWith('ال')) {
      return token.slice(2);
    }
    return token;
  }

  function levenshteinBounded(a, b, maxDist) {
    if (a === b) return 0;
    const lenA = a.length;
    const lenB = b.length;
    if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
    let prev = new Array(lenB + 1);
    let curr = new Array(lenB + 1);
    for (let j = 0; j <= lenB; j++) prev[j] = j;
    for (let i = 1; i <= lenA; i++) {
      curr[0] = i;
      let rowMin = curr[0];
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= lenB; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        curr[j] = val;
        if (val < rowMin) rowMin = val;
      }
      if (rowMin > maxDist) return maxDist + 1;
      const tmp = prev; prev = curr; curr = tmp;
    }
    return prev[lenB];
  }

  function getSynonymExpansions(normPhrase) {
    const expansions = new Set();
    if (!normPhrase) return expansions;
    const stripped = stripArabicDefinite(normPhrase);
    const matchesPhrase = (term) => {
      if (term === normPhrase || term === stripped) return true;
      if (normPhrase.length >= 4 && term.length >= 4 && levenshteinBounded(normPhrase, term, 1) <= 1) return true;
      return false;
    };
    NORMALIZED_SYNONYM_GROUPS.forEach(group => {
      if (group.some(matchesPhrase)) {
        group.forEach(t => expansions.add(t));
      }
    });
    return expansions;
  }

  function scoreProductSearch(product, rawQuery) {
    const qNorm = normalizeSearchText(rawQuery);
    if (!qNorm) return { matched: true, score: 0, smartMatched: false };

    const rawHay = `${product.name || ''} ${product.brand || ''} ${product.code || ''} ${product.category || ''} ${product.description || ''}`;
    const hayNorm = normalizeSearchText(rawHay);
    const nameNorm = normalizeSearchText(product.name || '');
    const brandNorm = normalizeSearchText(product.brand || '');
    const catNorm = normalizeSearchText(product.category || '');
    const codeNorm = normalizeSearchText(product.code || '');

    // Fast exact substring hit on full normalized query
    if (hayNorm.includes(qNorm)) {
      let score = 120;
      if (codeNorm && codeNorm === qNorm) score = 200;
      else if (nameNorm.startsWith(qNorm)) score = 170;
      else if (nameNorm.includes(qNorm)) score = 150;
      else if (brandNorm.includes(qNorm)) score = 140;
      else if (catNorm.includes(qNorm)) score = 135;
      return { matched: true, score, smartMatched: false };
    }

    // Check full-phrase synonym match (e.g. "غسالة صحون" -> "جلاية", "تلفزيون" -> "شاشة")
    const phraseSynonyms = getSynonymExpansions(qNorm);
    // Avoid matching plain "غساله" synonyms against dishwasher queries
    const isDishwasherQuery = qNorm.includes('جلاي') || (qNorm.includes('غسال') && (qNorm.includes('صحون') || qNorm.includes('اطباق') || qNorm.includes('جلي'))) || qNorm.includes('dishwasher');
    if (phraseSynonyms.size > 0) {
      let synHit = false;
      for (const syn of phraseSynonyms) {
        if (hayNorm.includes(syn)) {
          if (isDishwasherQuery && (syn === 'غساله' || syn === 'غسالات' || syn === 'washer')) continue;
          synHit = true;
          break;
        }
      }
      if (synHit) {
        const nameHit = Array.from(phraseSynonyms).some(s => nameNorm.includes(s) || catNorm.includes(s));
        return { matched: true, score: nameHit ? 105 : 90, smartMatched: true };
      }
    }

    // Tokenize haystack for word/prefix/fuzzy checks
    const hayTokens = Array.from(new Set(
      hayNorm.split(/\s+/).filter(Boolean).flatMap(t => {
        const st = stripArabicDefinite(t);
        return st !== t ? [t, st] : [t];
      })
    ));

    // Tokenize query; detect multi-word synonym phrases inside query
    const qTokens = qNorm.split(/\s+/).filter(Boolean);
    if (!qTokens.length) return { matched: false, score: 0, smartMatched: false };

    let totalScore = 0;
    let smartUsed = false;

    for (let i = 0; i < qTokens.length; i++) {
      const rawTok = qTokens[i];
      const tok = stripArabicDefinite(rawTok);
      // Combine with next token if they form a known compound synonym phrase (e.g. "غساله صحون", "ال جي")
      if (i + 1 < qTokens.length) {
        const pair = `${rawTok} ${qTokens[i + 1]}`;
        const pairSyns = getSynonymExpansions(pair);
        if (pairSyns.size > 0) {
          let pairMatched = false;
          for (const syn of pairSyns) {
            if (hayNorm.includes(syn)) {
              pairMatched = true;
              break;
            }
          }
          if (pairMatched) {
            totalScore += 95;
            smartUsed = true;
            i++; // consume next token
            continue;
          }
        }
      }

      // Skip standalone generic "غساله" requirement if paired with "صحون" which matches "جلايه"
      if (isDishwasherQuery && (tok === 'غساله' || tok === 'غسالات' || tok === 'صحون' || tok === 'اطباق' || tok === 'جلي')) {
        const dishSyns = getSynonymExpansions('جلايه');
        const hitDish = Array.from(dishSyns).some(s => hayNorm.includes(s));
        if (hitDish) {
          totalScore += 60;
          smartUsed = true;
          continue;
        }
      }

      // Direct token match
      if (hayNorm.includes(tok) || hayNorm.includes(rawTok)) {
        totalScore += (nameNorm.includes(tok) || brandNorm.includes(tok) || catNorm.includes(tok)) ? 75 : 55;
        continue;
      }

      // Synonym expansion match for this token
      const tokSyns = getSynonymExpansions(tok);
      let matchedSyn = false;
      for (const syn of tokSyns) {
        if (syn && (hayNorm.includes(syn) || (syn.length >= 3 && hayTokens.some(ht => ht.includes(syn))))) {
          totalScore += 62;
          smartUsed = true;
          matchedSyn = true;
          break;
        }
      }
      if (matchedSyn) continue;

      // Fuzzy match (typo tolerance) for tokens of length >= 3
      const maxDist = tok.length >= 6 ? 2 : (tok.length >= 3 ? 1 : 0);
      let bestDist = maxDist + 1;
      if (maxDist > 0) {
        for (const ht of hayTokens) {
          if (ht.length < 2) continue;
          const d = levenshteinBounded(tok, ht, maxDist);
          if (d < bestDist) {
            bestDist = d;
            if (d === 1) break;
          }
        }
      }
      if (bestDist <= maxDist) {
        totalScore += bestDist === 1 ? 48 : 36;
        smartUsed = true;
        continue;
      }

      // Also check fuzzy match against any synonym token
      if (maxDist > 0 && tokSyns.size > 0) {
        let synFuzzy = false;
        for (const syn of tokSyns) {
          if (syn.length < 4 || syn.includes(' ')) continue;
          if (hayTokens.some(ht => levenshteinBounded(syn, ht, 1) <= 1)) {
            synFuzzy = true;
            break;
          }
        }
        if (synFuzzy) {
          totalScore += 42;
          smartUsed = true;
          continue;
        }
      }

      // Token did not match at all
      return { matched: false, score: 0, smartMatched: false };
    }

    return { matched: true, score: totalScore, smartMatched: smartUsed };
  }

  let lastSearchUsedSmartMatch = false;

  function renderSearchSuggestions(qRaw) {
    const box = document.getElementById('searchSuggestions');
    if (!box) return;
    const q = (qRaw || '').trim();
    if (q.length < 1) {
      box.classList.remove('open');
      box.innerHTML = '';
      return;
    }

    const scored = [];
    let anySmart = false;
    for (const p of allProducts) {
      const res = scoreProductSearch(p, q);
      if (res.matched) {
        scored.push({ product: p, score: res.score, smartMatched: res.smartMatched });
        if (res.smartMatched) anySmart = true;
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const matches = scored.map(x => x.product);

    if (!matches.length) {
      box.innerHTML = `<div style="padding:14px;text-align:center;font-size:0.83rem;color:var(--muted)">لا توجد نتائج مطابقة لـ "${escapeHtml(qRaw)}"<br><span style="font-size:0.75rem;opacity:0.8">جرّب مثلاً: ثلاجة، براد، تلفزيون، شاشة، مكيف، كنديشن، جلاية</span></div>`;
      box.classList.add('open');
      return;
    }

    const smartHintHtml = anySmart
      ? `<div class="suggest-smart-hint">${svgIcon('i-sparkles', 'icon icon-sm')}<span>بحث ذكي: يشمل المرادفات وتصحيح الأخطاء الإملائية</span></div>`
      : '';

    const top = matches.slice(0, 6);
    const itemsHtml = top.map(p => {
      const img = p.thumb || p.image || '';
      const thumb = img
        ? `<img class="suggest-thumb" src="${escapeAttr(img)}" alt="" loading="lazy">`
        : `<div class="suggest-thumb" style="display:grid;place-items:center;color:var(--subtle)">${svgIcon('i-appliance', 'icon icon-sm')}</div>`;
      return `
        <button type="button" class="suggest-item" data-id="${escapeAttr(p.id)}" onclick="hideSearchSuggestions(); openQuickView(this.dataset.id);">
          ${thumb}
          <div class="suggest-info">
            <div class="suggest-name">${escapeHtml(p.name)}</div>
            <div class="suggest-meta">${escapeHtml(p.brand || '')} ${p.category ? '• ' + escapeHtml(p.category) : ''}</div>
          </div>
          <div class="suggest-price">${Math.round(parseFloat(p.sellPrice) || 0).toLocaleString('en-US')}</div>
        </button>
      `;
    }).join('');

    box.innerHTML = smartHintHtml + itemsHtml + `
      <button type="button" class="suggest-footer" onclick="hideSearchSuggestions(); document.getElementById('productsSection')?.scrollIntoView({behavior:'smooth'});">
        <span>عرض جميع النتائج (${matches.length})</span>
        ${svgIcon('i-arrow-left', 'icon icon-sm')}
      </button>
    `;
    box.classList.add('open');
  }

  function showSearchSuggestions() {
    // Full-page search focus mode shows results directly on the page without a blocking dropdown
    if (searchQuery.trim().length > 0) {
      hideSearchSuggestions();
      return;
    }
  }

  function hideSearchSuggestions() {
    const box = document.getElementById('searchSuggestions');
    if (box) box.classList.remove('open');
  }

  function handleSearchKeydown(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      hideSearchSuggestions();
      applyFiltersAndSort();
      if (searchQuery.trim()) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } else if (e.key === 'Escape' && searchQuery.trim()) {
      e.preventDefault();
      clearSearch();
    }
  }

  function clearSearch() {
    searchQuery = '';
    lastSearchUsedSmartMatch = false;
    const dInput = document.getElementById('storeSearchInput');
    const mInput = document.getElementById('mobileSearchInput');
    if (dInput) dInput.value = '';
    if (mInput) mInput.value = '';
    document.getElementById('searchClearBtn')?.classList.remove('visible');
    document.getElementById('mobileSearchClearBtn')?.classList.remove('visible');
    document.body.classList.remove('store-search-mode');
    hideSearchSuggestions();
    applyFiltersAndSort();
  }

  let priceRangeDebounceTimer = null;

  function setQuickFilter(key) {
    activeQuickFilter = key || 'all';
    document.querySelectorAll('.qf-chip[data-qf]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.qf === activeQuickFilter);
    });
    applyFiltersAndSort();
  }

  function handlePriceRangeInput() {
    clearTimeout(priceRangeDebounceTimer);
    priceRangeDebounceTimer = setTimeout(() => {
      priceFilterMin = (document.getElementById('priceMinInput')?.value || '').trim();
      priceFilterMax = (document.getElementById('priceMaxInput')?.value || '').trim();
      applyFiltersAndSort();
    }, 180);
  }

  function setCatalogViewMode(mode) {
    catalogViewMode = mode === 'list' ? 'list' : 'grid';
    try { localStorage.setItem('aboramez_store_view_v1', catalogViewMode); } catch (_) {}
    const grid = document.getElementById('productsGrid');
    if (grid) grid.classList.toggle('list-view', catalogViewMode === 'list');
    document.getElementById('viewGridBtn')?.classList.toggle('active', catalogViewMode === 'grid');
    document.getElementById('viewListBtn')?.classList.toggle('active', catalogViewMode === 'list');
  }

  function clearAllFilters() {
    activeCategory = 'all';
    activeBrand = 'all';
    activeQuickFilter = 'all';
    priceFilterMin = '';
    priceFilterMax = '';
    const minEl = document.getElementById('priceMinInput');
    const maxEl = document.getElementById('priceMaxInput');
    if (minEl) minEl.value = '';
    if (maxEl) maxEl.value = '';
    document.querySelectorAll('.qf-chip[data-qf]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.qf === 'all');
    });
    clearSearch();
    renderCategoriesSection();
    renderBrandsSection();
    applyFiltersAndSort();
  }

  function applyFiltersAndSort() {
    storeCurrentPage = 1;
    const q = searchQuery.trim();
    const isSearching = Boolean(q);
    document.body.classList.toggle('store-search-mode', isSearching);
    const sortVal = document.getElementById('sortSelect')?.value || 'default';
    const scoreMap = new Map();
    lastSearchUsedSmartMatch = false;

    const minP = priceFilterMin !== '' && Number.isFinite(Number(priceFilterMin)) ? Number(priceFilterMin) : null;
    const maxP = priceFilterMax !== '' && Number.isFinite(Number(priceFilterMax)) ? Number(priceFilterMax) : null;

    filteredProducts = allProducts.filter(p => {
      if (activeCategory !== 'all' && p.category !== activeCategory) return false;
      if (activeBrand !== 'all' && p.brand !== activeBrand) return false;

      const price = parseFloat(p.sellPrice) || 0;
      const qty = typeof p.stockQty === 'number' ? p.stockQty : (p.inStock === false ? 0 : 1);
      const hasOffer = Boolean(p.isOffer || p.hasOffer || (p.originalPrice && parseFloat(p.originalPrice) > price) || (p.comparePrice && parseFloat(p.comparePrice) > price));

      if (activeQuickFilter === 'instock' && (p.inStock === false || qty <= 0)) return false;
      if (activeQuickFilter === 'offer' && !hasOffer) return false;
      if (activeQuickFilter === 'under500' && price >= 500) return false;
      if (activeQuickFilter === 'mid' && (price < 500 || price > 1500)) return false;
      if (activeQuickFilter === 'over1500' && price <= 1500) return false;

      if (minP !== null && price < minP) return false;
      if (maxP !== null && price > maxP) return false;

      if (q) {
        const res = scoreProductSearch(p, q);
        if (!res.matched) return false;
        scoreMap.set(String(p.id), res.score);
        if (res.smartMatched) lastSearchUsedSmartMatch = true;
      }
      return true;
    });

    if (sortVal === 'price-asc') {
      filteredProducts.sort((a, b) => (parseFloat(a.sellPrice) || 0) - (parseFloat(b.sellPrice) || 0));
    } else if (sortVal === 'price-desc') {
      filteredProducts.sort((a, b) => (parseFloat(b.sellPrice) || 0) - (parseFloat(a.sellPrice) || 0));
    } else if (sortVal === 'name-asc') {
      filteredProducts.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ar'));
    } else if (q) {
      filteredProducts.sort((a, b) => (scoreMap.get(String(b.id)) || 0) - (scoreMap.get(String(a.id)) || 0));
    }

    if (isSearching) {
      const fTitle = document.getElementById('searchFocusTitle');
      const fSub = document.getElementById('searchFocusSub');
      if (fTitle) fTitle.textContent = `نتائج البحث عن: «${q}»`;
      if (fSub) {
        if (filteredProducts.length > 0) {
          fSub.textContent = `تم العثور على ${filteredProducts.length} ${filteredProducts.length === 1 ? 'جهاز مطابق' : 'أجهزة مطابقة'}${lastSearchUsedSmartMatch ? ' (يشمل البحث الذكي والمرادفات)' : ''}`;
        } else {
          fSub.textContent = 'لم يتم العثور على أجهزة مطابقة تماماً — جرّب كلمة أخرى مثل: ثلاجة، غسالة، شاشة، مكيف';
        }
      }
    }

    renderActiveFilterTags();
    renderProductsGrid();
    updateSmartFloatingWa();
  }

  function renderActiveFilterTags() {
    const wrap = document.getElementById('activeFiltersWrap');
    if (!wrap) return;
    const chips = [];

    if (activeCategory !== 'all') {
      chips.push(`
        <span class="active-chip">
          <span>القسم: ${escapeHtml(activeCategory)}</span>
          <button type="button" onclick="clearCategoryFilter()" aria-label="إزالة تصفية القسم">${svgIcon('i-x', 'icon icon-sm')}</button>
        </span>
      `);
    }
    if (activeBrand !== 'all') {
      chips.push(`
        <span class="active-chip">
          <span>الماركة: ${escapeHtml(activeBrand)}</span>
          <button type="button" onclick="clearBrandFilter()" aria-label="إزالة تصفية الماركة">${svgIcon('i-x', 'icon icon-sm')}</button>
        </span>
      `);
    }
    if (searchQuery.trim()) {
      chips.push(`
        <span class="active-chip">
          <span>بحث: "${escapeHtml(searchQuery.trim())}"${lastSearchUsedSmartMatch ? ' ✨' : ''}</span>
          <button type="button" onclick="clearSearch()" aria-label="مسح البحث">${svgIcon('i-x', 'icon icon-sm')}</button>
        </span>
      `);
    }

    wrap.innerHTML = chips.join('');
  }

  // ========================================================================
  // 9. Product Cards & Grid
  // ========================================================================
  function isWishlisted(id) {
    return wishlist.some(itemId => String(itemId) === String(id));
  }

  function getProductGallery(p) {
    const out = [];
    const push = (src) => {
      const s = String(src || '').trim();
      if (s && !out.includes(s)) out.push(s);
    };
    if (Array.isArray(p.images)) p.images.forEach(push);
    if (p.image) push(p.image);
    return out;
  }

  function getGalleryViewLabel(idx) {
    const labels = ['أمامي', 'جانبي', 'مواصفات', 'تفاصيل'];
    return labels[idx] || `صورة ${idx + 1}`;
  }

  function switchCardImage(btn, event) {
    if (event) event.stopPropagation();
    const src = btn?.dataset?.src;
    if (!src) return;
    const stage = btn.closest('.product-stage');
    if (!stage) return;
    const mainImg = stage.querySelector('.card-main-img');
    if (mainImg && mainImg.getAttribute('src') !== src) {
      mainImg.style.opacity = '0.45';
      mainImg.src = src;
      mainImg.dataset.full = src;
      mainImg.dataset.triedFull = '1';
      requestAnimationFrame(() => { mainImg.style.opacity = '1'; });
    }
    stage.querySelectorAll('.card-mini-thumb').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  }

  function handleStageZoomMove(event, stage) {
    if (!stage || prefersReducedMotion) return;
    if (window.matchMedia && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const img = stage.querySelector('.card-main-img, #pdMainImg');
    if (!img) return;
    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const xPct = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100));
    const yPct = Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100));
    img.style.transformOrigin = `${xPct.toFixed(1)}% ${yPct.toFixed(1)}%`;
    stage.classList.add('is-hover-zoom');
  }

  function resetStageZoom(stage) {
    if (!stage) return;
    stage.classList.remove('is-hover-zoom');
    const img = stage.querySelector('.card-main-img, #pdMainImg');
    if (img && !stage.classList.contains('zoomed')) {
      img.style.transformOrigin = '50% 50%';
    }
  }

  function getAvailabilityBadgeHtml(p) {
    const stock = parseInt(p.stock);
    const isAvail = Boolean(p.isAvailable);
    if (p.isPreOrder || p.preOrder) {
      return '<span class="status-pill preorder">حجز مسبق</span>';
    }
    if (!isAvail) {
      return '<span class="status-pill special">على الطلب</span>';
    }
    if (!isNaN(stock) && stock > 0 && stock <= 3) {
      return `<span class="status-pill low-stock">آخر ${stock === 1 ? 'قطعة' : 'قطع'}</span>`;
    }
    return '<span class="status-pill in-stock">متوفر الآن</span>';
  }

  function buildProductCardHtml(p) {
    const priceFormatted = formatMoney(p.sellPrice);
    const pricePlain = formatMoneyPlain(p.sellPrice);
    const oldPrice = getProductOldPrice(p);
    const discountPct = getProductDiscountPct(p);
    const gallery = getProductGallery(p);
    const fullImg = gallery[0] || p.image || '';
    const img = p.thumb || fullImg;
    const isAvail = Boolean(p.isAvailable);
    const wishActive = isWishlisted(p.id);
    const cmpActive = isInCompare(p.id);
    const iconId = getCategoryIconId(p.category);
    const warrantyText = String(p.warranty || '').trim();
    const isOfficialWarranty = /وكيل|رسمية|معتمد/.test(warrantyText);
    const displayWarranty = warrantyText || '';

    const waMsg = `مرحباً ${companySettings.name}،\nأود ${isAvail ? 'طلب' : 'الاستفسار عن'} الجهاز التالي عبر المتجر:\nالصنف: ${p.name}\nالماركة: ${p.brand || 'عام'}\nالكود: ${p.code || '--'}\nالسعر: ${pricePlain}\nالرابط: ${window.location.origin}/p/${encodeURIComponent(p.id)}`;
    const waUrl = buildWaUrl(waMsg);

    const mediaHtml = img
      ? `<img class="card-main-img" src="${escapeAttr(img)}" alt="${escapeAttr(p.name)}" loading="lazy" decoding="async" data-full="${escapeAttr(fullImg)}" data-fallback-icon="${iconId}" onerror="handleProductImgError(this)">`
      : `<div class="product-img-fallback">${svgIcon(iconId, '')}</div>`;

    const miniGalleryHtml = gallery.length > 1
      ? `<div class="card-mini-gallery" onclick="event.stopPropagation()">
          ${gallery.slice(0, 4).map((src, idx) => `
            <button type="button" class="card-mini-thumb ${idx === 0 ? 'active' : ''}" data-src="${escapeAttr(src)}" onclick="switchCardImage(this, event)" onmouseenter="switchCardImage(this, event)" aria-label="${escapeAttr(getGalleryViewLabel(idx))}" title="${escapeAttr(getGalleryViewLabel(idx))}">
              <img src="${escapeAttr(src)}" alt="" loading="lazy">
            </button>
          `).join('')}
          ${gallery.length > 4 ? `<span class="card-mini-more num-en">+${gallery.length - 4}</span>` : ''}
        </div>`
      : '';

    const primaryActionHtml = isAvail
      ? `<button type="button" class="btn-card-add" data-id="${escapeAttr(p.id)}" onclick="addToCart(this.dataset.id)">
          ${svgIcon('i-cart', 'icon icon-sm')}
          <span>أضف للسلة</span>
        </button>`
      : `<button type="button" class="btn-card-restock" data-id="${escapeAttr(p.id)}" onclick="openRestockModal(this.dataset.id)">
          ${svgIcon('i-bell', 'icon icon-sm')}
          <span>نبّهني عند التوفر</span>
        </button>`;

    return `
      <article class="product-card" data-product-id="${escapeAttr(p.id)}">
        <div class="product-stage" data-id="${escapeAttr(p.id)}" onclick="openQuickView(this.dataset.id)" onmousemove="handleStageZoomMove(event, this)" onmouseleave="resetStageZoom(this)">
          <div class="product-badges">
            ${getAvailabilityBadgeHtml(p)}
            ${discountPct > 0 ? `<span class="status-pill discount">توفير <span class="num-en">${discountPct}%</span></span>` : ''}
          </div>

          <div class="product-tools" onclick="event.stopPropagation()">
            <button type="button" class="tool-btn wish-btn ${wishActive ? 'wish-active' : ''}" data-id="${escapeAttr(p.id)}" onclick="toggleWishlist(this.dataset.id)" aria-label="${wishActive ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة'}" aria-pressed="${wishActive}">
              ${svgIcon('i-heart', 'icon icon-sm')}
            </button>
            <button type="button" class="tool-btn qv-btn" data-id="${escapeAttr(p.id)}" onclick="openQuickView(this.dataset.id)" aria-label="معاينة سريعة">
              ${svgIcon('i-eye', 'icon icon-sm')}
            </button>
          </div>

          ${mediaHtml}
          ${miniGalleryHtml}
        </div>

        <div class="product-body">
          <div class="product-head">
            <div class="product-brand-row">
              <span class="product-brand">${escapeHtml(p.brand && p.brand !== 'عام' ? p.brand : (p.category || 'معرض أبو رامز'))}</span>
              ${p.code ? `<span class="product-code">${escapeHtml(p.code)}</span>` : ''}
            </div>
            <h3 class="product-title" data-id="${escapeAttr(p.id)}" onclick="openQuickView(this.dataset.id)" title="${escapeAttr(p.name)}">${escapeHtml(p.name)}</h3>
            <div class="product-warranty-slot">
              ${displayWarranty
                ? `<span class="product-warranty-tag ${isOfficialWarranty ? 'official' : ''}">${svgIcon('i-shield', 'icon icon-sm')}<span>${escapeHtml(displayWarranty)}</span></span>`
                : `<span class="product-warranty-tag placeholder" aria-hidden="true"></span>`}
            </div>
          </div>

          <div class="product-footer">
            <div class="product-price-wrap">
              <div class="price-current">${priceFormatted}</div>
              ${oldPrice ? `<span class="price-old">${oldPrice.toLocaleString('en-US')}</span>` : ''}
            </div>

            <div class="product-actions">
              ${primaryActionHtml}
              <a href="${escapeAttr(waUrl)}" target="_blank" rel="noopener" class="btn-card-wa" aria-label="طلب سريع عبر واتساب" title="طلب سريع عبر واتساب">
                ${svgIcon('i-wa', 'icon icon-md')}
              </a>
            </div>
            <button type="button" class="btn-card-compare cmp-btn ${cmpActive ? 'cmp-active' : ''}" data-id="${escapeAttr(p.id)}" data-label-mode="card" onclick="toggleCompare(this.dataset.id)" aria-pressed="${cmpActive}">
              ${svgIcon(cmpActive ? 'i-check' : 'i-compare', 'icon icon-sm')}
              <span class="cmp-btn-label">${cmpActive ? 'مُضاف للمقارنة' : 'مقارنة'}</span>
            </button>
          </div>
        </div>
      </article>
    `;
  }

  function handleProductImgError(img) {
    const full = img.dataset.full;
    if (full && img.src !== full && !img.dataset.triedFull) {
      img.dataset.triedFull = '1';
      img.src = full;
      return;
    }
    const iconId = img.dataset.fallbackIcon || 'i-appliance';
    const wrap = img.parentElement;
    if (wrap) {
      const fb = document.createElement('div');
      fb.className = 'product-img-fallback';
      fb.innerHTML = svgIcon(iconId, '');
      img.replaceWith(fb);
    }
  }

  function renderProductsGrid() {
    const grid = document.getElementById('productsGrid');
    const countEl = document.getElementById('prodsCountText');
    if (!grid) return;

    if (countEl) {
      countEl.innerHTML = `المعروض الآن: <span class="num-en">${filteredProducts.length.toLocaleString('en-US')}</span> صنف`;
    }

    if (!filteredProducts.length) {
      grid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">${svgIcon('i-search', 'icon icon-lg')}</div>
          <h3>لم نجد أجهزة مطابقة لبحثك</h3>
          <p>جرّب كلمات بحث أخرى أو ألغِ التصفية المفعّلة لعرض كافة الموديلات المتوفرة.</p>
          <button type="button" class="btn-outline-pill" onclick="clearAllFilters()">عرض كافة الأصناف</button>
        </div>
      `;
      return;
    }

    const slice = filteredProducts.slice(0, storeCurrentPage * STORE_PAGE_SIZE);
    const cardsHtml = slice.map(buildProductCardHtml).join('');
    const remaining = filteredProducts.length - slice.length;

    const loadMoreHtml = remaining > 0
      ? `<div class="load-more-wrap">
          <button type="button" class="btn-load-more" onclick="loadMoreStoreProducts()">
            <span>عرض المزيد (<span class="num-en">${remaining.toLocaleString('en-US')}</span> صنف)</span>
            ${svgIcon('i-chevron-down', 'icon icon-sm')}
          </button>
        </div>`
      : '';

    grid.innerHTML = cardsHtml + loadMoreHtml;
  }

  function loadMoreStoreProducts() {
    storeCurrentPage++;
    renderProductsGrid();
  }

  // ========================================================================
  // 10. Wishlist (Favorites)
  // ========================================================================
  function toggleWishlist(id) {
    const strId = String(id);
    const idx = wishlist.findIndex(x => String(x) === strId);
    let added = false;

    if (idx === -1) {
      wishlist.push(strId);
      added = true;
      showToast('تمت الإضافة إلى المفضلة');
    } else {
      wishlist.splice(idx, 1);
      showToast('تمت الإزالة من المفضلة');
    }

    saveStorage(WISH_KEY, wishlist);
    updateWishlistBadge(true);

    // Sync heart buttons on page without full re-render
    document.querySelectorAll(`.wish-btn[data-id="${CSS.escape(strId)}"]`).forEach(btn => {
      btn.classList.toggle('wish-active', added);
      btn.setAttribute('aria-pressed', String(added));
      btn.setAttribute('aria-label', added ? 'إزالة من المفضلة' : 'إضافة إلى المفضلة');
    });

    if (document.getElementById('wishlistDrawer')?.classList.contains('active')) {
      renderWishlist();
    }
  }

  function updateWishlistBadge(bump = false) {
    const badge = document.getElementById('headerWishCount');
    if (!badge) return;
    badge.textContent = wishlist.length;
    badge.classList.toggle('empty', wishlist.length === 0);
    if (bump) triggerBump(badge);
  }

  function openWishlistDrawer() {
    closeAllDrawers(true);
    setOverlayLock(true);
    document.getElementById('wishlistDrawer')?.classList.add('active');
    renderWishlist();
  }

  function closeWishlistDrawer() {
    document.getElementById('wishlistDrawer')?.classList.remove('active');
    syncBackdrop();
  }

  function renderWishlist() {
    const body = document.getElementById('wishlistBody');
    if (!body) return;

    const items = wishlist
      .map(id => allProducts.find(p => String(p.id) === String(id)))
      .filter(Boolean);

    if (!items.length) {
      body.innerHTML = `
        <div class="drawer-empty">
          <div class="drawer-empty-icon">${svgIcon('i-heart', 'icon icon-lg')}</div>
          <h3>قائمة المفضلة فارغة</h3>
          <p>اضغط على أيقونة القلب على أي جهاز لحفظه والرجوع إليه لاحقاً بسهولة.</p>
          <button type="button" class="btn-outline-pill" onclick="closeWishlistDrawer()">تصفّح الأجهزة</button>
        </div>
      `;
      return;
    }

    body.innerHTML = items.map(p => {
      const img = p.thumb || p.image || '';
      const thumbHtml = img
        ? `<img class="cart-thumb" src="${escapeAttr(img)}" alt="${escapeAttr(p.name)}" loading="lazy">`
        : `<div class="cart-thumb" style="display:grid;place-items:center;color:var(--subtle)">${svgIcon(getCategoryIconId(p.category), 'icon icon-md')}</div>`;
      return `
        <div class="cart-row">
          ${thumbHtml}
          <div class="cart-meta">
            <div class="cart-item-name" style="cursor:pointer" data-id="${escapeAttr(p.id)}" onclick="closeWishlistDrawer(); openQuickView(this.dataset.id);">${escapeHtml(p.name)}</div>
            <div class="cart-item-price">${formatMoney(p.sellPrice)}</div>
            <div style="margin-top:8px;display:flex;gap:6px">
              <button type="button" class="btn-card-add" style="height:32px;font-size:0.75rem;padding-inline:12px" data-id="${escapeAttr(p.id)}" onclick="addToCart(this.dataset.id)">
                ${svgIcon('i-cart', 'icon icon-sm')}
                <span>أضف للسلة</span>
              </button>
            </div>
          </div>
          <button type="button" class="cart-remove-btn" data-id="${escapeAttr(p.id)}" onclick="toggleWishlist(this.dataset.id)" aria-label="إزالة من المفضلة">
            ${svgIcon('i-trash', 'icon icon-sm')}
          </button>
        </div>
      `;
    }).join('');
  }

  // ========================================================================
  // 10b. Product Comparison (Side-by-Side up to 3 Products)
  // ========================================================================
  function isInCompare(id) {
    return compareList.some(itemId => String(itemId) === String(id));
  }

  function syncCompareButtonUI(strId, active) {
    document.querySelectorAll(`.cmp-btn[data-id="${CSS.escape(strId)}"]`).forEach(btn => {
      btn.classList.toggle('cmp-active', active);
      btn.setAttribute('aria-pressed', String(active));
      const mode = btn.dataset.labelMode || 'card';
      const labelEl = btn.querySelector('.cmp-btn-label');
      const useEl = btn.querySelector('use');
      if (useEl) useEl.setAttribute('href', active ? '#i-check' : '#i-compare');
      if (labelEl) {
        if (mode === 'detail') {
          labelEl.textContent = active ? 'مُضاف للمقارنة (اضغط للإزالة)' : 'مقارنة هذا الجهاز مع جهاز آخر';
        } else {
          labelEl.textContent = active ? 'مُضاف للمقارنة' : 'مقارنة';
        }
      }
    });
  }

  function handleToolbarCompareClick() {
    const products = getCompareProducts();
    if (products.length >= 2) {
      openCompareModal();
    } else if (products.length === 1) {
      showToast('اختر جهازاً ثانياً بالضغط على زر «مقارنة» لبدء المقارنة');
    } else {
      showToast('اضغط على زر «مقارنة» أسفل أي جهازين للبدء');
    }
  }

  function toggleCompare(id) {
    const strId = String(id);
    const idx = compareList.findIndex(x => String(x) === strId);
    let added = false;

    if (idx === -1) {
      if (compareList.length >= MAX_COMPARE_ITEMS) {
        showToast(`يمكنك مقارنة ${MAX_COMPARE_ITEMS} أجهزة كحد أقصى في نفس الوقت`, 'error');
        return;
      }
      compareList.push(strId);
      added = true;
      if (compareList.length === 1) {
        showToast('أُضيف للمقارنة — اختر جهازاً ثانياً للبدء');
      } else {
        showToast(`أُضيف للمقارنة (${compareList.length}/${MAX_COMPARE_ITEMS}) — اضغط "قارن الآن"`);
      }
    } else {
      compareList.splice(idx, 1);
      showToast('تمت الإزالة من المقارنة');
    }

    saveStorage(COMPARE_KEY, compareList);

    syncCompareButtonUI(strId, added);

    renderCompareBar();
    if (document.getElementById('compareModal')?.classList.contains('active')) {
      if (compareList.length < 2) {
        closeCompareModal();
      } else {
        renderCompareModal();
      }
    }
  }

  function clearCompare() {
    const prev = [...compareList];
    compareList = [];
    saveStorage(COMPARE_KEY, compareList);
    prev.forEach(strId => syncCompareButtonUI(String(strId), false));
    renderCompareBar();
    closeCompareModal();
  }

  function getCompareProducts() {
    return compareList
      .map(id => allProducts.find(p => String(p.id) === String(id)))
      .filter(Boolean);
  }

  function renderCompareBar() {
    const bar = document.getElementById('compareBar');
    const itemsWrap = document.getElementById('compareBarItems');
    const hint = document.getElementById('compareBarHint');
    const countNum = document.getElementById('compareCountNum');
    const goBtn = document.getElementById('btnOpenCompareModal');
    const products = getCompareProducts();
    const tbBtn = document.getElementById('toolbarCompareBtn');
    const tbCount = document.getElementById('toolbarCompareCount');
    if (tbCount) {
      tbCount.textContent = String(products.length);
      tbCount.classList.toggle('empty', products.length === 0);
    }
    if (tbBtn) {
      tbBtn.classList.toggle('has-items', products.length > 0);
    }
    if (!bar || !itemsWrap) return;
    if (!products.length) {
      bar.style.display = 'none';
      document.body.classList.remove('has-compare-bar');
      return;
    }

    bar.style.display = 'block';
    document.body.classList.add('has-compare-bar');
    if (countNum) countNum.textContent = String(products.length);
    if (goBtn) goBtn.disabled = products.length < 2;
    if (hint) {
      hint.textContent = products.length < 2
        ? 'اختر جهازاً آخر للمقارنة'
        : `${products.length} من ${MAX_COMPARE_ITEMS} أجهزة محددة`;
    }

    itemsWrap.innerHTML = products.map(p => {
      const img = p.thumb || p.image || '';
      const thumb = img
        ? `<img src="${escapeAttr(img)}" alt="${escapeAttr(p.name)}">`
        : `<span class="cmp-mini-fallback">${svgIcon(getCategoryIconId(p.category), 'icon icon-sm')}</span>`;
      return `
        <div class="cmp-mini-pill">
          ${thumb}
          <span class="cmp-mini-name">${escapeHtml(p.name)}</span>
          <button type="button" class="cmp-mini-rm" data-id="${escapeAttr(p.id)}" onclick="toggleCompare(this.dataset.id)" aria-label="إزالة ${escapeAttr(p.name)}">
            ${svgIcon('i-x', 'icon icon-sm')}
          </button>
        </div>
      `;
    }).join('');
  }

  function openCompareModal() {
    const products = getCompareProducts();
    if (products.length < 2) {
      showToast('اختر جهازين على الأقل لإتمام المقارنة', 'error');
      return;
    }
    renderCompareModal();
    document.getElementById('compareModal')?.classList.add('active');
    document.body.classList.add('compare-modal-open');
    setOverlayLock(true);
  }

  function closeCompareModal() {
    document.getElementById('compareModal')?.classList.remove('active');
    document.body.classList.remove('compare-modal-open');
    syncBackdrop();
  }

  function renderCompareModal() {
    const body = document.getElementById('compareModalBody');
    if (!body) return;
    const products = getCompareProducts();
    const countEl = document.getElementById('compareModalCount');
    if (countEl) countEl.textContent = products.length ? `(${products.length})` : '';
    const diffOnly = Boolean(document.getElementById('compareDiffOnlyChk')?.checked);

    if (products.length < 2) {
      body.innerHTML = `<div class="drawer-empty"><h3>اختر جهازين على الأقل للمقارنة</h3></div>`;
      return;
    }

    const prices = products.map(p => Math.round(parseFloat(p.sellPrice) || 0)).filter(n => n > 0);
    const minPrice = prices.length ? Math.min(...prices) : 0;
    const maxPrice = prices.length ? Math.max(...prices) : 0;

    const rows = [
      {
        label: 'السعر',
        values: products.map(p => {
          const val = Math.round(parseFloat(p.sellPrice) || 0);
          const isBest = val > 0 && val === minPrice && minPrice !== maxPrice;
          const diff = val > minPrice && minPrice > 0 ? val - minPrice : 0;
          return {
            key: String(val),
            html: `<div class="cmp-price ${isBest ? 'best' : ''}">
              ${formatMoney(val)}
              ${isBest ? '<span class="cmp-best-tag">الأقل سعراً</span>' : ''}
              ${diff > 0 ? `<span class="cmp-diff-tag">+${diff.toLocaleString('en-US')} ${escapeHtml(companySettings.currency || 'شيكل')}</span>` : ''}
            </div>`
          };
        })
      },
      {
        label: 'الماركة',
        values: products.map(p => {
          const v = (p.brand && p.brand !== 'عام') ? p.brand : 'غير محدد';
          return { key: v, html: `<strong>${escapeHtml(v)}</strong>` };
        })
      },
      {
        label: 'القسم',
        values: products.map(p => {
          const v = p.category || 'عام';
          return { key: v, html: escapeHtml(v) };
        })
      },
      {
        label: 'الكود / الموديل',
        values: products.map(p => {
          const v = p.code || '—';
          return { key: v, html: `<span class="num-en">${escapeHtml(v)}</span>` };
        })
      },
      {
        label: 'حالة التوفر',
        values: products.map(p => {
          const v = p.isAvailable ? 'متوفر' : 'بالطلب';
          return {
            key: v,
            html: p.isAvailable
              ? '<span class="status-pill in-stock">متوفر</span>'
              : '<span class="status-pill special">بالطلب</span>'
          };
        })
      }
    ];

    if (products.some(p => p.warranty)) {
      rows.push({
        label: 'الكفالة',
        values: products.map(p => {
          const v = p.warranty || '—';
          return { key: v, html: escapeHtml(v) };
        })
      });
    }

    if (products.some(p => p.description)) {
      rows.push({
        label: 'المواصفات / الوصف',
        values: products.map(p => {
          const v = p.description || '—';
          return { key: v, html: `<div class="cmp-desc">${escapeHtml(v)}</div>` };
        })
      });
    }

    const visibleRows = diffOnly
      ? rows.filter(r => new Set(r.values.map(v => v.key)).size > 1)
      : rows;

    const headCols = products.map(p => {
      const img = p.thumb || p.image || '';
      const waMsg = `مرحباً ${companySettings.name}،\nأود الاستفسار عن: ${p.name}\nالسعر: ${formatMoneyPlain(p.sellPrice)}`;
      return `
        <th>
          <div class="cmp-col-head">
            <button type="button" class="cmp-col-rm" data-id="${escapeAttr(p.id)}" onclick="toggleCompare(this.dataset.id)" aria-label="إزالة من المقارنة">
              ${svgIcon('i-x', 'icon icon-sm')}
            </button>
            <div class="cmp-col-img" data-id="${escapeAttr(p.id)}" onclick="closeCompareModal(); openQuickView(this.dataset.id);">
              ${img ? `<img src="${escapeAttr(img)}" alt="${escapeAttr(p.name)}">` : svgIcon(getCategoryIconId(p.category), 'icon icon-lg')}
            </div>
            <div class="cmp-col-name" data-id="${escapeAttr(p.id)}" onclick="closeCompareModal(); openQuickView(this.dataset.id);">${escapeHtml(p.name)}</div>
            <div class="cmp-col-actions">
              <button type="button" class="btn-card-add" style="height:36px;font-size:0.78rem" data-id="${escapeAttr(p.id)}" onclick="addToCart(this.dataset.id)">
                ${svgIcon('i-cart', 'icon icon-sm')}
                <span>أضف للسلة</span>
              </button>
              <a href="${escapeAttr(buildWaUrl(waMsg))}" target="_blank" rel="noopener" class="btn-card-wa" style="width:36px;height:36px" aria-label="واتساب">
                ${svgIcon('i-wa', 'icon icon-sm')}
              </a>
            </div>
          </div>
        </th>
      `;
    }).join('');

    const bodyRows = visibleRows.length
      ? visibleRows.map(r => {
          const isDiff = new Set(r.values.map(v => v.key)).size > 1;
          return `<tr class="${isDiff ? 'is-diff' : ''}">
            <th class="cmp-row-label">${escapeHtml(r.label)}</th>
            ${r.values.map(v => `<td>${v.html}</td>`).join('')}
          </tr>`;
        }).join('')
      : `<tr><td colspan="${products.length + 1}" style="text-align:center;padding:24px;color:var(--muted)">جميع الخصائص الظاهرة متطابقة بين هذه الأجهزة.</td></tr>`;

    // Mobile-first grid layout: shows ALL compared items clearly side-by-side without a wide sticky label column blocking the screen
    const colCount = products.length;
    const mobileGridClass = colCount === 2 ? 'cols-2' : (colCount === 3 ? 'cols-3' : 'cols-scroll');
    const mobileMinWidth = colCount <= 3 ? '100%' : `${colCount * 148}px`;
    const mobileGridTemplate = `repeat(${colCount}, minmax(${colCount <= 3 ? '0' : '140px'}, 1fr))`;

    const mobileProductsHead = products.map((p, idx) => {
      const img = p.thumb || p.image || '';
      const waMsg = `مرحباً ${companySettings.name}،\nأود الاستفسار عن: ${p.name}\nالسعر: ${formatMoneyPlain(p.sellPrice)}`;
      return `
        <div class="cmp-m-prod">
          <span class="cmp-m-idx num-en">${idx + 1}</span>
          <button type="button" class="cmp-col-rm" data-id="${escapeAttr(p.id)}" onclick="toggleCompare(this.dataset.id)" aria-label="إزالة من المقارنة">
            ${svgIcon('i-x', 'icon icon-sm')}
          </button>
          <div class="cmp-m-img" data-id="${escapeAttr(p.id)}" onclick="closeCompareModal(); openQuickView(this.dataset.id);">
            ${img ? `<img src="${escapeAttr(img)}" alt="${escapeAttr(p.name)}">` : svgIcon(getCategoryIconId(p.category), 'icon icon-md')}
          </div>
          <div class="cmp-m-name" data-id="${escapeAttr(p.id)}" onclick="closeCompareModal(); openQuickView(this.dataset.id);">${escapeHtml(p.name)}</div>
          <div class="cmp-m-actions">
            <button type="button" class="btn-card-add cmp-m-add" data-id="${escapeAttr(p.id)}" onclick="addToCart(this.dataset.id)">
              ${svgIcon('i-cart', 'icon icon-sm')}
              <span>أضف</span>
            </button>
            <a href="${escapeAttr(buildWaUrl(waMsg))}" target="_blank" rel="noopener" class="btn-card-wa cmp-m-wa" aria-label="واتساب">
              ${svgIcon('i-wa', 'icon icon-sm')}
            </a>
          </div>
        </div>
      `;
    }).join('');

    const mobileSpecBlocks = visibleRows.length
      ? visibleRows.map(r => {
          const isDiff = new Set(r.values.map(v => v.key)).size > 1;
          return `
            <div class="cmp-m-block ${isDiff ? 'is-diff' : ''}">
              <div class="cmp-m-label">
                <span>${escapeHtml(r.label)}</span>
                ${isDiff ? '<span class="cmp-m-diff-dot">مختلف</span>' : ''}
              </div>
              <div class="cmp-m-values" style="grid-template-columns:${mobileGridTemplate}">
                ${r.values.map(v => `<div class="cmp-m-val">${v.html}</div>`).join('')}
              </div>
            </div>
          `;
        }).join('')
      : `<div class="cmp-m-empty">جميع الخصائص الظاهرة متطابقة بين هذه الأجهزة.</div>`;

    const summaryNote = (minPrice > 0 && maxPrice > minPrice) ? `
      <div class="cmp-summary-note">
        فرق السعر بين الأقل والأعلى: <strong><span class="num-en">${(maxPrice - minPrice).toLocaleString('en-US')}</span> ${escapeHtml(companySettings.currency || 'شيكل')}</strong>
      </div>
    ` : '';

    body.innerHTML = `
      <div class="cmp-table-wrap cmp-desktop-only">
        <table class="cmp-table">
          <thead>
            <tr>
              <th class="cmp-row-label corner">المقارنة (${colCount})</th>
              ${headCols}
            </tr>
          </thead>
          <tbody>
            ${bodyRows}
          </tbody>
        </table>
      </div>
      <div class="cmp-mobile-only">
        ${colCount > 3 ? `<div class="cmp-scroll-hint">اسحب أفقياً لعرض جميع الأصناف (${colCount})</div>` : ''}
        <div class="cmp-m-scroller ${mobileGridClass}">
          <div class="cmp-m-canvas" style="min-width:${mobileMinWidth}">
            <div class="cmp-m-head" style="grid-template-columns:${mobileGridTemplate}">
              ${mobileProductsHead}
            </div>
            <div class="cmp-m-specs">
              ${mobileSpecBlocks}
            </div>
          </div>
        </div>
      </div>
      ${summaryNote}
    `;
  }

  // ========================================================================
  // 11. Cart Drawer & Order Submission (100% Preserved Backend Logic)
  // ========================================================================
  function openCartDrawer() {
    closeAllDrawers(true);
    setOverlayLock(true);
    document.getElementById('cartDrawer')?.classList.add('active');
    renderCart();
  }

  function closeCartDrawer() {
    document.getElementById('cartDrawer')?.classList.remove('active');
    syncBackdrop();
  }

  function addToCart(id) {
    const prod = allProducts.find(p => String(p.id) === String(id));
    if (!prod) return;

    const existing = cart.find(it => String(it.id) === String(id));
    if (existing) {
      existing.qty += 1;
    } else {
      cart.push({
        id: prod.id,
        name: prod.name,
        brand: prod.brand || '',
        code: prod.code || '',
        price: Math.round(parseFloat(prod.sellPrice) || 0),
        image: prod.image || '',
        qty: 1
      });
    }

    saveStorage(CART_KEY, cart);
    updateCartBadge(true);
    showToast(`أُضيف "${prod.name.slice(0, 32)}${prod.name.length > 32 ? '…' : ''}" إلى السلة`);
  }

  function updateCartBadge(bump = false) {
    const count = cart.reduce((acc, it) => acc + (parseInt(it.qty) || 0), 0);
    const pill = document.getElementById('headerCartCount');
    const mbn = document.getElementById('mbnCartBadge');

    if (pill) {
      pill.textContent = count;
      pill.classList.toggle('has-items', count > 0);
      if (bump) triggerBump(pill);
    }
    if (mbn) {
      mbn.textContent = count;
      mbn.classList.toggle('empty', count === 0);
      if (bump) triggerBump(mbn);
    }
  }

  function changeCartItemQty(id, delta) {
    const item = cart.find(it => String(it.id) === String(id));
    if (!item) return;
    item.qty += delta;
    if (item.qty <= 0) {
      cart = cart.filter(it => String(it.id) !== String(id));
    }
    saveStorage(CART_KEY, cart);
    updateCartBadge();
    renderCart();
  }

  function removeCartItem(id) {
    cart = cart.filter(it => String(it.id) !== String(id));
    saveStorage(CART_KEY, cart);
    updateCartBadge();
    renderCart();
  }

  function getFreeDeliveryThreshold() {
    const raw = storeConfig
      ? (storeConfig.freeDeliveryThreshold !== undefined
          ? storeConfig.freeDeliveryThreshold
          : (storeConfig.storeSettings ? storeConfig.storeSettings.freeDeliveryThreshold : undefined))
      : undefined;
    if (raw === '' || raw === null || raw === undefined) return 2000;
    const num = parseFloat(raw);
    return Number.isFinite(num) && num >= 0 ? Math.round(num) : 2000;
  }

  function buildSharedCartUrl() {
    if (!cart.length) return window.location.origin + '/';
    const packed = cart
      .filter(it => it && it.id !== undefined)
      .map(it => `${encodeURIComponent(String(it.id))}:${Math.max(1, parseInt(it.qty) || 1)}`)
      .join(',');
    const url = new URL(window.location.origin + '/');
    url.searchParams.set('shared_cart', packed);
    return url.toString();
  }

  function shareCartViaWhatsApp() {
    if (!cart.length) {
      showToast('سلة المشتريات فارغة حالياً', 'info');
      return;
    }
    const shareUrl = buildSharedCartUrl();
    const currencyLabel = companySettings.currency || 'شيكل';
    const subtotal = Math.round(getCartSubtotal());
    const lines = [
      `🛒 سلة مشتريات من ${companySettings.name || 'معرض أبو رامز'}`,
      'تفضّل بمراجعة الأجهزة المختارة وتأكيد الطلب:',
      ''
    ];
    cart.forEach((it, idx) => {
      const qty = Math.max(1, parseInt(it.qty) || 1);
      const price = Math.round(parseFloat(it.price) || 0);
      lines.push(`${idx + 1}. ${it.name} × ${qty} — ${(price * qty).toLocaleString('en-US')} ${currencyLabel}`);
    });
    lines.push('');
    lines.push(`💰 المجموع: ${subtotal.toLocaleString('en-US')} ${currencyLabel}`);
    lines.push(`🔗 افتح السلة مباشرة:\n${shareUrl}`);
    const waHref = `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
    window.open(waHref, '_blank', 'noopener');
  }

  function copySharedCartLink() {
    if (!cart.length) {
      showToast('سلة المشتريات فارغة حالياً', 'info');
      return;
    }
    const shareUrl = buildSharedCartUrl();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(shareUrl)
        .then(() => showToast('تم نسخ رابط السلة! أرسله للعائلة للمراجعة والتأكيد ✅', 'success'))
        .catch(() => showToast('تعذر النسخ تلقائياً، انسخ الرابط يدوياً', 'info'));
    } else {
      window.prompt('انسخ رابط السلة لمشاركته:', shareUrl);
    }
  }

  function checkSharedCartFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = params.get('shared_cart');
      if (!raw || !allProducts.length) return;
      const pairs = raw.split(',').map(s => s.trim()).filter(Boolean);
      const loaded = [];
      for (const pair of pairs) {
        const sep = pair.lastIndexOf(':');
        const pid = decodeURIComponent(sep > 0 ? pair.slice(0, sep) : pair);
        const qty = sep > 0 ? Math.max(1, Math.min(20, parseInt(pair.slice(sep + 1)) || 1)) : 1;
        const prod = allProducts.find(p => String(p.id) === String(pid) || String(p.code || '') === String(pid));
        if (!prod) continue;
        const existing = loaded.find(x => String(x.id) === String(prod.id));
        if (existing) {
          existing.qty += qty;
        } else {
          loaded.push({
            id: String(prod.id),
            name: prod.name,
            price: Math.round(parseFloat(prod.sellPrice) || 0),
            image: prod.thumb || prod.image || '',
            code: prod.code || '',
            qty
          });
        }
      }
      if (loaded.length > 0) {
        cart = loaded;
        saveStorage(CART_KEY, cart);
        updateCartBadge(true);
        openCartDrawer();
        showToast(`تم تحميل سلة مشتركة تضم ${loaded.length} أصناف — راجعها وأكّد الطلب!`, 'success');
      }
      params.delete('shared_cart');
      const nextSearch = params.toString();
      const nextUrl = window.location.pathname + (nextSearch ? '?' + nextSearch : '') + window.location.hash;
      window.history.replaceState({}, '', nextUrl);
    } catch (err) {
      console.warn('Failed to hydrate shared cart:', err);
    }
  }

  function buildFreeDeliveryBarHtml(subtotal) {
    const threshold = getFreeDeliveryThreshold();
    if (threshold <= 0) return '';
    const currencyLabel = companySettings.currency || 'شيكل';
    const remaining = Math.max(0, Math.round(threshold - subtotal));
    const pct = Math.min(100, Math.max(0, Math.round((subtotal / threshold) * 100)));

    if (remaining <= 0) {
      return `
        <div class="free-delivery-card achieved" role="status">
          <div class="free-delivery-top">
            <span class="free-delivery-icon">${svgIcon('i-truck', 'icon icon-sm')}</span>
            <div class="free-delivery-text">
              <strong>مبروك! حصلت على توصيل مجاني لطلبك</strong>
              <span>تجاوزت سلتك حد التوصيل المجاني (${threshold.toLocaleString('en-US')} ${escapeHtml(currencyLabel)})</span>
            </div>
          </div>
          <div class="free-delivery-track"><div class="free-delivery-fill" style="width:100%"></div></div>
        </div>
      `;
    }

    // Suggest up to 3 small in-stock appliances not already in cart (prioritize irons/blenders/kettles/small items near remaining)
    const cartIds = new Set(cart.map(it => String(it.id)));
    const smallKw = ['مكوا', 'خلاط', 'غلاي', 'كيتل', 'مطحن', 'كبه', 'قلاي', 'مايكرو', 'مكنس', 'توستر', 'شواي', 'مروحه', 'هاند', 'عجان', 'صانع'];
    const candidates = allProducts.filter(p => {
      if (!p || cartIds.has(String(p.id))) return false;
      const price = parseFloat(p.sellPrice) || 0;
      const inStock = p.stockQty === undefined || parseFloat(p.stockQty) > 0;
      return price > 0 && inStock;
    }).sort((a, b) => {
      const pa = parseFloat(a.sellPrice) || 0;
      const pb = parseFloat(b.sellPrice) || 0;
      const aSmall = smallKw.some(k => String(a.name || '').includes(k) || String(a.category || '').includes(k));
      const bSmall = smallKw.some(k => String(b.name || '').includes(k) || String(b.category || '').includes(k));
      const aFits = pa <= remaining + 150 && pa >= Math.min(40, remaining * 0.15);
      const bFits = pb <= remaining + 150 && pb >= Math.min(40, remaining * 0.15);
      const scoreA = (aFits ? 3 : 0) + (aSmall ? 2 : 0) + (pa <= remaining * 1.4 ? 1 : 0);
      const scoreB = (bFits ? 3 : 0) + (bSmall ? 2 : 0) + (pb <= remaining * 1.4 ? 1 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return pa - pb;
    }).slice(0, 3);

    const upsellHtml = candidates.length ? `
      <div class="free-delivery-upsell">
        <div class="upsell-title">أضف جهازاً صغيراً وأكمل التوصيل المجاني:</div>
        <div class="upsell-list">
          ${candidates.map(p => {
            const img = p.thumb || p.image || '';
            const price = Math.round(parseFloat(p.sellPrice) || 0);
            return `
              <div class="upsell-item">
                ${img ? `<img src="${escapeAttr(img)}" alt="" loading="lazy">` : `<div class="upsell-img-ph">${svgIcon('i-appliance', 'icon icon-sm')}</div>`}
                <div class="upsell-info">
                  <div class="upsell-name">${escapeHtml(p.name)}</div>
                  <div class="upsell-price">${price.toLocaleString('en-US')} ${escapeHtml(currencyLabel)}</div>
                </div>
                <button type="button" class="btn-upsell-add" data-id="${escapeAttr(p.id)}" onclick="addToCart(this.dataset.id)">+ أضف</button>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    ` : '';

    return `
      <div class="free-delivery-card" role="status">
        <div class="free-delivery-top">
          <span class="free-delivery-icon">${svgIcon('i-truck', 'icon icon-sm')}</span>
          <div class="free-delivery-text">
            <strong>أنت على بُعد <span class="num-en">${remaining.toLocaleString('en-US')}</span> ${escapeHtml(currencyLabel)} من التوصيل المجاني</strong>
            <span>أكمل سلتك إلى ${threshold.toLocaleString('en-US')} ${escapeHtml(currencyLabel)} لتوفير رسوم التوصيل (${pct}%)</span>
          </div>
        </div>
        <div class="free-delivery-track"><div class="free-delivery-fill" style="width:${pct}%"></div></div>
        ${upsellHtml}
      </div>
    `;
  }

  function renderCart() {
    const body = document.getElementById('drawerBody');
    const footer = document.getElementById('drawerFooter');
    if (!body || !footer) return;

    if (!cart.length) {
      body.innerHTML = `
        <div class="drawer-empty">
          <div class="drawer-empty-icon">${svgIcon('i-cart', 'icon icon-lg')}</div>
          <h3>سلة مشترياتك فارغة حالياً</h3>
          <p>اختر ما يناسبك من الأجهزة واضغط "أضف للسلة" لإتمام طلبك وتنسيق التوصيل مباشرة.</p>
          <button type="button" class="btn-outline-pill" onclick="closeCartDrawer()">تصفّح المعرض</button>
        </div>
      `;
      footer.style.display = 'none';
      return;
    }

    footer.style.display = 'block';
    let totalAmount = 0;

    const itemsHtml = cart.map(it => {
      totalAmount += (parseFloat(it.price) || 0) * (parseInt(it.qty) || 0);
      const thumbHtml = it.image
        ? `<img class="cart-thumb" src="${escapeAttr(it.image)}" alt="${escapeAttr(it.name)}">`
        : `<div class="cart-thumb" style="display:grid;place-items:center;color:var(--subtle)">${svgIcon('i-appliance', 'icon icon-md')}</div>`;

      return `
        <div class="cart-row">
          ${thumbHtml}
          <div class="cart-meta">
            <div class="cart-item-name">${escapeHtml(it.name)}</div>
            <div class="cart-item-price">${formatMoney(it.price)}</div>
            <div class="qty-control">
              <button type="button" class="qty-btn" data-id="${escapeAttr(it.id)}" onclick="changeCartItemQty(this.dataset.id, -1)" aria-label="تقليل الكمية">−</button>
              <span class="qty-val">${it.qty}</span>
              <button type="button" class="qty-btn" data-id="${escapeAttr(it.id)}" onclick="changeCartItemQty(this.dataset.id, 1)" aria-label="زيادة الكمية">+</button>
            </div>
          </div>
          <button type="button" class="cart-remove-btn" data-id="${escapeAttr(it.id)}" onclick="removeCartItem(this.dataset.id)" aria-label="حذف من السلة">
            ${svgIcon('i-trash', 'icon icon-sm')}
          </button>
        </div>
      `;
    }).join('');

    const freeThreshold = getFreeDeliveryThreshold();
    const freeQualified = freeThreshold > 0 && totalAmount >= freeThreshold;
    const activeZones = Array.isArray(deliveryZonesList) ? deliveryZonesList : [];
    const hasZones = activeZones.length > 0;
    const selectedZone = hasZones ? (activeZones.find(z => String(z.id) === String(selectedDeliveryZoneId)) || null) : null;
    const deliveryFee = (selectedZone && !freeQualified) ? Math.max(0, Math.round(parseFloat(selectedZone.price) || 0)) : 0;
    const currencyLabel = companySettings.currency || 'شيكل';

    const addressFieldsHtml = hasZones ? `
        <div class="field">
          <label for="orderDeliveryZone">المنطقة / المحافظة <span class="req">*</span></label>
          <select id="orderDeliveryZone" required onchange="handleDeliveryZoneChange(this.value)">
            <option value="">— اختر منطقة التوصيل —</option>
            ${activeZones.map(z => {
              const p = Math.max(0, Math.round(parseFloat(z.price) || 0));
              const feeTxt = freeQualified ? '(مجاني ✨)' : (p > 0 ? `(+${p.toLocaleString('en-US')} ${currencyLabel})` : '(توصيل مجاني)');
              return `<option value="${escapeAttr(z.id)}" ${String(selectedDeliveryZoneId) === String(z.id) ? 'selected' : ''}>${escapeHtml(z.name)} ${escapeHtml(feeTxt)}</option>`;
            }).join('')}
          </select>
        </div>

        <div class="field" id="orderCityFieldWrap" style="display:${selectedZone ? 'block' : 'none'}">
          <label for="orderDeliveryCity">المدينة / القرية <span class="req">*</span></label>
          <select id="orderDeliveryCity" onchange="handleDeliveryCityChange(this.value)">
            ${buildCityOptionsHtml(selectedZone, selectedDeliveryCity)}
          </select>
        </div>

        <div class="field" id="orderCustomCityWrap" style="display:${selectedZone && selectedDeliveryCity === '__other__' ? 'block' : 'none'}">
          <label for="orderCustomCity">اسم المدينة / القرية <span class="req">*</span></label>
          <input type="text" id="orderCustomCity" placeholder="اكتب اسم المدينة أو القرية..." value="${escapeAttr(customDeliveryCity)}" oninput="handleCustomDeliveryCityInput(this.value)">
        </div>

        <div class="field">
          <label for="orderCustAddress">العنوان بالتفصيل (الحي / الشارع / علامة مميزة) <span class="req">*</span></label>
          <input type="text" id="orderCustAddress" placeholder="مثال: قرب الدوار الرئيسي - عمارة النور" required autocomplete="street-address">
        </div>
    ` : `
        <div class="field">
          <label for="orderCustAddress">المدينة / العنوان بالتفصيل <span class="req">*</span></label>
          <input type="text" id="orderCustAddress" placeholder="مثال: جنين - يعبد - الحي الشرقي" required autocomplete="street-address">
        </div>
    `;

    body.innerHTML = `
      ${buildFreeDeliveryBarHtml(totalAmount)}
      <div>${itemsHtml}</div>

      <div class="checkout-card">
        <div class="checkout-card-title">
          ${svgIcon('i-check-circle', 'icon icon-md')}
          <span>بيانات المشتري لتأكيد وتسليم الطلب</span>
        </div>

        <div class="field">
          <label for="orderCustName">الاسم الكامل <span class="req">*</span></label>
          <input type="text" id="orderCustName" placeholder="مثال: أحمد محمود عيسى" required autocomplete="name">
        </div>

        <div class="field">
          <label for="orderCustPhone">رقم الهاتف للتواصل <span class="req">*</span></label>
          <input type="tel" id="orderCustPhone" placeholder="مثال: 0599123456" required autocomplete="tel">
        </div>

        ${addressFieldsHtml}

        <div class="field">
          <label for="orderCustNotes">ملاحظات إضافية (اختياري)</label>
          <textarea id="orderCustNotes" rows="2" placeholder="أي تفاصيل تخص موعد التوصيل المفضل..."></textarea>
        </div>
      </div>
    `;

    updateCartTotalsUI(totalAmount, selectedZone, deliveryFee);

    const submitBtn = document.getElementById('btnSubmitOrder');
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `${svgIcon('i-check', 'icon icon-md')}<span>تأكيد وإرسال الطلب الآن</span>`;
    }
  }

  function buildCityOptionsHtml(zone, currentCity) {
    if (!zone) return '<option value="">— اختر المدينة / القرية —</option>';
    const cities = Array.isArray(zone.cities) ? zone.cities.filter(Boolean) : [];
    const opts = ['<option value="">— اختر المدينة / القرية —</option>'];
    cities.forEach(c => {
      opts.push(`<option value="${escapeAttr(c)}" ${currentCity === c ? 'selected' : ''}>${escapeHtml(c)}</option>`);
    });
    opts.push(`<option value="__other__" ${currentCity === '__other__' ? 'selected' : ''}>مدينة / قرية أخرى...</option>`);
    return opts.join('');
  }

  function getCartSubtotal() {
    return cart.reduce((sum, it) => sum + (parseFloat(it.price) || 0) * (parseInt(it.qty) || 0), 0);
  }

  function updateCartTotalsUI(subtotalOverride, zoneOverride, feeOverride) {
    const subtotal = subtotalOverride !== undefined ? subtotalOverride : getCartSubtotal();
    const freeThreshold = getFreeDeliveryThreshold();
    const freeQualified = freeThreshold > 0 && subtotal >= freeThreshold;
    const hasZones = Array.isArray(deliveryZonesList) && deliveryZonesList.length > 0;
    const zone = zoneOverride !== undefined
      ? zoneOverride
      : (hasZones ? deliveryZonesList.find(z => String(z.id) === String(selectedDeliveryZoneId)) || null : null);
    const fee = feeOverride !== undefined
      ? (freeQualified ? 0 : feeOverride)
      : ((zone && !freeQualified) ? Math.max(0, Math.round(parseFloat(zone.price) || 0)) : 0);
    const grandTotal = subtotal + fee;

    const breakdown = document.getElementById('drawerSummaryBreakdown');
    const subtotalEl = document.getElementById('drawerSubtotalAmount');
    const delivLabelEl = document.getElementById('drawerDeliveryLabel');
    const delivAmountEl = document.getElementById('drawerDeliveryAmount');
    const totalEl = document.getElementById('drawerTotalAmount');

    if (breakdown) {
      if (hasZones) {
        breakdown.style.display = 'flex';
        if (subtotalEl) subtotalEl.innerHTML = formatMoney(subtotal);
        if (delivLabelEl) delivLabelEl.textContent = zone ? `التوصيل (${zone.name})` : 'رسوم التوصيل';
        if (delivAmountEl) {
          if (freeQualified) {
            delivAmountEl.textContent = 'مجاني 🎉';
            delivAmountEl.classList.remove('muted');
            delivAmountEl.classList.add('free');
          } else if (!zone) {
            delivAmountEl.textContent = 'اختر المنطقة';
            delivAmountEl.classList.add('muted');
            delivAmountEl.classList.remove('free');
          } else if (fee === 0) {
            delivAmountEl.textContent = 'مجاني';
            delivAmountEl.classList.remove('muted');
            delivAmountEl.classList.add('free');
          } else {
            delivAmountEl.innerHTML = formatMoney(fee);
            delivAmountEl.classList.remove('muted', 'free');
          }
        }
      } else {
        breakdown.style.display = 'none';
      }
    }

    if (totalEl) totalEl.innerHTML = formatMoney(grandTotal);
  }

  function handleDeliveryZoneChange(zoneId) {
    selectedDeliveryZoneId = String(zoneId || '');
    selectedDeliveryCity = '';
    customDeliveryCity = '';
    const zone = (deliveryZonesList || []).find(z => String(z.id) === selectedDeliveryZoneId) || null;
    const cityWrap = document.getElementById('orderCityFieldWrap');
    const citySel = document.getElementById('orderDeliveryCity');
    const customWrap = document.getElementById('orderCustomCityWrap');
    const customInput = document.getElementById('orderCustomCity');
    if (customWrap) customWrap.style.display = 'none';
    if (customInput) customInput.value = '';
    if (cityWrap && citySel) {
      if (zone) {
        cityWrap.style.display = 'block';
        citySel.innerHTML = buildCityOptionsHtml(zone, '');
        if (Array.isArray(zone.cities) && zone.cities.length === 1) {
          citySel.value = zone.cities[0];
          selectedDeliveryCity = zone.cities[0];
        }
      } else {
        cityWrap.style.display = 'none';
      }
    }
    updateCartTotalsUI();
  }

  function handleDeliveryCityChange(cityVal) {
    selectedDeliveryCity = String(cityVal || '');
    const customWrap = document.getElementById('orderCustomCityWrap');
    if (customWrap) {
      customWrap.style.display = selectedDeliveryCity === '__other__' ? 'block' : 'none';
      if (selectedDeliveryCity === '__other__') {
        document.getElementById('orderCustomCity')?.focus();
      }
    }
  }

  async function submitStoreOrder() {
    if (!cart.length) return;

    const nameInput = document.getElementById('orderCustName');
    const phoneInput = document.getElementById('orderCustPhone');
    const zoneInput = document.getElementById('orderDeliveryZone');
    const cityInput = document.getElementById('orderDeliveryCity');
    const customCityInput = document.getElementById('orderCustomCity');
    const addressInput = document.getElementById('orderCustAddress');
    const notesInput = document.getElementById('orderCustNotes');

    [nameInput, phoneInput, zoneInput, cityInput, customCityInput, addressInput].forEach(el => el?.classList.remove('field-error'));

    const name = (nameInput?.value || '').trim();
    const phone = (phoneInput?.value || '').trim();
    const addressDetail = (addressInput?.value || '').trim();
    const notes = (notesInput?.value || '').trim();

    if (!name) {
      nameInput?.classList.add('field-error');
      nameInput?.focus();
      showToast('يرجى إدخال الاسم الكامل', 'error');
      return;
    }
    if (!phone || phone.length < 7) {
      phoneInput?.classList.add('field-error');
      phoneInput?.focus();
      showToast('يرجى إدخال رقم هاتف صحيح للتواصل', 'error');
      return;
    }

    const hasZones = Array.isArray(deliveryZonesList) && deliveryZonesList.length > 0;
    let deliveryZoneId = '';
    let deliveryZoneName = '';
    let deliveryCity = '';
    let fullAddress = addressDetail;

    if (hasZones) {
      deliveryZoneId = (zoneInput?.value || selectedDeliveryZoneId || '').trim();
      const zone = deliveryZonesList.find(z => String(z.id) === deliveryZoneId) || null;
      if (!zone) {
        zoneInput?.classList.add('field-error');
        zoneInput?.focus();
        showToast('يرجى اختيار منطقة التوصيل لحساب رسوم التوصيل', 'error');
        return;
      }
      deliveryZoneName = zone.name;
      const rawCity = (cityInput?.value || selectedDeliveryCity || '').trim();
      if (!rawCity) {
        cityInput?.classList.add('field-error');
        cityInput?.focus();
        showToast('يرجى اختيار المدينة / القرية', 'error');
        return;
      }
      if (rawCity === '__other__') {
        deliveryCity = (customCityInput?.value || customDeliveryCity || '').trim();
        if (!deliveryCity) {
          customCityInput?.classList.add('field-error');
          customCityInput?.focus();
          showToast('يرجى كتابة اسم المدينة أو القرية', 'error');
          return;
        }
      } else {
        deliveryCity = rawCity;
      }
      if (!addressDetail) {
        addressInput?.classList.add('field-error');
        addressInput?.focus();
        showToast('يرجى إدخال العنوان بالتفصيل (الحي / الشارع / علامة مميزة)', 'error');
        return;
      }
      fullAddress = `${deliveryZoneName} - ${deliveryCity} - ${addressDetail}`;
    } else if (!addressDetail) {
      addressInput?.classList.add('field-error');
      addressInput?.focus();
      showToast('يرجى إدخال العنوان بالتفصيل لتسليم الطلب', 'error');
      return;
    }

    const btn = document.getElementById('btnSubmitOrder');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<span>جاري تأكيد وإرسال طلبك...</span>`;
    }

    try {
      const res = await fetch('/api/public/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer: { name, phone, address: fullAddress, notes, deliveryZoneId, deliveryCity },
          items: cart
        })
      });

      const data = await res.json();
      if (data && data.success) {
        showOrderSuccessScreen(data.orderId, data.totalAmount, name, phone, data.deliveryFee || 0, data.deliveryZoneName || deliveryZoneName, data.deliveryCity || deliveryCity);
        cart = [];
        selectedDeliveryZoneId = '';
        selectedDeliveryCity = '';
        customDeliveryCity = '';
        saveStorage(CART_KEY, cart);
        updateCartBadge();
      } else {
        showToast('خطأ أثناء إرسال الطلب: ' + ((data && data.error) || 'يرجى المحاولة مجدداً'), 'error');
        if (btn) {
          btn.disabled = false;
          btn.innerHTML = `${svgIcon('i-check', 'icon icon-md')}<span>تأكيد وإرسال الطلب الآن</span>`;
        }
      }
    } catch (err) {
      console.error('Submit order error:', err);
      showToast('تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى.', 'error');
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = `${svgIcon('i-check', 'icon icon-md')}<span>تأكيد وإرسال الطلب الآن</span>`;
      }
    }
  }

  function showOrderSuccessScreen(orderId, total, name, phone, deliveryFee = 0, zoneName = '', cityName = '') {
    const body = document.getElementById('drawerBody');
    const footer = document.getElementById('drawerFooter');
    if (footer) footer.style.display = 'none';
    if (!body) return;

    const feeLine = zoneName
      ? `\nالمنطقة: ${zoneName}${cityName ? ' - ' + cityName : ''}\nرسوم التوصيل: ${deliveryFee > 0 ? formatMoneyPlain(deliveryFee) : 'مجاني'}`
      : '';
    const waMsg = `مرحباً ${companySettings.name}،\nلقد قمت بإتمام طلب شراء عبر المتجر الإلكتروني.\nرقم الطلب: #${orderId}\nالاسم: ${name}${feeLine}\nالمجموع الكلي: ${formatMoneyPlain(total)}\nيرجى تأكيد موعد التوصيل والتسليم، شكراً لكم.`;
    const waUrl = buildWaUrl(waMsg);

    body.innerHTML = `
      <div class="order-success">
        <div class="order-success-badge">${svgIcon('i-check-circle', 'icon icon-lg')}</div>
        <h2 style="font-size:1.3rem;font-weight:900;color:var(--royal-900)">تم استلام طلبك بنجاح</h2>
        <p style="font-size:0.88rem;color:var(--muted);margin-top:6px;line-height:1.65">
          شكراً لثقتك بنا. تم تسجيل طلبك وإرسال تفاصيله لإدارة المعرض وسيتم التواصل معك لتأكيد التسليم.
        </p>

        <div class="order-id-box">رقم الطلب: #${escapeHtml(orderId)}</div>

        <div class="order-receipt">
          <div><strong>المشتري:</strong> ${escapeHtml(name)}</div>
          <div><strong>الهاتف:</strong> <span class="num-en">${escapeHtml(phone)}</span></div>
          ${zoneName ? `<div><strong>منطقة التوصيل:</strong> ${escapeHtml(zoneName)}${cityName ? ' — ' + escapeHtml(cityName) : ''}</div>` : ''}
          ${zoneName ? `<div><strong>رسوم التوصيل:</strong> ${deliveryFee > 0 ? formatMoneyPlain(deliveryFee) : 'مجاني'}</div>` : ''}
          <div><strong>المجموع الكلي:</strong> ${formatMoneyPlain(total)}</div>
          <div><strong>الدفع:</strong> نقداً عند الاستلام مع المعاينة</div>
        </div>

        <div style="display:flex;flex-direction:column;gap:10px">
          <a href="${escapeAttr(waUrl)}" target="_blank" rel="noopener" class="btn-wa-full">
            ${svgIcon('i-wa', 'icon icon-md')}
            <span>متابعة الطلب عبر واتساب</span>
          </a>
          <button type="button" class="btn-outline-pill" style="justify-content:center" onclick="closeCartDrawer()">
            متابعة تصفح المعرض
          </button>
        </div>
      </div>
    `;
  }

  // ========================================================================
  // 12. Product Detail Modal (Gallery, Zoom, Specs Table, Similar Products)
  // ========================================================================
  function openQuickView(id) {
    const prod = allProducts.find(p => String(p.id) === String(id));
    if (!prod) return;

    const modal = document.getElementById('quickViewModal');
    const content = document.getElementById('qvGridContent');
    if (!modal || !content) return;

    // Save to recently viewed & update smart floating WA context
    activeProductContext = prod;
    recordRecentlyViewed(prod.id);
    updateSmartFloatingWa();

    const gallery = getProductGallery(prod);
    qvGalleryList = gallery;
    qvGalleryIndex = 0;
    const primaryImg = gallery[0] || '';
    const iconId = getCategoryIconId(prod.category);

    const oldPrice = getProductOldPrice(prod);
    const discountPct = getProductDiscountPct(prod);
    const isAvail = Boolean(prod.isAvailable);
    const wishActive = isWishlisted(prod.id);
    const cmpActive = isInCompare(prod.id);
    const previewUrl = `${window.location.origin}/p/${encodeURIComponent(prod.id)}`;
    const waMsg = `مرحباً ${companySettings.name}،\nأود ${isAvail ? 'الاستفسار وطلب' : 'الاستفسار عن توفر'} الجهاز التالي:\nالصنف: ${prod.name}\nالماركة: ${prod.brand || 'عام'}\nالكود: ${prod.code || '--'}\nالسعر: ${formatMoneyPlain(prod.sellPrice)}\nالرابط: ${previewUrl}`;
    const waUrl = buildWaUrl(waMsg);

    // Specs rows — strictly real data only!
    const specRows = [];
    if (prod.brand && prod.brand !== 'عام') specRows.push(['الماركة', escapeHtml(prod.brand)]);
    if (prod.category) specRows.push(['القسم', escapeHtml(prod.category)]);
    if (prod.code) specRows.push(['رقم الموديل / الكود', `<span class="num-en">${escapeHtml(prod.code)}</span>`]);
    specRows.push(['حالة التوفر', isAvail ? 'متوفر بالمستودع الفعلي' : 'على الطلب / غير متوفر حالياً']);
    if (prod.warranty) specRows.push(['الكفالة', escapeHtml(prod.warranty)]);

    // Similar products from same category (fallback same brand)
    const similar = allProducts
      .filter(p => String(p.id) !== String(prod.id) && p.category === prod.category)
      .slice(0, 4);

    const thumbsHtml = gallery.length > 1
      ? `<div class="pd-thumbs">
          ${gallery.map((src, i) => `
            <button type="button" class="pd-thumb ${i === 0 ? 'active' : ''}" data-src="${escapeAttr(src)}" data-idx="${i}" onclick="selectProductThumb(this)" aria-label="${escapeAttr(getGalleryViewLabel(i))}" title="${escapeAttr(getGalleryViewLabel(i))}">
              <img src="${escapeAttr(src)}" alt="${escapeAttr(getGalleryViewLabel(i))}" loading="lazy">
              <span class="pd-thumb-label">${escapeHtml(getGalleryViewLabel(i))}</span>
            </button>
          `).join('')}
        </div>`
      : '';

    const galleryArrowsHtml = gallery.length > 1
      ? `<button type="button" class="pd-nav-arrow prev" onclick="event.stopPropagation(); stepQuickViewImage(-1)" aria-label="الصورة السابقة">${svgIcon('i-chevron-right', 'icon icon-md')}</button>
         <button type="button" class="pd-nav-arrow next" onclick="event.stopPropagation(); stepQuickViewImage(1)" aria-label="الصورة التالية">${svgIcon('i-chevron-left', 'icon icon-md')}</button>`
      : '';

    const stageInner = primaryImg
      ? `<img id="pdMainImg" class="card-main-img" src="${escapeAttr(primaryImg)}" alt="${escapeAttr(prod.name)}" onclick="this.parentElement.classList.toggle('zoomed')">
         ${galleryArrowsHtml}
         <span class="pd-zoom-hint" aria-hidden="true">${svgIcon('i-zoom', 'icon icon-sm')}</span>`
      : `<div class="product-img-fallback">${svgIcon(iconId, '')}</div>`;

    const primaryCtaHtml = isAvail
      ? `<button type="button" class="btn-primary-full" data-id="${escapeAttr(prod.id)}" onclick="addToCart(this.dataset.id); closeQuickView(); openCartDrawer();">
          ${svgIcon('i-cart', 'icon icon-md')}
          <span>إضافة إلى السلة والطلب</span>
        </button>`
      : `<button type="button" class="btn-restock-full" data-id="${escapeAttr(prod.id)}" onclick="openRestockModal(this.dataset.id)">
          ${svgIcon('i-bell', 'icon icon-md')}
          <span>نبّهني عند التوفر</span>
        </button>`;

    content.innerHTML = `
      <div class="pd-layout">
        <div class="pd-gallery">
          <div class="pd-stage" id="pdStage" onmousemove="handleStageZoomMove(event, this)" onmouseleave="resetStageZoom(this)">${stageInner}</div>
          ${thumbsHtml}
        </div>

        <div class="pd-info">
          <div class="pd-eyebrow">
            <span>${escapeHtml(prod.brand && prod.brand !== 'عام' ? prod.brand : 'معرض أبو رامز')}</span>
            <span aria-hidden="true">•</span>
            <span>${escapeHtml(prod.category || 'عام')}</span>
          </div>

          <h2 class="pd-title">${escapeHtml(prod.name)}</h2>

          <div class="pd-status-row">
            ${getAvailabilityBadgeHtml(prod)}
            ${discountPct > 0 ? `<span class="status-pill discount">توفير <span class="num-en">${discountPct}%</span></span>` : ''}
            ${prod.warranty ? `<span class="product-warranty-tag ${/وكيل|رسمية|معتمد/.test(prod.warranty) ? 'official' : ''}">${svgIcon('i-shield', 'icon icon-sm')}<span>${escapeHtml(prod.warranty)}</span></span>` : ''}
          </div>

          <div class="pd-price-panel">
            <div class="pd-price">${formatMoney(prod.sellPrice)}</div>
            ${oldPrice ? `<span class="pd-price-old">${formatMoneyPlain(oldPrice)}</span>` : ''}
          </div>

          ${(parseFloat(prod.sellPrice) || 0) > 700 ? (() => {
            const p = parseFloat(prod.sellPrice) || 0;
            const markup = Math.max(100, Math.round((p * 0.10) / 50) * 50);
            const totalInst = p + markup;
            const previewMonthly = Math.ceil(Math.max(0, totalInst - Math.round(p * 0.2)) / 12);
            return `
            <details class="installment-calc-box" id="qvInstallmentCalc">
              <summary class="installment-calc-summary">
                <span>حاسبة الأقساط التقديرية</span>
                <span class="installment-calc-preview" id="qvInstPreview">من ${previewMonthly} ${escapeHtml(companySettings.currency || 'شيكل')} / شهر</span>
              </summary>
              <div class="installment-calc-body">
                <div class="inst-row">
                  <label for="qvInstDown">الدفعة الأولى</label>
                  <select id="qvInstDown" data-price="${Math.round(p)}" onchange="recalcQvInstallment()">
                    <option value="0">0% (بدون دفعة)</option>
                    <option value="10">10%</option>
                    <option value="20" selected>20%</option>
                    <option value="30">30%</option>
                    <option value="50">50%</option>
                  </select>
                </div>
                <div class="inst-row">
                  <label for="qvInstMonths">مدة التقسيط (بحد أقصى سنة)</label>
                  <select id="qvInstMonths" onchange="recalcQvInstallment()">
                    <option value="3">3 أشهر</option>
                    <option value="6">6 أشهر</option>
                    <option value="9">9 أشهر</option>
                    <option value="12" selected>12 شهر (سنة واحدة)</option>
                  </select>
                </div>
                <div class="inst-output" id="qvInstOutput"></div>
                <p class="inst-note">يشمل إضافة تقسيط 10% سنوياً على كامل المبلغ (مقرّبة لأقرب 50 شيكل وبحد أدنى 100 شيكل) — للأصناف فوق 700 شيكل وبحد أقصى عام واحد.</p>
              </div>
            </details>`;
          })() : ''}

          <div class="pd-actions">
            ${primaryCtaHtml}
            <button type="button" class="icon-action-btn wish-btn ${wishActive ? 'wish-active' : ''}" style="width:48px;height:48px" data-id="${escapeAttr(prod.id)}" onclick="toggleWishlist(this.dataset.id)" aria-label="المفضلة">
              ${svgIcon('i-heart', 'icon icon-md')}
            </button>
          </div>

          <button type="button" class="btn-pd-compare cmp-btn ${cmpActive ? 'cmp-active' : ''}" data-id="${escapeAttr(prod.id)}" data-label-mode="detail" onclick="toggleCompare(this.dataset.id)" aria-pressed="${cmpActive}">
            ${svgIcon(cmpActive ? 'i-check' : 'i-compare', 'icon icon-md')}
            <span class="cmp-btn-label">${cmpActive ? 'مُضاف للمقارنة (اضغط للإزالة)' : 'مقارنة هذا الجهاز مع جهاز آخر'}</span>
          </button>

          <a href="${escapeAttr(waUrl)}" target="_blank" rel="noopener" class="btn-wa-full">
            ${svgIcon('i-wa', 'icon icon-md')}
            <span>طلب واستفسار مباشر عبر واتساب</span>
          </a>

          <table class="pd-specs-table" aria-label="المواصفات الأساسية">
            <tbody>
              ${specRows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}
            </tbody>
          </table>

          ${prod.description ? `
            <div class="pd-desc-box">
              <strong>الوصف والتفاصيل</strong>
              ${escapeHtml(prod.description)}
            </div>
          ` : ''}

          <div class="pd-secondary-links">
            <a href="${escapeAttr(previewUrl)}" target="_blank" rel="noopener" class="pd-standalone-link">
              ${svgIcon('i-external', 'icon icon-sm')}
              <span>فتح صفحة المنتج المستقلة</span>
            </a>
          </div>
        </div>
      </div>

      ${similar.length ? `
        <div class="pd-similar">
          <h3 class="pd-similar-title">أجهزة مشابهة من نفس القسم</h3>
          <div class="pd-similar-grid">
            ${similar.map(sp => {
              const sImg = sp.thumb || sp.image || '';
              return `
                <button type="button" class="sim-card" data-id="${escapeAttr(sp.id)}" onclick="openQuickView(this.dataset.id)">
                  <div class="sim-img">
                    ${sImg ? `<img src="${escapeAttr(sImg)}" alt="${escapeAttr(sp.name)}" loading="lazy">` : svgIcon(getCategoryIconId(sp.category), 'icon icon-lg')}
                  </div>
                  <div class="sim-name">${escapeHtml(sp.name)}</div>
                  <div class="sim-price">${formatMoneyPlain(sp.sellPrice)}</div>
                </button>
              `;
            }).join('')}
          </div>
        </div>
      ` : ''}
    `;

    modal.classList.add('active');
    setOverlayLock(true);
    recalcQvInstallment();
    const scroller = content;
    scroller.scrollTop = 0;
  }

  function stepQuickViewImage(delta) {
    if (!qvGalleryList.length) return;
    qvGalleryIndex = (qvGalleryIndex + delta + qvGalleryList.length) % qvGalleryList.length;
    const thumbs = document.querySelectorAll('#qvGridContent .pd-thumb');
    const targetBtn = thumbs[qvGalleryIndex];
    if (targetBtn) selectProductThumb(targetBtn);
  }

  function selectProductThumb(btn) {
    const main = document.getElementById('pdMainImg');
    const stage = document.getElementById('pdStage');
    if (!main || !btn?.dataset?.src) return;
    if (btn.dataset.idx !== undefined) {
      const parsed = parseInt(btn.dataset.idx, 10);
      if (!isNaN(parsed)) qvGalleryIndex = parsed;
    }
    stage?.classList.remove('zoomed', 'is-hover-zoom');
    main.style.opacity = '0.35';
    setTimeout(() => {
      main.src = btn.dataset.src;
      main.style.opacity = '1';
    }, 100);
    btn.parentElement?.querySelectorAll('.pd-thumb').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  }

  function closeQuickView() {
    document.getElementById('quickViewModal')?.classList.remove('active');
    syncBackdrop();
  }

  // ========================================================================
  // 12b. Restock Alert Modal ("نبّهني عند التوفر")
  // ========================================================================
  function openRestockModal(productId) {
    const prod = allProducts.find(p => String(p.id) === String(productId));
    if (!prod) return;

    const modal = document.getElementById('restockModal');
    const preview = document.getElementById('restockProductPreview');
    const form = document.getElementById('restockForm');
    const successBox = document.getElementById('restockSuccessBox');
    const idInput = document.getElementById('restockProductId');
    const phoneInput = document.getElementById('restockPhoneInput');
    const submitBtn = document.getElementById('restockSubmitBtn');
    if (!modal || !form) return;

    if (idInput) idInput.value = String(prod.id);
    if (preview) {
      const img = prod.thumb || prod.image || '';
      preview.innerHTML = `
        <div class="restock-prod-thumb">
          ${img ? `<img src="${escapeAttr(img)}" alt="${escapeAttr(prod.name)}">` : svgIcon(getCategoryIconId(prod.category), 'icon icon-md')}
        </div>
        <div class="restock-prod-meta">
          <div class="restock-prod-name">${escapeHtml(prod.name)}</div>
          <div class="restock-prod-sub">${escapeHtml(prod.brand || 'معرض أبو رامز')}${prod.code ? ' • ' + escapeHtml(prod.code) : ''}</div>
        </div>
      `;
    }

    form.style.display = 'block';
    if (successBox) { successBox.style.display = 'none'; successBox.innerHTML = ''; }
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = `${svgIcon('i-bell', 'icon icon-md')}<span>تفعيل تنبيه التوفر</span>`;
    }

    modal.classList.add('active');
    setOverlayLock(true);
    setTimeout(() => phoneInput?.focus(), 180);
  }

  function closeRestockModal() {
    document.getElementById('restockModal')?.classList.remove('active');
    syncBackdrop();
  }

  async function submitRestockAlert(event) {
    if (event) event.preventDefault();
    const productId = (document.getElementById('restockProductId')?.value || '').trim();
    const prod = allProducts.find(p => String(p.id) === productId);
    const phoneInput = document.getElementById('restockPhoneInput');
    const nameInput = document.getElementById('restockNameInput');
    const notesInput = document.getElementById('restockNotesInput');
    const submitBtn = document.getElementById('restockSubmitBtn');
    const form = document.getElementById('restockForm');
    const successBox = document.getElementById('restockSuccessBox');

    const phone = (phoneInput?.value || '').trim();
    const digitsOnly = phone.replace(/[^\d]/g, '');
    phoneInput?.classList.remove('field-error');
    if (!phone || digitsOnly.length < 7) {
      phoneInput?.classList.add('field-error');
      phoneInput?.focus();
      showToast('يرجى إدخال رقم هاتف أو واتساب صحيح', 'error');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = `<span>جاري تسجيل طلب التنبيه...</span>`;
    }

    try {
      const res = await fetch('/api/public/restock-alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId,
          productName: prod?.name || '',
          productCode: prod?.code || '',
          productBrand: prod?.brand || '',
          phone,
          name: (nameInput?.value || '').trim(),
          notes: (notesInput?.value || '').trim()
        })
      });
      const data = await res.json();
      if (data && data.success) {
        if (form) form.style.display = 'none';
        if (successBox) {
          const waMsg = `مرحباً ${companySettings.name}،\nسجلت رقمي (${phone}) لتنبيهي فور توفر الجهاز: ${prod?.name || ''}${prod?.code ? ' [' + prod.code + ']' : ''}`;
          successBox.innerHTML = `
            <div class="restock-success-icon">${svgIcon('i-check-circle', 'icon icon-lg')}</div>
            <h4>${data.duplicate ? 'رقمك مسجل مسبقاً!' : 'تم تفعيل التنبيه بنجاح!'}</h4>
            <p>${escapeHtml(data.message || 'سنبلغك فور توفر الجهاز في المعرض.')}</p>
            <div class="restock-success-actions">
              <a href="${escapeAttr(buildWaUrl(waMsg))}" target="_blank" rel="noopener" class="btn-wa-full">
                ${svgIcon('i-wa', 'icon icon-md')}
                <span>تأكيد سريع عبر واتساب</span>
              </a>
              <button type="button" class="btn-outline-pill" style="justify-content:center" onclick="closeRestockModal()">متابعة التصفح</button>
            </div>
          `;
          successBox.style.display = 'block';
        }
        showToast(data.message || 'تم تسجيل التنبيه بنجاح');
      } else {
        showToast((data && data.error) || 'تعذر تسجيل التنبيه، حاول مجدداً', 'error');
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = `${svgIcon('i-bell', 'icon icon-md')}<span>تفعيل تنبيه التوفر</span>`;
        }
      }
    } catch (err) {
      showToast('تعذر الاتصال بالخادم، تحقق من الإنترنت', 'error');
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = `${svgIcon('i-bell', 'icon icon-md')}<span>تفعيل تنبيه التوفر</span>`;
      }
    }
  }

  // ========================================================================
  // 13. Navigation Drawers, Dropdowns & Promo Popup
  // ========================================================================
  function toggleCatsDropdown(e) {
    if (e) e.stopPropagation();
    const item = document.getElementById('catsDropdownItem');
    const btn = document.getElementById('catsDropdownBtn');
    if (!item) return;
    const isOpen = item.classList.toggle('open');
    btn?.setAttribute('aria-expanded', String(isOpen));
  }

  function closeCatsDropdown() {
    const item = document.getElementById('catsDropdownItem');
    const btn = document.getElementById('catsDropdownBtn');
    item?.classList.remove('open');
    btn?.setAttribute('aria-expanded', 'false');
  }

  function openMobileMenu() {
    closeAllDrawers(true);
    setOverlayLock(true);
    document.getElementById('mobileMenuDrawer')?.classList.add('active');
  }

  function closeMobileMenu() {
    document.getElementById('mobileMenuDrawer')?.classList.remove('active');
    syncBackdrop();
  }

  function focusMobileSearch() {
    const bar = document.getElementById('mobileSearchBar');
    const input = document.getElementById('mobileSearchInput');
    bar?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setTimeout(() => input?.focus(), 260);
  }

  function setOverlayLock(locked) {
    document.body.classList.toggle('overlay-open', locked);
    const backdrop = document.getElementById('sharedBackdrop');
    if (backdrop) {
      const anyDrawer = Boolean(document.querySelector('.drawer.active'));
      backdrop.classList.toggle('active', anyDrawer);
    }
  }

  function syncBackdrop() {
    const anyDrawer = Boolean(document.querySelector('.drawer.active'));
    const anyModal = Boolean(document.querySelector('.modal-overlay.active'));
    const cmpOpen = Boolean(document.getElementById('compareModal')?.classList.contains('active'));
    const backdrop = document.getElementById('sharedBackdrop');
    if (backdrop) backdrop.classList.toggle('active', anyDrawer);
    document.body.classList.toggle('overlay-open', anyDrawer || anyModal);
    document.body.classList.toggle('compare-modal-open', cmpOpen);
  }

  function closeAllDrawers(keepBackdrop = false) {
    document.querySelectorAll('.drawer.active').forEach(d => d.classList.remove('active'));
    if (!keepBackdrop) syncBackdrop();
  }

  // Promo Popup
  function checkPromoPopup(popupOffer) {
    if (!popupOffer || !popupOffer.enabled) return;
    if (localStorage.getItem('promo_popup_disabled') === '1') return;
    if (sessionStorage.getItem('promo_popup_seen')) return;

    setText('popupTitle', popupOffer.title || 'أهلاً بكم في متجرنا');
    setText('popupDesc', popupOffer.subtitle || '');
    setText('popupBadge', popupOffer.badge || 'عرض خاص');

    const img = document.getElementById('popupImg');
    if (img) {
      if (popupOffer.image) {
        img.src = popupOffer.image;
        img.style.display = 'block';
      } else {
        img.style.display = 'none';
      }
    }
    if (popupOffer.buttonText) setText('popupBtnText', popupOffer.buttonText);

    setTimeout(() => {
      document.getElementById('promoPopup')?.classList.add('active');
      syncBackdrop();
    }, 1200);
  }

  function closePromoPopup() {
    document.getElementById('promoPopup')?.classList.remove('active');
    sessionStorage.setItem('promo_popup_seen', 'true');
    syncBackdrop();
  }

  function closePromoPopupPermanently() {
    localStorage.setItem('promo_popup_disabled', '1');
    closePromoPopup();
  }

  function handlePopupClick() {
    closePromoPopup();
    document.getElementById('categoriesSection')?.scrollIntoView({ behavior: 'smooth' });
  }

  // ========================================================================
  // 14. Scroll Effects & Reveal Observer
  // ========================================================================
  function initHeaderScroll() {
    const header = document.getElementById('siteHeader');
    if (!header) return;
    const onScroll = () => header.classList.toggle('scrolled', window.scrollY > 18);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  function observeReveals() {
    const els = document.querySelectorAll('.reveal:not(.in-view)');
    if (prefersReducedMotion || !('IntersectionObserver' in window)) {
      els.forEach(el => el.classList.add('in-view'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -30px 0px' });
    els.forEach(el => io.observe(el));
  }

  // Close overlays/menus on Escape or outside click
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closePromoPopup();
      closeRestockModal();
      closeQuickView();
      closeCompareModal();
      closeAllDrawers();
      closeCatsDropdown();
      hideSearchSuggestions();
    }
  });

  document.addEventListener('click', (e) => {
    const catsWrap = document.getElementById('catsDropdownItem');
    if (catsWrap && !catsWrap.contains(e.target)) closeCatsDropdown();

    const searchWrap = document.querySelector('.header-search');
    if (searchWrap && !searchWrap.contains(e.target)) hideSearchSuggestions();
  });

  // Expose handlers referenced by HTML attributes
  Object.assign(window, {
    toggleCatsDropdown,
    closeCatsDropdown,
    openMobileMenu,
    closeMobileMenu,
    focusMobileSearch,
    handleSearchInput,
    handleSearchKeydown,
    showSearchSuggestions,
    hideSearchSuggestions,
    clearSearch,
    goToHeroSlide,
    nextHeroSlide,
    prevHeroSlide,
    toggleAllCategoriesView,
    handleCategoryImgError,
    handleProductImgError,
    switchCardImage,
    handleStageZoomMove,
    resetStageZoom,
    scrollCarouselStrip,
    clearRecentlyViewed,
    handleOfferClick,
    addBundleToCart,
    filterByCategory,
    filterByBrand,
    clearCategoryFilter,
    clearBrandFilter,
    clearAllFilters,
    toggleInStockOnly,
    filterInStockQuick,
    applyFiltersAndSort,
    loadMoreStoreProducts,
    toggleWishlist,
    openWishlistDrawer,
    closeWishlistDrawer,
    toggleCompare,
    handleToolbarCompareClick,
    clearCompare,
    openCompareModal,
    closeCompareModal,
    renderCompareModal,
    openCartDrawer,
    closeCartDrawer,
    closeAllDrawers,
    addToCart,
    changeCartItemQty,
    removeCartItem,
    shareCartViaWhatsApp,
    copySharedCartLink,
    handleDeliveryZoneChange,
    handleDeliveryCityChange,
    handleCustomDeliveryCityInput: (val) => { customDeliveryCity = String(val || ''); },
    submitStoreOrder,
    openQuickView,
    closeQuickView,
    stepQuickViewImage,
    selectProductThumb,
    openRestockModal,
    closeRestockModal,
    submitRestockAlert,
    closePromoPopup,
    closePromoPopupPermanently,
    handlePopupClick,
    setQuickFilter,
    handlePriceRangeInput,
    setCatalogViewMode,
    recalcQvInstallment,
    openTrackOrderModal,
    closeTrackOrderModal,
    submitOrderTracking
  });

  function recalcQvInstallment() {
    const downSel = document.getElementById('qvInstDown');
    const monthsSel = document.getElementById('qvInstMonths');
    const out = document.getElementById('qvInstOutput');
    const preview = document.getElementById('qvInstPreview');
    if (!downSel || !monthsSel || !out) return;
    const price = parseFloat(downSel.dataset.price) || 0;
    const downPct = parseFloat(downSel.value) || 0;
    const months = Math.min(12, Math.max(1, parseInt(monthsSel.value, 10) || 12));
    const eligible = price > 700;
    const markup = eligible ? Math.max(100, Math.round((price * 0.10) / 50) * 50) : 0;
    const totalWithMarkup = price + markup;
    const downAmt = Math.round(price * (downPct / 100));
    const remaining = Math.max(0, totalWithMarkup - downAmt);
    const monthly = Math.ceil(remaining / months);
    const curr = escapeHtml(companySettings.currency || 'شيكل');
    out.innerHTML =
      `<span>إضافة التقسيط (10%): <strong>+${markup} ${curr}</strong></span>` +
      `<span>الإجمالي بالتقسيط: <strong>${totalWithMarkup} ${curr}</strong></span>` +
      `<span>الدفعة الأولى: <strong>${downAmt} ${curr}</strong></span>` +
      `<span>القسط الشهري: <strong>${monthly} ${curr} / شهر</strong></span>`;
    if (preview) preview.textContent = `${monthly} ${companySettings.currency || 'شيكل'} / شهر`;
  }

  function openTrackOrderModal() {
    const modal = document.getElementById('trackOrderModal');
    if (!modal) return;
    const res = document.getElementById('trackOrderResult');
    if (res) { res.style.display = 'none'; res.innerHTML = ''; res.classList.remove('is-error'); }
    modal.classList.add('active');
    setOverlayLock(true);
    setTimeout(() => document.getElementById('trackOrderIdInput')?.focus(), 100);
  }

  function closeTrackOrderModal() {
    document.getElementById('trackOrderModal')?.classList.remove('active');
    syncBackdrop();
  }

  async function submitOrderTracking(ev) {
    ev.preventDefault();
    const id = (document.getElementById('trackOrderIdInput')?.value || '').trim();
    const phone = (document.getElementById('trackOrderPhoneInput')?.value || '').trim();
    const btn = document.getElementById('trackOrderSubmitBtn');
    const box = document.getElementById('trackOrderResult');
    if (!box) return;
    box.classList.remove('is-error');
    box.style.display = 'block';
    box.innerHTML = 'جاري البحث عن الطلب...';
    if (btn) btn.disabled = true;
    try {
      const resp = await fetch(`/api/public/orders/track?id=${encodeURIComponent(id)}&phone=${encodeURIComponent(phone)}`);
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.success || !data.order) {
        box.classList.add('is-error');
        box.textContent = data.error || 'تعذر العثور على الطلب. تأكد من الرقم والهاتف.';
        return;
      }
      const o = data.order;
      const step = Number(o.statusStep) || 1;
      const curr = escapeHtml(companySettings.currency || 'شيكل');
      const steps = [
        { n: 1, label: 'تم استلام الطلب (قيد المراجعة)' },
        { n: 2, label: 'تم تأكيد الطلب وتجهيزه' },
        { n: 3, label: 'خرج مع التوصيل' },
        { n: 4, label: 'تم التسليم بنجاح' }
      ];
      const timelineHtml = step === 0
        ? `<div class="track-step" style="color:var(--danger);font-weight:800"><span class="track-step-dot" style="background:var(--danger)"></span><span>تم إلغاء الطلب</span></div>`
        : steps.map(s => `<div class="track-step ${step >= s.n ? 'done' : ''}"><span class="track-step-dot"></span><span>${s.label}</span></div>`).join('');
      const dateStr = o.createdAt ? new Date(o.createdAt).toLocaleDateString('ar-EG') : '--';
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <strong>طلب #${escapeHtml(o.id)}</strong>
          <span class="status-pill">${escapeHtml(o.statusLabel)}</span>
        </div>
        <div class="track-timeline">${timelineHtml}</div>
        <div class="track-meta-grid">
          <div>التاريخ: <strong>${escapeHtml(dateStr)}</strong></div>
          <div>عدد القطع: <strong>${o.itemsCount || 0}</strong></div>
          <div>المدينة: <strong>${escapeHtml(o.city || 'غير محددة')}</strong></div>
          <div>الإجمالي: <strong>${Math.round(o.total || 0)} ${curr}</strong></div>
        </div>
      `;
    } catch (_) {
      box.classList.add('is-error');
      box.textContent = 'تعذر الاتصال بالخادم حالياً، يرجى المحاولة بعد قليل.';
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // Boot
  window.addEventListener('DOMContentLoaded', () => {
    setText('yearSpan', String(new Date().getFullYear()));
    setCatalogViewMode(catalogViewMode);
    document.addEventListener('error', (ev) => {
      const img = ev.target;
      if (img && img.tagName === 'IMG' && !img.dataset.fallbackApplied) {
        img.dataset.fallbackApplied = '1';
        img.classList.add('is-broken');
        if (!img.src.includes('company-logo')) {
          img.src = DEFAULT_LOGO_URL;
        }
      }
    }, true);
    initHeaderScroll();
    initHeroSlider();
    observeReveals();
    updateOpenStatusBadges();
    initStore();
  });
})();
