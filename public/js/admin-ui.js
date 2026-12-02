/* =========================================================
   Abu Ramez Admin — Modern UI Controller (Theme & Sidebar)
   ========================================================= */
(function () {
  const THEME_KEY = 'aboramez_admin_theme';
  const SIDEBAR_KEY = 'aboramez_admin_sidebar_collapsed';

  function getSavedTheme() {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
    } catch (e) {
      return 'light';
    }
  }

  function applyThemeUI(theme) {
    const isDark = theme === 'dark';
    if (isDark) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }

    const iconEl = document.getElementById('themeToggleIcon');
    const textEl = document.getElementById('themeToggleText');
    if (iconEl) iconEl.textContent = isDark ? '☀️' : '🌙';
    if (textEl) textEl.textContent = isDark ? 'فاتح' : 'داكن';

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#0b1120' : '#2563eb');
    }
  }

  function toggleAdminTheme() {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (e) {}
    applyThemeUI(next);
  }

  function openAdminSidebarMobile() {
    document.body.classList.add('sidebar-mobile-open');
  }

  function closeAdminSidebarMobile() {
    document.body.classList.remove('sidebar-mobile-open');
  }

  function toggleAdminSidebar() {
    if (window.innerWidth <= 1024) {
      if (document.body.classList.contains('sidebar-mobile-open')) {
        closeAdminSidebarMobile();
      } else {
        openAdminSidebarMobile();
      }
      return;
    }

    const collapsed = document.body.classList.toggle('sidebar-collapsed');
    try {
      localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0');
    } catch (e) {}
  }

  function initAdminModernUI() {
    applyThemeUI(getSavedTheme());

    try {
      if (window.innerWidth > 1024 && localStorage.getItem(SIDEBAR_KEY) === '1') {
        document.body.classList.add('sidebar-collapsed');
      }
    } catch (e) {}

    // Auto-close sidebar drawer on mobile/tablet after choosing a section
    const sidebar = document.getElementById('adminSidebar');
    if (sidebar) {
      sidebar.addEventListener('click', function (ev) {
        const btn = ev.target && ev.target.closest ? ev.target.closest('.nav-tab-btn') : null;
        if (btn && window.innerWidth <= 1024) {
          closeAdminSidebarMobile();
        }
      });
    }

    // Close mobile sidebar drawer on Escape
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && document.body.classList.contains('sidebar-mobile-open')) {
        closeAdminSidebarMobile();
      }
    });
  }

  window.toggleAdminTheme = toggleAdminTheme;
  window.toggleAdminSidebar = toggleAdminSidebar;
  window.openAdminSidebarMobile = openAdminSidebarMobile;
  window.closeAdminSidebarMobile = closeAdminSidebarMobile;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAdminModernUI);
  } else {
    initAdminModernUI();
  }
})();
