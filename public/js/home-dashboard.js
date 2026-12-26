/* =====================================================================
   Abu Ramez Admin — Executive Home / Today Geometric Dashboard
   Pure inline SVG charts (no external CDN), fully theme & RTL aware.
   ===================================================================== */
(function () {
  let activeChartRange = '7d'; // '7d' | '6m' | '24h'
  let lastStats = null;

  function safeEsc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getCurrency() {
    return (window.state && window.state.settings && window.state.settings.currency) || 'شيكل';
  }

  function isCashier() {
    return Boolean(document.body && document.body.classList.contains('role-cashier')) ||
      Boolean(window.currentUser && window.currentUser.role === 'cashier');
  }

  function fmtNum(v) {
    return Math.round(Number(v) || 0).toLocaleString('en-US');
  }

  function fmtMoney(v) {
    return `${fmtNum(v)} ${getCurrency()}`;
  }

  function fmtCompact(v) {
    const n = Number(v) || 0;
    if (Math.abs(n) >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
    if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K`;
    return String(Math.round(n));
  }

  function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  function periodLabelArabic(period) {
    const map = {
      '24h': 'آخر 24 ساعة',
      'today': 'اليوم',
      'week': 'هذا الأسبوع',
      'month': 'هذا الشهر',
      'year': 'هذه السنة',
      'all': 'كل الأوقات',
      'custom': 'فترة مخصصة'
    };
    return map[period] || 'كل الأوقات';
  }

  function syncPeriodPills(period) {
    document.querySelectorAll('#hmPeriodPills .hm-period-pill').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-hm-period') === period);
    });
    const badge = document.getElementById('hmPeriodBadge');
    if (badge) {
      let extra = '';
      if (period === 'custom' && window.state) {
        extra = ` (${window.state.dashboardStartDate || 'البداية'} → ${window.state.dashboardEndDate || 'الآن'})`;
      }
      badge.innerHTML = `الفترة النشطة: <strong>${safeEsc(periodLabelArabic(period) + extra)}</strong>`;
    }
    const customRow = document.getElementById('hmCustomDatesRow');
    if (customRow && period !== 'custom') {
      customRow.style.display = 'none';
    }
  }

  function buildSparkBars(values) {
    if (!Array.isArray(values) || values.length === 0) return '';
    const max = Math.max(1, ...values.map(v => Math.max(0, Number(v) || 0)));
    return values.map(v => {
      const pct = Math.max(18, Math.round(((Math.max(0, Number(v) || 0)) / max) * 100));
      return `<i style="height:${pct}%"></i>`;
    }).join('');
  }

  function renderMultiBarChart(stats) {
    const box = document.getElementById('hmTrendChartBox');
    if (!box) return;
    const charts = (stats && stats.charts) || {};
    let series = [];
    if (activeChartRange === '6m') series = charts.trend6m || [];
    else if (activeChartRange === '24h') series = charts.hourly24h || [];
    else series = charts.trend7d || [];

    if (!series.length) {
      box.innerHTML = '<div class="hm-empty-chart">لا توجد بيانات زمنية كافية للرسم البياني</div>';
      return;
    }

    const showProfit = !isCashier();
    const keys = showProfit
      ? [
          { key: 'sales', label: 'المبيعات', color: 'var(--adm-primary)' },
          { key: 'receipts', label: 'المقبوضات', color: 'var(--adm-purple)' },
          { key: 'profit', label: 'الربح', color: 'var(--adm-success)' },
          { key: 'debts', label: 'ديون جديدة', color: 'var(--adm-warning)' }
        ]
      : [
          { key: 'sales', label: 'المبيعات', color: 'var(--adm-primary)' },
          { key: 'receipts', label: 'المقبوضات', color: 'var(--adm-purple)' },
          { key: 'debts', label: 'ديون جديدة', color: 'var(--adm-warning)' }
        ];

    const maxVal = Math.max(
      10,
      ...series.flatMap(pt => keys.map(k => Math.max(0, Number(pt[k.key]) || 0)))
    );

    const W = 640;
    const H = 220;
    const padL = 46;
    const padR = 14;
    const padT = 18;
    const padB = 38;
    const chartW = W - padL - padR;
    const chartH = H - padT - padB;
    const groupW = chartW / series.length;
    const barGap = 3;
    const barW = Math.max(6, Math.min(18, (groupW - 14 - barGap * (keys.length - 1)) / keys.length));
    const totalBarsW = barW * keys.length + barGap * (keys.length - 1);

    let gridSvg = '';
    for (let i = 0; i <= 4; i++) {
      const val = (maxVal / 4) * i;
      const y = padT + chartH - (chartH * i) / 4;
      gridSvg += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"
          stroke="var(--adm-border-strong)" stroke-dasharray="${i === 0 ? 'none' : '3 4'}" stroke-opacity="${i === 0 ? '0.85' : '0.45'}" stroke-width="1"/>
        <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end"
          fill="var(--adm-text-muted)" font-size="10" font-weight="700" font-family="inherit">${fmtCompact(val)}</text>
      `;
    }

    let barsSvg = '';
    const linePts = [];

    series.forEach((pt, idx) => {
      const gx = padL + idx * groupW;
      const startX = gx + (groupW - totalBarsW) / 2;
      const tooltipLines = keys.map(k => `${k.label}: ${fmtMoney(pt[k.key])}`).join('\n');
      const fullLabel = pt.shortDate ? `${pt.label} (${pt.shortDate})` : pt.label;

      barsSvg += `<g class="hm-svg-bar-group"><title>${safeEsc(fullLabel + '\n' + tooltipLines)}</title>`;
      // Subtle hover pillar backdrop
      barsSvg += `<rect x="${(gx + 3).toFixed(1)}" y="${padT}" width="${Math.max(4, groupW - 6).toFixed(1)}" height="${chartH}" rx="6" fill="var(--adm-primary)" fill-opacity="0.03"/>`;

      keys.forEach((k, bi) => {
        const val = Math.max(0, Number(pt[k.key]) || 0);
        const h = val > 0 ? Math.max(4, (val / maxVal) * chartH) : 2;
        const x = startX + bi * (barW + barGap);
        const y = padT + chartH - h;
        barsSvg += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="3.5" fill="${k.color}" fill-opacity="${val > 0 ? '0.94' : '0.18'}"/>`;
      });

      // Sales smooth trend point
      const sVal = Math.max(0, Number(pt.sales) || 0);
      const cx = gx + groupW / 2;
      const cy = padT + chartH - (sVal / maxVal) * chartH;
      linePts.push({ cx, cy });

      barsSvg += `<text x="${cx.toFixed(1)}" y="${H - 18}" text-anchor="middle" fill="var(--adm-text-secondary)" font-size="10.5" font-weight="800" font-family="inherit">${safeEsc(pt.label)}</text>`;
      if (pt.shortDate) {
        barsSvg += `<text x="${cx.toFixed(1)}" y="${H - 5}" text-anchor="middle" fill="var(--adm-text-muted)" font-size="9" font-weight="700" font-family="inherit">${safeEsc(pt.shortDate)}</text>`;
      }
      barsSvg += '</g>';
    });

    // Trend polyline overlaying sales
    let lineSvg = '';
    if (linePts.length > 1) {
      const pathD = linePts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.cy.toFixed(1)}`).join(' ');
      lineSvg = `<path d="${pathD}" fill="none" stroke="var(--adm-primary)" stroke-width="2" stroke-opacity="0.45" stroke-dasharray="4 3"/>`;
      lineSvg += linePts.map(p => `<circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="3" fill="var(--adm-bg-surface)" stroke="var(--adm-primary)" stroke-width="1.8"/>`).join('');
    }

    box.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" width="100%" height="220" preserveAspectRatio="xMidYMid meet" style="display:block; direction:ltr;">
        ${gridSvg}
        ${barsSvg}
        ${lineSvg}
      </svg>
    `;
  }

  function renderDonut(boxId, segments, centerTop, centerBottom, size = 166, thickness = 22) {
    const box = document.getElementById(boxId);
    if (!box) return;
    const total = segments.reduce((acc, s) => acc + Math.max(0, Number(s.value) || 0), 0);
    const r = (size - thickness) / 2;
    const c = 2 * Math.PI * r;
    const half = size / 2;

    let arcs = '';
    if (total <= 0) {
      arcs = `<circle cx="${half}" cy="${half}" r="${r}" fill="none" stroke="var(--adm-bg-muted)" stroke-width="${thickness}"/>`;
    } else {
      let offset = 0;
      arcs = segments.map(s => {
        const val = Math.max(0, Number(s.value) || 0);
        if (val <= 0) return '';
        const frac = val / total;
        const dash = Math.max(2, frac * c);
        const svg = `
          <circle cx="${half}" cy="${half}" r="${r}" fill="none"
            stroke="${s.color}" stroke-width="${thickness}"
            stroke-dasharray="${dash.toFixed(2)} ${(c - dash).toFixed(2)}"
            stroke-dashoffset="${(-offset).toFixed(2)}"
            transform="rotate(-90 ${half} ${half})"
            stroke-linecap="butt">
            <title>${safeEsc(s.label)}: ${safeEsc(fmtNum(val))} (${(frac * 100).toFixed(1)}%)</title>
          </circle>
        `;
        offset += dash;
        return svg;
      }).join('');
    }

    box.innerHTML = `
      <div style="position:relative; width:${size}px; height:${size}px; display:flex; align-items:center; justify-content:center;">
        <svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" style="display:block;">
          <circle cx="${half}" cy="${half}" r="${r}" fill="none" stroke="var(--adm-bg-muted)" stroke-width="${thickness}" stroke-opacity="0.5"/>
          ${arcs}
        </svg>
        <div style="position:absolute; text-align:center; pointer-events:none; max-width:${size - thickness * 2.2}px;">
          <div style="font-size:0.68rem; font-weight:700; color:var(--adm-text-muted);">${safeEsc(centerTop)}</div>
          <div style="font-size:0.98rem; font-weight:900; color:var(--adm-text); line-height:1.15;">${safeEsc(centerBottom)}</div>
        </div>
      </div>
    `;
  }

  function renderCashflowGauge(stats) {
    const box = document.getElementById('hmCashflowGaugeBox');
    if (!box) return;
    const rec = Math.max(0, Number(stats.receivedVouchersTotal) || 0);
    const pay = Math.max(0, Number(stats.paymentVouchersTotal) || 0);
    const net = Number(stats.netVouchersCashFlow) || (rec - pay);
    const sum = rec + pay;
    const ratio = sum > 0 ? Math.min(1, rec / sum) : 0.5;
    const pct = sum > 0 ? Math.round(ratio * 100) : 0;

    // Semi-circle gauge
    const W = 230, H = 128, r = 82, cx = 115, cy = 108;
    const halfCirc = Math.PI * r;
    const fillLen = halfCirc * ratio;

    box.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" width="230" height="128" style="display:block; max-width:100%;">
        <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}"
          fill="none" stroke="var(--adm-danger-soft)" stroke-width="18" stroke-linecap="round"/>
        <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}"
          fill="none" stroke="var(--adm-purple)" stroke-width="18" stroke-linecap="round"
          stroke-dasharray="${fillLen.toFixed(1)} ${halfCirc.toFixed(1)}"/>
        <text x="${cx}" y="${cy - 28}" text-anchor="middle" fill="var(--adm-text-muted)" font-size="11" font-weight="700" font-family="inherit">صافي حركة الصندوق</text>
        <text x="${cx}" y="${cy - 6}" text-anchor="middle" fill="${net >= 0 ? 'var(--adm-success-text)' : 'var(--adm-danger-text)'}" font-size="17" font-weight="900" font-family="inherit">${net >= 0 ? '+' : ''}${fmtCompact(net)} ${safeEsc(getCurrency())}</text>
        <text x="${cx - r + 4}" y="${cy + 16}" text-anchor="middle" fill="var(--adm-purple-text)" font-size="10" font-weight="800" font-family="inherit">قبض ${pct}%</text>
        <text x="${cx + r - 4}" y="${cy + 16}" text-anchor="middle" fill="var(--adm-danger-text)" font-size="10" font-weight="800" font-family="inherit">صرف ${sum > 0 ? 100 - pct : 0}%</text>
      </svg>
      <div style="display:flex; justify-content:space-between; width:100%; font-size:0.76rem; font-weight:800; padding:0 0.25rem; margin-top:0.2rem;">
        <span style="color:var(--adm-purple-text);">📥 مقبوضات: ${fmtMoney(rec)}</span>
        <span style="color:var(--adm-danger-text);">📤 صرف: ${fmtMoney(pay)}</span>
      </div>
    `;

    const barEl = document.getElementById('hmVoucherMethodsBar');
    const legEl = document.getElementById('hmVoucherMethodsLegend');
    const cash = Math.max(0, Number(stats.receivedCashTotal) || 0);
    const chk = Math.max(0, Number(stats.receivedCheckTotal) || 0);
    const trf = Math.max(0, Number(stats.receivedTransferTotal) || 0);
    const mix = Math.max(0, Number(stats.receivedMixedTotal) || 0);
    const mTotal = cash + chk + trf + mix;

    if (barEl) {
      if (mTotal <= 0) {
        barEl.innerHTML = '<span style="width:100%; background:var(--adm-bg-muted);"></span>';
      } else {
        barEl.innerHTML = [
          { v: cash, c: 'var(--adm-success)' },
          { v: chk, c: 'var(--adm-warning)' },
          { v: trf, c: 'var(--adm-info)' },
          { v: mix, c: 'var(--adm-purple)' }
        ].map(x => `<span style="width:${((x.v / mTotal) * 100).toFixed(1)}%; background:${x.c};"></span>`).join('');
      }
    }
    if (legEl) {
      legEl.innerHTML = [
        { l: 'كاش', v: cash, c: 'var(--adm-success)' },
        { l: 'شيكات', v: chk, c: 'var(--adm-warning)' },
        { l: 'تحويل', v: trf, c: 'var(--adm-info)' },
        { l: 'مختلط', v: mix, c: 'var(--adm-purple)' }
      ].filter(x => x.v > 0 || x.l === 'كاش' || x.l === 'شيكات')
        .map(x => `<span style="display:inline-flex;align-items:center;gap:4px;"><i style="width:8px;height:8px;border-radius:2px;background:${x.c};display:inline-block;"></i>${x.l}: ${fmtNum(x.v)}</span>`)
        .join('');
    }
  }

  function renderDebtsSection(stats) {
    const debts = stats.debtsOverview || {};
    const custDebt = Math.max(0, Number(debts.totalCustomerDebt) || 0);
    const suppDebt = Math.max(0, Number(debts.totalSupplierDebt) || 0);
    const netPos = Number(debts.netDebtPosition ?? (custDebt - suppDebt));

    setText('hmTotalCustDebt', fmtMoney(custDebt));
    setText('hmDebtorsCountSub', `${debts.debtorsCount || 0} زبون بذمة مستحقة`);
    setText('hmTotalSuppDebt', fmtMoney(suppDebt));
    setText('hmCreditorsCountSub', `${debts.creditorsCount || 0} مورد له رصيد`);
    setText('hmNetDebtPos', `${netPos >= 0 ? '+' : ''}${fmtMoney(netPos)}`);
    setText('hmCustCreditSub', `أرصدة دائنة للزبائن: ${fmtMoney(debts.totalCustomerCredit || 0)}`);

    const ratioBar = document.getElementById('hmDebtPositionBar');
    if (ratioBar) {
      const sum = custDebt + suppDebt;
      if (sum <= 0) {
        ratioBar.innerHTML = '<span style="width:100%; background:var(--adm-bg-muted);"></span>';
      } else {
        ratioBar.innerHTML = `
          <span style="width:${((custDebt / sum) * 100).toFixed(1)}%; background:var(--adm-warning);" title="ديون لنا عند الزبائن"></span>
          <span style="width:${((suppDebt / sum) * 100).toFixed(1)}%; background:var(--adm-danger);" title="التزامات للموردين"></span>
        `;
      }
    }

    const winBox = document.getElementById('hmDebtWindowsList');
    if (winBox) {
      const w = debts.windows || {};
      const rows = [
        { key: 'last24h', label: '⚡ آخر 24 ساعة', data: w.last24h || {} },
        { key: 'week', label: '📅 هذا الأسبوع', data: w.week || {} },
        { key: 'month', label: '🗓️ هذا الشهر', data: w.month || {} },
        { key: 'year', label: '📆 هذه السنة', data: w.year || {} },
        { key: 'all', label: '🌟 إجمالي السجل', data: w.all || {} }
      ];
      const maxVal = Math.max(
        1,
        ...rows.flatMap(r => [Number(r.data.remainingDebt) || 0, Number(r.data.collectedReceipts) || 0])
      );

      winBox.innerHTML = rows.map(r => {
        const dVal = Math.max(0, Number(r.data.remainingDebt) || 0);
        const cVal = Math.max(0, Number(r.data.collectedReceipts) || 0);
        const net = dVal - cVal;
        const dPct = Math.min(100, (dVal / maxVal) * 100);
        const cPct = Math.min(100, (cVal / maxVal) * 100);
        return `
          <div class="hm-dw-row">
            <div class="hm-dw-head">
              <div class="hm-dw-title">
                <span>${r.label}</span>
                <small style="color:var(--adm-text-muted); font-weight:700;">(${r.data.invoicesCount || 0} فاتورة ذمم)</small>
              </div>
              <span class="hm-dw-net ${net > 0 ? 'up' : 'down'}">
                ${net > 0 ? `زيادة +${fmtCompact(net)}` : `صافي تحصيل ${fmtCompact(Math.abs(net))}`}
              </span>
            </div>
            <div class="hm-dw-bars">
              <div class="hm-dw-track">
                <div class="hm-dw-track-bg"><div class="hm-dw-track-fill debt" style="width:${dPct.toFixed(1)}%;"></div></div>
                <span class="hm-dw-num">دين: ${fmtNum(dVal)}</span>
              </div>
              <div class="hm-dw-track">
                <div class="hm-dw-track-bg"><div class="hm-dw-track-fill coll" style="width:${cPct.toFixed(1)}%;"></div></div>
                <span class="hm-dw-num">تحصيل: ${fmtNum(cVal)}</span>
              </div>
            </div>
          </div>
        `;
      }).join('');
    }

    const debtorsBox = document.getElementById('hmTopDebtorsList');
    if (debtorsBox) {
      const top = Array.isArray(debts.topDebtors) ? debts.topDebtors : [];
      if (!top.length) {
        debtorsBox.innerHTML = '<div class="hm-empty-chart">لا توجد ذمم مستحقة على الزبائن حالياً</div>';
      } else {
        const maxBal = Math.max(1, ...top.map(d => Number(d.balance) || 0));
        debtorsBox.innerHTML = top.map(d => {
          const pct = Math.max(8, Math.round(((Number(d.balance) || 0) / maxBal) * 100));
          const safeId = safeEsc(String(d.id || d.code || d.name || '')).replace(/'/g, '');
          return `
            <button type="button" class="hm-debtor-item" onclick="if(typeof openCustomerStatementModal==='function')openCustomerStatementModal('${safeId}')">
              <div class="hm-debtor-top">
                <strong>${safeEsc(d.name || 'زبون')}${d.code ? ` <small style="color:var(--adm-text-muted);font-family:monospace;">#${safeEsc(d.code)}</small>` : ''}</strong>
                <span>${fmtMoney(d.balance)}</span>
              </div>
              <div class="hm-debtor-bar"><i style="width:${pct}%"></i></div>
            </button>
          `;
        }).join('');
      }
    }
  }

  function renderStockAndCapital(stats) {
    const sh = stats.stockHealth || {};
    const inStock = Number(sh.inStockCount) || 0;
    const lowStock = Number(sh.lowStockCount) || 0;
    const outStock = Number(sh.outOfStockCount) || 0;
    const totalProd = Number(sh.totalProducts ?? stats.totalProductsCount) || 0;

    setText('hmProductsBadgeSub', `${fmtNum(totalProd)} صنف بالكتالوج`);
    setText('hmStockInCount', fmtNum(inStock));
    setText('hmStockLowCount', fmtNum(lowStock));
    setText('hmStockOutCount', fmtNum(outStock));
    setText('hmStockTotalUnits', fmtNum(stats.totalStockUnits || 0));

    renderDonut('hmStockRingBox', [
      { label: 'متوفر', value: inStock, color: 'var(--adm-success)' },
      { label: 'منخفض', value: lowStock, color: 'var(--adm-warning)' },
      { label: 'نفد', value: outStock, color: 'var(--adm-danger)' }
    ], 'إجمالي الأصناف', fmtCompact(totalProd), 128, 17);

    const capCost = Math.max(0, Number(stats.totalInventoryCapital) || 0);
    const capRetail = Math.max(0, Number(stats.totalInventoryRetail) || 0);
    const capProfit = Math.max(0, Number(stats.expectedInventoryProfit) || 0);
    setText('hmCapCost', fmtMoney(capCost));
    setText('hmCapRetail', fmtMoney(capRetail));
    setText('hmCapProfit', `+${fmtMoney(capProfit)}`);

    const capBar = document.getElementById('hmCapitalBar');
    if (capBar) {
      const denom = Math.max(1, capCost + capProfit);
      capBar.innerHTML = `
        <span style="width:${((capCost / denom) * 100).toFixed(1)}%; background:var(--adm-primary);" title="تكلفة رأس المال"></span>
        <span style="width:${((capProfit / denom) * 100).toFixed(1)}%; background:var(--adm-success);" title="الأرباح المتوقعة"></span>
      `;
    }
  }

  function renderSuppliersSection(stats) {
    setText('hmSuppliersMetaSub', `${stats.purchaseInvoicesCount || 0} فاتورة شراء • ${stats.activeSuppliersCount || 0} مورد`);
    setText('hmPurchasesTotal', fmtMoney(stats.totalPurchases || 0));
    setText('hmNetPurchases', fmtMoney(stats.netPurchases || 0));
    setText('hmPurchaseReturns', fmtMoney(stats.purchaseReturnsTotal || 0));

    const box = document.getElementById('hmSuppliersBars');
    if (!box) return;
    const list = (stats.purchasesBySupplier || []).slice(0, 6);
    if (!list.length) {
      box.innerHTML = '<div class="hm-empty-chart">لا توجد فواتير مشتريات في هذه الفترة</div>';
      return;
    }

    const maxPurch = Math.max(1, ...list.map(s => Number(s.totalPurchases) || 0));
    box.innerHTML = list.map(s => {
      const pctBar = Math.max(6, Math.round(((Number(s.totalPurchases) || 0) / maxPurch) * 100));
      const share = Number(s.sharePercentage) || 0;
      const safeNameAttr = encodeURIComponent(s.supplierName || '');
      const safeCodeAttr = encodeURIComponent(s.supplierCode || '');
      const stmtKey = safeEsc(String(s.supplierId || s.supplierCode || s.supplierName || '')).replace(/'/g, '');
      return `
        <div class="hm-supp-row">
          <div class="hm-supp-row-top">
            <strong>${safeEsc(s.supplierName || 'مورد غير محدد')}</strong>
            <span>${fmtMoney(s.totalPurchases)}</span>
          </div>
          <div class="hm-supp-bar-track"><div class="hm-supp-bar-fill" style="width:${pctBar}%;"></div></div>
          <div class="hm-supp-row-foot">
            <span>${s.invoicesCount || 0} فاتورة • حصة ${share}%${(Number(s.returnsTotal) || 0) > 0 ? ` • مردود ${fmtCompact(s.returnsTotal)}` : ''}</span>
            <div class="hm-supp-mini-btns">
              <button type="button" onclick="navigateToSupplierPurchases(decodeURIComponent('${safeNameAttr}'), decodeURIComponent('${safeCodeAttr}'))">الفواتير</button>
              <button type="button" onclick="if(typeof openCustomerStatementModal==='function')openCustomerStatementModal('${stmtKey}')">كشف حساب</button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderHomeDashboard(stats) {
    if (!stats) return;
    lastStats = stats;

    // 1. Hero period sync
    syncPeriodPills(stats.period || (window.state && window.state.dashboardPeriod) || 'all');

    // 2. Last 24h rolling strip (ALWAYS last 24h regardless of selected period)
    const l24 = stats.last24h || {};
    const h24 = (stats.charts && stats.charts.hourly24h) || [];
    const l24Margin = (Number(l24.salesTotal) || 0) > 0
      ? (((Number(l24.salesProfit) || 0) / Number(l24.salesTotal)) * 100).toFixed(1)
      : '0';

    setText('hm24SalesVal', fmtMoney(l24.salesTotal || 0));
    setText('hm24SalesSub', `${l24.salesCount || 0} فاتورة`);
    setText('hm24ProfitVal', `${(Number(l24.salesProfit) || 0) >= 0 ? '+' : ''}${fmtMoney(l24.salesProfit || 0)}`);
    setText('hm24ProfitSub', `هامش ${l24Margin}%`);
    setText('hm24ReceiptsVal', fmtMoney(l24.receivedVouchersTotal || 0));
    setText('hm24ReceiptsSub', `${l24.receivedVouchersCount || 0} سند قبض`);
    const debt24 = l24.debt || {};
    setText('hm24DebtVal', fmtMoney(debt24.remainingDebt || 0));
    setText('hm24DebtSub', `${debt24.invoicesCount || 0} فاتورة ذمم`);
    setText('hm24DebtDownBadge', `دفعة أولى: ${fmtCompact(debt24.downPayments || 0)}`);

    const badgeEl = document.getElementById('adminPendingOrdersBadge');
    const domPending = badgeEl && badgeEl.style.display !== 'none' ? (parseInt(badgeEl.textContent, 10) || 0) : 0;
    const pendingOrders = Math.max(domPending, Number(stats.pendingOrdersCount) || 0);
    setText('hm24OrdersVal', `${pendingOrders} طلب`);

    const sh = stats.stockHealth || {};
    setText('hm24LowStockVal', `${sh.lowStockCount || 0} منخفض`);
    setText('hm24OutStockSub', `${sh.outOfStockCount || 0} نفد من المخزون`);

    const sSpark = document.getElementById('hm24SalesSpark');
    if (sSpark) sSpark.innerHTML = buildSparkBars(h24.map(x => x.sales));
    const rSpark = document.getElementById('hm24ReceiptsSpark');
    if (rSpark) rSpark.innerHTML = buildSparkBars(h24.map(x => x.receipts));

    // 3. Period inline summary & multi-bar trend chart
    setText('hmPeriodSales', fmtMoney(stats.totalSales || 0));
    setText('hmPeriodSalesCount', `${stats.salesInvoicesCount || 0} فاتورة مبيعات`);
    setText('hmPeriodProfit', `${(Number(stats.totalProfit) || 0) >= 0 ? '+' : ''}${fmtMoney(stats.totalProfit || 0)}`);
    setText('hmPeriodMargin', `هامش ${stats.profitMarginPercentage || 0}%`);
    setText('hmAvgInvoice', fmtMoney(stats.avgInvoiceValue || 0));
    setText('hmReturnsSub', `مردودات: ${fmtMoney(stats.salesReturnsTotal || 0)} (${stats.salesReturnsCount || 0})`);
    setText('hmPeriodCost', fmtMoney(stats.totalCost || 0));

    renderMultiBarChart(stats);

    // 4. Payment breakdown donut ring
    renderDonut('hmPaymentDonutBox', [
      { label: 'كاش نقدي', value: stats.cashSales || 0, color: 'var(--adm-success)' },
      { label: 'أقساط وذمم', value: stats.installmentsTotal || 0, color: 'var(--adm-warning)' },
      { label: 'شيكات ومختلط', value: stats.checkSalesTotal || 0, color: 'var(--adm-primary)' }
    ], 'إجمالي المبيعات', fmtCompact(stats.totalSales || 0), 166, 22);

    setText('hmCashVal', fmtMoney(stats.cashSales || 0));
    setText('hmCashSub', `${stats.cashInvoicesCount || 0} فاتورة • ${stats.cashSalesPercentage || 0}%`);
    setText('hmCashProfitSub', `ربح: ${(Number(stats.cashSalesProfit) || 0) >= 0 ? '+' : ''}${fmtCompact(stats.cashSalesProfit || 0)}`);

    setText('hmInstVal', fmtMoney(stats.installmentsTotal || 0));
    setText('hmInstSub', `${stats.installmentsCount || 0} فاتورة • دفعة أولى: ${fmtCompact(stats.installmentsDownPayments || 0)}`);
    setText('hmInstRemSub', `متبقي: ${fmtMoney(stats.installmentsRemaining || 0)}`);
    setText('hmInstProfitSub', `ربح أقساط: ${(Number(stats.installmentsProfit) || 0) >= 0 ? '+' : ''}${fmtCompact(stats.installmentsProfit || 0)}`);

    setText('hmCheckVal', fmtMoney(stats.checkSalesTotal || 0));
    setText('hmCheckSub', `${stats.checkInvoicesCount || 0} فاتورة • ${stats.checkSalesPercentage || 0}%`);

    // 5. Vouchers gauge + Debts overview + Stock + Suppliers
    setText('hmVouchersCountSub', `${stats.receivedVouchersCount || 0} سند قبض • ${stats.paymentVouchersCount || 0} سند صرف`);
    renderCashflowGauge(stats);
    renderDebtsSection(stats);
    renderStockAndCapital(stats);
    renderSuppliersSection(stats);
  }

  function setHomeChartRange(range) {
    activeChartRange = ['7d', '6m', '24h'].includes(range) ? range : '7d';
    document.querySelectorAll('#hmTrendSwitch .hm-switch-btn').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-trend') === activeChartRange);
    });
    if (lastStats) renderMultiBarChart(lastStats);
  }

  function selectHomePeriod(period) {
    if (!window.state) return;
    window.state.dashboardPeriod = period;
    syncPeriodPills(period);
    // Sync #tab-dashboard pills too so both tabs stay aligned
    document.querySelectorAll('.period-btn[data-period]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-period') === period);
    });
    if (typeof window.loadDashboard === 'function') window.loadDashboard();
  }

  function toggleHomeCustomPeriod() {
    const row = document.getElementById('hmCustomDatesRow');
    if (!row) return;
    const show = row.style.display === 'none';
    row.style.display = show ? 'flex' : 'none';
    if (show) {
      document.querySelectorAll('#hmPeriodPills .hm-period-pill').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-hm-period') === 'custom');
      });
    }
  }

  function applyHomeCustomPeriod() {
    const s = document.getElementById('hmStartDate');
    const e = document.getElementById('hmEndDate');
    if (!window.state) return;
    window.state.dashboardPeriod = 'custom';
    window.state.dashboardStartDate = s ? s.value : '';
    window.state.dashboardEndDate = e ? e.value : '';
    syncPeriodPills('custom');
    if (typeof window.loadDashboard === 'function') window.loadDashboard();
  }

  function refreshHomeDashboard() {
    if (typeof window.loadDashboard === 'function') {
      window.loadDashboard();
    }
    if (typeof window.updateTodaySummary === 'function') {
      window.updateTodaySummary();
    }
  }

  window.renderHomeDashboard = renderHomeDashboard;
  window.setHomeChartRange = setHomeChartRange;
  window.selectHomePeriod = selectHomePeriod;
  window.toggleHomeCustomPeriod = toggleHomeCustomPeriod;
  window.applyHomeCustomPeriod = applyHomeCustomPeriod;
  window.refreshHomeDashboard = refreshHomeDashboard;
})();
