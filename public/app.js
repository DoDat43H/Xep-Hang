/* Bảng Xếp Hạng Lớp 10 & Lớp 43 — NLN Bình Dương */
(() => {
  const state = {
    data: null,
    meta: null,
    view: 'overview',
    formula: 'combined', // 'combined' | 'tbkt' | 'tkm'
    selectedClass10: '',
    selectedClass43: '',
    deferredPrompt: null,
    pollTimer: null,
    apiMode: true,
    dataUrl: './data/latest.json',
  };

  const TIER_COLORS = {
    'Xuất sắc': 'var(--tier-xs)',
    'Giỏi': 'var(--tier-gioi)',
    'Khá': 'var(--tier-kha)',
    'Trung bình': 'var(--tier-tb)',
    'Yếu': 'var(--tier-yeu)',
  };

  const TIER_CLASSES = {
    'Xuất sắc': 'tier-xs',
    'Giỏi': 'tier-gioi',
    'Khá': 'tier-kha',
    'Trung bình': 'tier-tb',
    'Yếu': 'tier-yeu',
  };

  const FORMULA_LABELS = {
    combined: 'TB Tổng hợp',
    tbkt: 'TBKT',
    tkm: 'TKM',
  };

  // Helpers
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));

  const normVi = (s) => String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();

  const fmt = (v) => (v === null || v === undefined || Number.isNaN(v)) ? '—' : Number(v).toFixed(2);
  const fmtRaw = (v) => (v === null || v === undefined || Number.isNaN(v)) ? '—' : String(v);

  function getScore(student, formula = state.formula) {
    if (formula === 'tbkt') return student.gpa_tbkt;
    if (formula === 'tkm') return student.gpa_tkm;
    return student.gpa_combined;
  }

  function getTier(student, formula = state.formula) {
    if (formula === 'tbkt') return student.tier_tbkt || 'Chưa có điểm';
    if (formula === 'tkm') return student.tier_tkm || 'Chưa có điểm';
    return student.tier || 'Chưa có điểm';
  }

  function getRank(student, scope = 'all', formula = state.formula) {
    const key = `rank_${scope}_${formula}`;
    return student[key];
  }

  function tierBadge(tier) {
    const cls = TIER_CLASSES[tier] || 'tier-none';
    return `<span class="tier-badge ${cls}">${esc(tier || '—')}</span>`;
  }

  function rankPill(rank, delta = 0) {
    if (!rank) return `<span class="rank-pill">—</span>`;
    const cls = rank === 1 ? 'r1' : rank === 2 ? 'r2' : rank === 3 ? 'r3' : '';
    let dHtml = '';
    if (delta > 0) dHtml = `<span class="delta up" title="Tăng ${delta} bậc">▲${delta}</span>`;
    else if (delta < 0) dHtml = `<span class="delta down" title="Giảm ${Math.abs(delta)} bậc">▼${Math.abs(delta)}</span>`;
    return `<span class="rank-pill ${cls}">${rank}</span>${dHtml}`;
  }

  function showToast(msg, ms = 2800) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), ms);
  }

  // Theme
  function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const icon = document.getElementById('themeIcon');
    if (icon) {
      icon.innerHTML = isDark
        ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
        : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
    }
    try { localStorage.setItem('nln_theme', theme); } catch {}
  }

  window.toggleTheme = () => {
    const cur = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
    applyTheme(cur);
  };

  // Init theme
  try {
    const saved = localStorage.getItem('nln_theme');
    if (saved) applyTheme(saved);
  } catch {}

  // Countdown to next 12:00 PM Vietnam time (UTC+7)
  function updateCountdown() {
    const el = document.getElementById('countdownTimer');
    if (!el) return;
    const nowUtc = Date.now();
    // Convert current UTC epoch to Vietnam time (UTC+7)
    const vnOffsetMs = 7 * 3600 * 1000;
    const vnNow = new Date(nowUtc + vnOffsetMs);
    const targetVn = new Date(vnNow);
    targetVn.setUTCHours(12, 0, 0, 0);
    if (vnNow.getTime() >= targetVn.getTime()) {
      targetVn.setUTCDate(targetVn.getUTCDate() + 1);
    }
    let diffSec = Math.max(0, Math.floor((targetVn.getTime() - vnNow.getTime()) / 1000));
    const h = String(Math.floor(diffSec / 3600)).padStart(2, '0');
    diffSec %= 3600;
    const m = String(Math.floor(diffSec / 60)).padStart(2, '0');
    const s = String(diffSec % 60).padStart(2, '0');
    el.textContent = `${h}:${m}:${s}`;
  }
  setInterval(updateCountdown, 1000);
  updateCountdown();

  // Compute class summaries dynamically for active formula
  function computeClassSummaries(students, key, filterFn) {
    const groups = new Map();
    for (const s of students) {
      if (filterFn && !filterFn(s)) continue;
      const k = s[key];
      if (!k) continue;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    const list = [];
    for (const [cls, grp] of groups.entries()) {
      const scores = grp.map((s) => getScore(s)).filter((v) => v !== null && v !== undefined);
      const comb = grp.map((s) => s.gpa_combined).filter((v) => v !== null && v !== undefined);
      const tbkt = grp.map((s) => s.gpa_tbkt).filter((v) => v !== null && v !== undefined);
      const tkm = grp.map((s) => s.gpa_tkm).filter((v) => v !== null && v !== undefined);
      const avg = (arr) => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
      const top = grp
        .filter((s) => getScore(s) !== null && getScore(s) !== undefined)
        .sort((a, b) => (getScore(b) - getScore(a)) || a.name.localeCompare(b.name, 'vi'))[0] || null;
      const majorCounts = {};
      for (const s of grp) {
        if (s.major) majorCounts[s.major] = (majorCounts[s.major] || 0) + 1;
      }
      const primaryMajor = Object.entries(majorCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
      const tiers = { xs: 0, gioi: 0, kha: 0, tb: 0, yeu: 0 };
      for (const v of scores) {
        if (v >= 9.0) tiers.xs++;
        else if (v >= 8.0) tiers.gioi++;
        else if (v >= 7.0) tiers.kha++;
        else if (v >= 5.0) tiers.tb++;
        else tiers.yeu++;
      }
      list.push({
        class_name: cls,
        count: grp.length,
        graded: scores.length,
        avg_active: avg(scores),
        avg_combined: avg(comb),
        avg_tbkt: avg(tbkt),
        avg_tkm: avg(tkm),
        max: scores.length ? Math.max(...scores) : null,
        primary_major: primaryMajor,
        top,
        tiers,
      });
    }
    list.sort((a, b) => ((b.avg_active ?? -1) - (a.avg_active ?? -1)) || a.class_name.localeCompare(b.class_name));
    list.forEach((c, i) => { c.rank = c.avg_active !== null ? i + 1 : null; });
    return list;
  }

  function sortedStudents(list = null) {
    const src = list || (state.data ? state.data.students : []);
    return [...src].sort((a, b) => {
      const ra = getRank(a, 'all') ?? 99999;
      const rb = getRank(b, 'all') ?? 99999;
      if (ra !== rb) return ra - rb;
      return (getScore(b) ?? -1) - (getScore(a) ?? -1) || a.name.localeCompare(b.name, 'vi');
    });
  }

  // Navigation
  window.switchView = (view) => {
    state.view = view;
    document.querySelectorAll('.view-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `view-${view}`);
    });
    document.querySelectorAll('.nav-btn, .m-nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.view === view);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  window.setFormula = (f) => {
    state.formula = f;
    document.querySelectorAll('.segmented[data-formula-group="global"] .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.formula === f);
    });
    renderAll();
  };

  window.selectClass10 = (cls) => {
    state.selectedClass10 = cls;
    renderClass10View();
  };

  window.selectClass43 = (cls) => {
    state.selectedClass43 = cls;
    renderClass43View();
  };

  window.jumpToClass10 = (cls) => {
    state.selectedClass10 = cls;
    switchView('class10');
    renderClass10View();
  };

  window.jumpToClass43 = (cls) => {
    state.selectedClass43 = cls;
    switchView('class43');
    renderClass43View();
  };

  window.filterByTier = (tier) => {
    document.getElementById('filterTier').value = tier;
    switchView('students');
    renderStudentsTable();
  };

  window.resetStudentFilters = () => {
    document.getElementById('searchInput').value = '';
    document.getElementById('filterClass10').value = '';
    document.getElementById('filterClass43').value = '';
    document.getElementById('filterTier').value = '';
    renderStudentsTable();
  };

  // Renderers
  function renderMeta() {
    if (!state.data) return;
    const el = document.getElementById('metaUpdated');
    el.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polyline points="20 6 9 17 4 12"/></svg>
      Cập nhật lúc <b>${esc(state.data.updated_at_display)}</b> • ${state.data.stats.total_roster} học sinh`;
  }

  function renderKPIs() {
    const s = state.data.stats;
    const students = state.data.students;
    const activeScores = students.map((x) => getScore(x)).filter((v) => v !== null && v !== undefined);
    const activeAvg = activeScores.length ? activeScores.reduce((a, b) => a + b, 0) / activeScores.length : null;
    const activeMax = activeScores.length ? Math.max(...activeScores) : null;
    const c10Count = s.class10_count;
    const c43Count = s.class43_count;

    document.getElementById('kpiGrid').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>Tổng học sinh</span><span>👥</span></div>
        <div class="kpi-value">${s.total_roster}</div>
        <div class="kpi-foot">${c10Count} lớp 10 • ${c43Count} lớp 43 (${s.matched_k43} K43${s.other_cohort ? ` + ${s.other_cohort} K42` : ''})</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Điểm ${esc(FORMULA_LABELS[state.formula])} TB</span><span>📊</span></div>
        <div class="kpi-value" style="color:var(--primary);">${fmt(activeAvg)}</div>
        <div class="kpi-foot">${activeScores.length}/${s.total_roster} học sinh đã có điểm</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Điểm cao nhất</span><span>🏆</span></div>
        <div class="kpi-value" style="color:var(--gold);">${fmt(activeMax)}</div>
        <div class="kpi-foot">TBKT TB: ${fmt(s.avg_tbkt)} • TKM TB: ${fmt(s.avg_tkm)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Đã có điểm thi (TKM)</span><span>✅</span></div>
        <div class="kpi-value">${s.graded_tkm}</div>
        <div class="kpi-foot">${Math.round((s.graded_tkm / s.total_roster) * 100)}% danh sách đã có ít nhất 1 môn TKM</div>
      </div>
    `;
  }

  function renderPodium() {
    const top = sortedStudents().filter((s) => getScore(s) !== null).slice(0, 3);
    const grid = document.getElementById('podiumGrid');
    if (!top.length) {
      grid.innerHTML = `<div class="empty-state">Chưa có dữ liệu điểm</div>`;
      return;
    }
    const labels = ['🥇', '🥈', '🥉'];
    grid.innerHTML = top.map((s, idx) => {
      const rank = idx + 1;
      const sc = getScore(s);
      return `
        <div class="podium-card rank-${rank}" onclick="openStudent('${esc(s.student_code || s.name)}')">
          <div class="podium-medal">${labels[idx]}</div>
          <div class="podium-name">${esc(s.name)}</div>
          <div class="podium-tags">
            <span class="chip chip-c10">${esc(s.class10)}</span>
            <span class="chip ${s.class43?.startsWith('43') ? 'chip-c43' : 'chip-k42'}">${esc(s.class43 || s.cohort)}</span>
          </div>
          <div class="podium-score">${fmt(sc)}</div>
          <div class="podium-sub">${esc(FORMULA_LABELS[state.formula])} • ${esc(s.student_code)}</div>
        </div>
      `;
    }).join('');
  }

  function renderClassBars(containerId, list, isC43, onClickFn) {
    const maxVal = Math.max(10, ...list.map((c) => c.avg_active || 0));
    const el = document.getElementById(containerId);
    el.innerHTML = list.map((c) => {
      const pct = c.avg_active !== null ? Math.max(4, (c.avg_active / 10) * 100) : 0;
      return `
        <div class="class-bar-row" onclick="${onClickFn}('${esc(c.class_name)}')" title="${esc(c.primary_major || c.class_name)} (${c.count} HS)">
          <div class="class-bar-rank ${c.rank === 1 ? 'top' : ''}">#${c.rank ?? '—'}</div>
          <div>
            <div class="class-bar-name">${esc(c.class_name)}</div>
            <div style="font-size:10.5px; color:var(--text-soft);">${c.count} HS</div>
          </div>
          <div class="class-bar-track">
            <div class="class-bar-fill ${isC43 ? 'c43' : ''}" style="width:${pct.toFixed(1)}%"></div>
          </div>
          <div class="class-bar-val">${fmt(c.avg_active)}</div>
        </div>
      `;
    }).join('');
  }

  function renderTop10() {
    const top = sortedStudents().slice(0, 10);
    const body = document.getElementById('overviewTop10Body');
    body.innerHTML = top.map((s) => {
      const rk = getRank(s, 'all');
      const sc = getScore(s);
      const tier = getTier(s);
      const delta = state.formula === 'combined' ? (s.delta_all || 0) : 0;
      return `
        <tr class="clickable" onclick="openStudent('${esc(s.student_code || s.name)}')">
          <td class="center">${rankPill(rk, delta)}</td>
          <td>
            <div class="student-name">${esc(s.name)}</div>
            <div class="student-sub">${esc(s.student_code)}</div>
          </td>
          <td><span class="chip chip-c10">${esc(s.class10)}</span></td>
          <td><span class="chip ${s.class43?.startsWith('43') ? 'chip-c43' : 'chip-k42'}">${esc(s.class43 || s.cohort)}</span></td>
          <td class="num score-main">${fmt(sc)}</td>
          <td class="center hide-sm">${tierBadge(tier)}</td>
        </tr>
      `;
    }).join('');
  }

  function renderTierDonut() {
    const counts = { 'Xuất sắc': 0, 'Giỏi': 0, 'Khá': 0, 'Trung bình': 0, 'Yếu': 0 };
    for (const s of state.data.students) {
      const t = getTier(s);
      if (t in counts) counts[t]++;
    }
    const entries = Object.entries(counts);
    const total = entries.reduce((a, [, v]) => a + v, 0) || 1;
    const r = 64;
    const circ = 2 * Math.PI * r;
    let offset = 0;

    const slices = entries.map(([label, val]) => {
      const len = (val / total) * circ;
      const svgSlice = val > 0
        ? `<circle cx="84" cy="84" r="${r}" fill="none" stroke="${TIER_COLORS[label]}" stroke-width="22"
            stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}"
            stroke-dashoffset="${(-offset).toFixed(2)}"
            transform="rotate(-90 84 84)" style="cursor:pointer"
            onclick="filterByTier('${label}')"><title>${label}: ${val} HS</title></circle>`
        : '';
      offset += len;
      return svgSlice;
    }).join('');

    const legend = entries.map(([label, val]) => {
      const pct = ((val / total) * 100).toFixed(1);
      return `
        <div class="legend-item" onclick="filterByTier('${label}')">
          <div class="legend-left">
            <span class="legend-dot" style="background:${TIER_COLORS[label]}"></span>
            <span>${label}</span>
          </div>
          <div class="tabular"><b>${val}</b> <span style="color:var(--text-soft); font-size:11.5px;">(${pct}%)</span></div>
        </div>
      `;
    }).join('');

    document.getElementById('tierDonutWrap').innerHTML = `
      <svg width="168" height="168" viewBox="0 0 168 168" aria-label="Biểu đồ phân bố xếp loại">
        <circle cx="84" cy="84" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="22" />
        ${slices}
        <text x="84" y="80" text-anchor="middle" font-size="24" font-weight="800" fill="var(--text)">${total}</text>
        <text x="84" y="99" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--text-muted)">Học sinh</text>
      </svg>
      <div class="donut-legend">${legend}</div>
    `;
  }

  function renderClassCards(containerId, list, selected, clickFn, showMajor) {
    document.getElementById(containerId).innerHTML = list.map((c) => {
      const total = c.graded || 1;
      const pct = (n) => ((n / total) * 100).toFixed(1);
      const rCls = c.rank === 1 ? 'r1' : c.rank === 2 ? 'r2' : c.rank === 3 ? 'r3' : '';
      return `
        <div class="class-card ${selected === c.class_name ? 'selected' : ''}" onclick="${clickFn}('${esc(c.class_name)}')">
          <div class="class-card-top">
            <div>
              <div class="class-card-name">${esc(c.class_name)}</div>
              <div class="class-card-major" title="${esc(c.primary_major)}">${showMajor ? esc(c.primary_major || '—') : `${c.count} học sinh`}</div>
            </div>
            <span class="class-badge-rank ${rCls}">Hạng #${c.rank ?? '—'}</span>
          </div>
          <div style="display:flex; align-items:baseline; justify-content:space-between;">
            <div class="class-card-score">${fmt(c.avg_active)}</div>
            <div style="font-size:11.5px; color:var(--text-soft);">${c.graded}/${c.count} có điểm</div>
          </div>
          <div class="class-card-metrics">
            <span>TBKT: <b>${fmt(c.avg_tbkt)}</b></span>
            <span>TKM: <b>${fmt(c.avg_tkm)}</b></span>
            <span>Cao: <b>${fmt(c.max)}</b></span>
          </div>
          <div class="stacked-bar" title="XS: ${c.tiers.xs} • Giỏi: ${c.tiers.gioi} • Khá: ${c.tiers.kha} • TB: ${c.tiers.tb} • Yếu: ${c.tiers.yeu}">
            <div class="seg-xs" style="width:${pct(c.tiers.xs)}%"></div>
            <div class="seg-gioi" style="width:${pct(c.tiers.gioi)}%"></div>
            <div class="seg-kha" style="width:${pct(c.tiers.kha)}%"></div>
            <div class="seg-tb" style="width:${pct(c.tiers.tb)}%"></div>
            <div class="seg-yeu" style="width:${pct(c.tiers.yeu)}%"></div>
          </div>
          <div class="class-card-topstudent">
            🥇 ${c.top ? `<b>${esc(c.top.name)}</b> (${fmt(getScore(c.top))})` : 'Chưa có điểm'}
          </div>
        </div>
      `;
    }).join('');
  }

  function renderClass10View() {
    const list = computeClassSummaries(state.data.students, 'class10');
    renderClassCards('class10Cards', list, state.selectedClass10, 'selectClass10', false);

    const cls = state.selectedClass10;
    document.getElementById('class10TableTitle').textContent = cls
      ? `Xếp hạng học sinh lớp ${cls}`
      : 'Bảng xếp hạng học sinh (Tất cả 5 lớp 10)';
    document.getElementById('clearClass10Btn').style.display = cls ? 'inline-flex' : 'none';

    let rows = state.data.students.filter((s) => !cls || s.class10 === cls);
    rows.sort((a, b) => {
      const ra = (cls ? getRank(a, 'c10') : getRank(a, 'all')) ?? 99999;
      const rb = (cls ? getRank(b, 'c10') : getRank(b, 'all')) ?? 99999;
      return ra - rb || a.name.localeCompare(b.name, 'vi');
    });

    document.getElementById('class10TableBody').innerHTML = rows.map((s) => {
      const rkLocal = getRank(s, 'c10');
      const rkAll = getRank(s, 'all');
      const delta = state.formula === 'combined' ? (cls ? s.delta_c10 : s.delta_all) : 0;
      return `
        <tr class="clickable" onclick="openStudent('${esc(s.student_code || s.name)}')">
          <td class="center">${rankPill(cls ? rkLocal : rkAll, delta)}</td>
          <td class="center hide-sm tabular" style="color:var(--text-muted); font-weight:600;">#${cls ? (rkAll ?? '—') : (rkLocal ?? '—')}</td>
          <td>
            <div class="student-name">${esc(s.name)}</div>
            <div class="student-sub">${esc(s.student_code)}</div>
          </td>
          <td><span class="chip chip-c10">${esc(s.class10)}</span></td>
          <td><span class="chip ${s.class43?.startsWith('43') ? 'chip-c43' : 'chip-k42'}">${esc(s.class43 || s.cohort)}</span></td>
          <td class="num ${state.formula === 'combined' ? 'score-main' : 'tabular'}">${fmt(s.gpa_combined)}</td>
          <td class="num hide-sm ${state.formula === 'tbkt' ? 'score-main' : 'tabular'}">${fmt(s.gpa_tbkt)}</td>
          <td class="num hide-sm ${state.formula === 'tkm' ? 'score-main' : 'tabular'}">${fmt(s.gpa_tkm)}</td>
          <td class="center">${tierBadge(getTier(s))}</td>
        </tr>
      `;
    }).join('');
  }

  function renderClass43View() {
    const k43Students = state.data.students.filter((s) => (s.class43 || '').startsWith('43'));
    const otherStudents = state.data.students.filter((s) => !(s.class43 || '').startsWith('43'));
    const list = computeClassSummaries(k43Students, 'class43');
    renderClassCards('class43Cards', list, state.selectedClass43, 'selectClass43', true);

    const noteEl = document.getElementById('otherCohortNote');
    if (otherStudents.length) {
      noteEl.style.display = 'flex';
      noteEl.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--tier-tb)" stroke-width="2.1" style="flex-shrink:0;margin-top:2px;"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        <div>
          <b>Lưu ý khóa khác K43 (${otherStudents.length} học sinh):</b>
          ${otherStudents.map((s) => `<b>${esc(s.name)}</b> (${esc(s.class10)} → ${esc(s.class43 || s.cohort)}, ${esc(s.student_code)})`).join(', ')}
          đang thuộc lớp khóa khác trên cổng đào tạo nên <b>không tính vào trung bình Lớp 43</b>, nhưng vẫn hiển thị đầy đủ trong mục <b>Lớp 10</b> và <b>Cá nhân</b>.
        </div>
      `;
    } else {
      noteEl.style.display = 'none';
    }

    const cls = state.selectedClass43;
    document.getElementById('class43TableTitle').textContent = cls
      ? `Xếp hạng học sinh lớp ${cls}`
      : 'Bảng xếp hạng học sinh (Tất cả 9 lớp 43)';
    document.getElementById('clearClass43Btn').style.display = cls ? 'inline-flex' : 'none';

    let rows = k43Students.filter((s) => !cls || s.class43 === cls);
    rows.sort((a, b) => {
      const ra = (cls ? getRank(a, 'c43') : getRank(a, 'all')) ?? 99999;
      const rb = (cls ? getRank(b, 'c43') : getRank(b, 'all')) ?? 99999;
      return ra - rb || a.name.localeCompare(b.name, 'vi');
    });

    document.getElementById('class43TableBody').innerHTML = rows.map((s) => {
      const rkLocal = getRank(s, 'c43');
      const rkAll = getRank(s, 'all');
      const delta = state.formula === 'combined' ? (cls ? s.delta_c43 : s.delta_all) : 0;
      return `
        <tr class="clickable" onclick="openStudent('${esc(s.student_code || s.name)}')">
          <td class="center">${rankPill(cls ? rkLocal : rkAll, delta)}</td>
          <td class="center hide-sm tabular" style="color:var(--text-muted); font-weight:600;">#${cls ? (rkAll ?? '—') : (rkLocal ?? '—')}</td>
          <td>
            <div class="student-name">${esc(s.name)}</div>
            <div class="student-sub">${esc(s.student_code)} • ${esc(s.major)}</div>
          </td>
          <td><span class="chip chip-c43">${esc(s.class43)}</span></td>
          <td><span class="chip chip-c10">${esc(s.class10)}</span></td>
          <td class="num ${state.formula === 'combined' ? 'score-main' : 'tabular'}">${fmt(s.gpa_combined)}</td>
          <td class="num hide-sm ${state.formula === 'tbkt' ? 'score-main' : 'tabular'}">${fmt(s.gpa_tbkt)}</td>
          <td class="num hide-sm ${state.formula === 'tkm' ? 'score-main' : 'tabular'}">${fmt(s.gpa_tkm)}</td>
          <td class="center">${tierBadge(getTier(s))}</td>
        </tr>
      `;
    }).join('');
  }

  function populateFilterDropdowns() {
    const c10Sel = document.getElementById('filterClass10');
    const c43Sel = document.getElementById('filterClass43');
    const c10s = [...new Set(state.data.students.map((s) => s.class10).filter(Boolean))].sort();
    const c43s = [...new Set(state.data.students.map((s) => s.class43).filter(Boolean))].sort();
    c10Sel.innerHTML = `<option value="">Tất cả Lớp 10</option>` + c10s.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    c43Sel.innerHTML = `<option value="">Tất cả Lớp 43/Khác</option>` + c43s.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  }

  window.renderStudentsTable = () => {
    if (!state.data) return;
    const q = normVi(document.getElementById('searchInput').value);
    const f10 = document.getElementById('filterClass10').value;
    const f43 = document.getElementById('filterClass43').value;
    const ft = document.getElementById('filterTier').value;

    const list = sortedStudents().filter((s) => {
      if (f10 && s.class10 !== f10) return false;
      if (f43 && s.class43 !== f43) return false;
      if (ft && getTier(s) !== ft) return false;
      if (q) {
        const hay = normVi(`${s.name} ${s.student_code} ${s.class10} ${s.class43} ${s.major} ${s.faculty}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    document.getElementById('studentCountLabel').textContent =
      `Hiển thị ${list.length}/${state.data.students.length} học sinh • Công thức: ${FORMULA_LABELS[state.formula]}`;

    const body = document.getElementById('studentsTableBody');
    if (!list.length) {
      body.innerHTML = `<tr><td colspan="9" class="empty-state">Không tìm thấy học sinh phù hợp với bộ lọc.</td></tr>`;
      return;
    }

    body.innerHTML = list.map((s) => {
      const rk = getRank(s, 'all');
      const delta = state.formula === 'combined' ? (s.delta_all || 0) : 0;
      return `
        <tr class="clickable" onclick="openStudent('${esc(s.student_code || s.name)}')">
          <td class="center">${rankPill(rk, delta)}</td>
          <td>
            <div class="student-name">${esc(s.name)}</div>
            <div class="student-sub">${esc(s.student_code)}${s.cohort && s.cohort !== 'K43' ? ` • ${esc(s.cohort)}` : ''}</div>
          </td>
          <td><span class="chip chip-c10">${esc(s.class10)}</span></td>
          <td>
            <span class="chip ${s.class43?.startsWith('43') ? 'chip-c43' : 'chip-k42'}">${esc(s.class43 || '—')}</span>
            <div class="student-sub" style="margin-top:2px; max-width:210px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(s.major)}</div>
          </td>
          <td class="num ${state.formula === 'combined' ? 'score-main' : 'tabular'}">${fmt(s.gpa_combined)}</td>
          <td class="num hide-sm ${state.formula === 'tbkt' ? 'score-main' : 'tabular'}">${fmt(s.gpa_tbkt)}</td>
          <td class="num hide-sm ${state.formula === 'tkm' ? 'score-main' : 'tabular'}">${fmt(s.gpa_tkm)}</td>
          <td class="center hide-sm tabular" style="color:var(--text-muted);">${s.graded_tkm}/${s.total_subjects}</td>
          <td class="center">${tierBadge(getTier(s))}</td>
        </tr>
      `;
    }).join('');
  };

  window.renderSubjects = () => {
    if (!state.data) return;
    const q = normVi(document.getElementById('subjectSearch').value);
    const list = (state.data.subject_summary || []).filter((sub) => !q || normVi(sub.subject).includes(q));
    document.getElementById('subjectsTableBody').innerHTML = list.map((sub) => `
      <tr>
        <td style="font-weight:700;">${esc(sub.subject)}</td>
        <td class="center tabular">${fmtRaw(sub.credits)}</td>
        <td class="center tabular">${sub.student_count}</td>
        <td class="center hide-sm tabular">${sub.graded_count}</td>
        <td class="center hide-sm tabular">${sub.tkm_count}</td>
        <td class="num score-main">${fmt(sub.avg_score)}</td>
        <td class="num hide-sm tabular">${fmt(sub.avg_tbkt)}</td>
        <td class="num hide-sm tabular">${fmt(sub.max_score)}</td>
        <td class="num tabular" style="font-weight:700; color:${sub.pass_rate >= 80 ? 'var(--tier-xs)' : sub.pass_rate >= 60 ? 'var(--tier-tb)' : 'var(--tier-yeu)'};">
          ${sub.pass_rate !== null ? `${sub.pass_rate}%` : '—'}
        </td>
      </tr>
    `).join('') || `<tr><td colspan="9" class="empty-state">Không tìm thấy môn học.</td></tr>`;
  };

  // Student detail modal
  window.openStudent = (id) => {
    if (!state.data) return;
    const s = state.data.students.find((x) => (x.student_code && x.student_code === id) || x.name === id);
    if (!s) return;

    document.getElementById('modalStudentName').textContent = s.name;
    document.getElementById('modalStudentMeta').innerHTML = `
      <span class="chip">${esc(s.student_code || '—')}</span>
      <span class="chip chip-c10">Lớp 10: ${esc(s.class10)}</span>
      <span class="chip ${s.class43?.startsWith('43') ? 'chip-c43' : 'chip-k42'}">Lớp: ${esc(s.class43 || '—')} (${esc(s.cohort || '—')})</span>
      ${s.major ? `<span class="chip">${esc(s.major)}</span>` : ''}
      ${tierBadge(s.tier)}
    `;

    const subjRows = (s.subjects || []).map((sub) => {
      const kttx = (sub.kttx || []).map((v) => `<span class="score-pill">${v}</span>`).join('') || '—';
      const ktdk = (sub.ktdk || []).map((v) => `<span class="score-pill">${v}</span>`).join('') || '—';
      const kq = sub.result || (sub.tkm_best !== null ? (sub.tkm_best >= 5 ? 'ĐẠT' : 'CHƯA ĐẠT') : '');
      const kqColor = kq.includes('ĐẠT') && !kq.includes('KHÔNG') && !kq.includes('CHƯA') ? 'var(--tier-xs)' : kq ? 'var(--tier-yeu)' : 'var(--text-soft)';
      return `
        <tr>
          <td>
            <div style="font-weight:700;">${esc(sub.name)}</div>
            <div style="font-size:11px; color:var(--text-soft);">${esc(sub.term)}</div>
          </td>
          <td class="center tabular">${fmtRaw(sub.credits)}</td>
          <td>${kttx}</td>
          <td>${ktdk}</td>
          <td class="num tabular" style="font-weight:700;">${fmtRaw(sub.tbkt)}</td>
          <td class="num tabular">${fmtRaw(sub.exam_l1)}${sub.exam_l2 !== null ? `<div style="font-size:10.5px; color:var(--text-soft);">L2: ${sub.exam_l2}</div>` : ''}</td>
          <td class="num tabular" style="font-weight:800; color:var(--primary);">${fmtRaw(sub.tkm_best)}</td>
          <td class="center" style="font-weight:700; font-size:11.5px; color:${kqColor};">${esc(kq || 'Đang học')}</td>
        </tr>
      `;
    }).join('');

    document.getElementById('modalStudentBody').innerHTML = `
      <div class="modal-ranks">
        <div class="modal-rank-box">
          <div class="modal-rank-label">Hạng toàn DS</div>
          <div class="modal-rank-num">#${s.rank_all_combined ?? '—'}</div>
          <div style="font-size:11px; color:var(--text-soft);">/${state.data.stats.graded_combined} HS</div>
        </div>
        <div class="modal-rank-box">
          <div class="modal-rank-label">Hạng ${esc(s.class10)}</div>
          <div class="modal-rank-num">#${s.rank_c10_combined ?? '—'}</div>
          <div style="font-size:11px; color:var(--text-soft);">Lớp 10</div>
        </div>
        <div class="modal-rank-box">
          <div class="modal-rank-label">Hạng ${esc(s.class43 || 'Nghề')}</div>
          <div class="modal-rank-num">#${s.rank_c43_combined ?? '—'}</div>
          <div style="font-size:11px; color:var(--text-soft);">Lớp nghề</div>
        </div>
      </div>

      <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:10px; margin-bottom:16px;">
        <div style="padding:10px 12px; border:1px solid var(--primary-border); background:var(--primary-soft); border-radius:10px;">
          <div style="font-size:11px; font-weight:600; color:var(--primary);">TB Tổng hợp (HSMH)</div>
          <div class="tabular" style="font-size:21px; font-weight:800; color:var(--primary);">${fmt(s.gpa_combined)}</div>
        </div>
        <div style="padding:10px 12px; border:1px solid var(--border); background:var(--surface-2); border-radius:10px;">
          <div style="font-size:11px; font-weight:600; color:var(--text-muted);">TBKT (Kiểm tra)</div>
          <div class="tabular" style="font-size:21px; font-weight:800;">${fmt(s.gpa_tbkt)}</div>
        </div>
        <div style="padding:10px 12px; border:1px solid var(--border); background:var(--surface-2); border-radius:10px;">
          <div style="font-size:11px; font-weight:600; color:var(--text-muted);">TKM (Đã thi)</div>
          <div class="tabular" style="font-size:21px; font-weight:800;">${fmt(s.gpa_tkm)}</div>
        </div>
      </div>

      <div class="card">
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Môn học</th>
                <th class="center">HS</th>
                <th>KTTX (HS1)</th>
                <th>KTĐK (HS2)</th>
                <th class="num">TBKT</th>
                <th class="num">Thi</th>
                <th class="num">TKM</th>
                <th class="center">KQ</th>
              </tr>
            </thead>
            <tbody>${subjRows || '<tr><td colspan="8" class="empty-state">Chưa có bảng điểm.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
      <div style="margin-top:12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <span style="font-size:11.5px; color:var(--text-soft);">Khoa: <b>${esc(s.faculty || '—')}</b></span>
        <a class="btn btn-sm btn-soft" href="https://nln.phanmemdaotao.edu.vn/Pages/Sims/SubjectMarkOfStudent.aspx?tid=8" target="_blank" rel="noopener">Mở cổng tra điểm gốc ↗</a>
      </div>
    `;
    document.getElementById('studentModal').classList.add('open');
  };

  window.downloadCSV = () => {
    if (!state.data || !state.data.students) {
      showToast('Chưa có dữ liệu để xuất CSV.');
      return;
    }
    const headers = [
      'Hạng toàn DS', 'Hạng lớp 10', 'Hạng lớp 43', 'Mã SV', 'Họ và tên',
      'Lớp 10', 'Lớp 43/Khác', 'Khóa học', 'Ngành', 'Khoa',
      'TB Tổng hợp', 'TBKT', 'TKM', 'Số môn có TKM', 'Tổng số môn', 'Xếp loại', 'Trạng thái',
    ];
    const csvCell = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [headers.map(csvCell).join(',')];
    for (const s of sortedStudents()) {
      rows.push([
        s.rank_all_combined ?? '',
        s.rank_c10_combined ?? '',
        s.rank_c43_combined ?? '',
        s.student_code ?? '',
        s.name ?? '',
        s.class10 ?? '',
        s.class43 ?? '',
        s.cohort ?? '',
        s.major ?? '',
        s.faculty ?? '',
        s.gpa_combined === null || s.gpa_combined === undefined ? '' : Number(s.gpa_combined).toFixed(2),
        s.gpa_tbkt === null || s.gpa_tbkt === undefined ? '' : Number(s.gpa_tbkt).toFixed(2),
        s.gpa_tkm === null || s.gpa_tkm === undefined ? '' : Number(s.gpa_tkm).toFixed(2),
        s.graded_tkm ?? 0,
        s.total_subjects ?? 0,
        s.tier ?? '',
        s.status === 'ok' ? 'K43' : (s.status ?? ''),
      ].map(csvCell).join(','));
    }
    const blob = new Blob(['\ufeff' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStr = state.data.snapshot_date || new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `xep-hang-lop10-lop43-${dateStr}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Đã tải xuống file CSV (Excel)!');
  };

  window.openScheduleModal = async () => {
    const body = document.getElementById('scheduleModalBody');
    const historyHtml = '<div style="color:var(--text-soft); font-size:12.5px;">Đang tải lịch sử...</div>';
    const modeNote = state.apiMode
      ? '<b>Chế độ:</b> Máy chủ trực tiếp (hỗ trợ bấm Cập nhật ngay trên web)'
      : '<b>Chế độ:</b> GitHub Pages tĩnh 0đ (tự động cập nhật bằng GitHub Actions)';
    body.innerHTML = `
      <div style="padding:12px 14px; background:var(--primary-soft); border:1px solid var(--primary-border); border-radius:10px; margin-bottom:14px; font-size:13px;">
        <div><b>Lịch tự động:</b> 12:00 trưa mỗi ngày (giờ Việt Nam, GMT+7)</div>
        <div style="margin-top:4px;">${modeNote}</div>
        <div style="margin-top:4px;"><b>Lần cập nhật gần nhất:</b> ${esc(state.data?.updated_at_display || '—')}</div>
        <div style="margin-top:4px;"><b>Lần kế tiếp dự kiến:</b> ${esc(state.data?.next_update_display || '—')}</div>
        <div style="margin-top:4px;"><b>Thời gian đồng bộ:</b> ${esc(state.data?.duration_seconds ?? '—')} giây (${state.data?.stats?.total_roster || 0} học sinh)</div>
      </div>
      <div style="font-weight:700; font-size:13px; margin-bottom:8px;">Các bản chụp xếp hạng (Snapshot hằng ngày)</div>
      <div id="historyListWrap">${historyHtml}</div>
      <div style="margin-top:14px; display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-primary btn-sm" onclick="closeModal('scheduleModal'); triggerRefresh();">${state.apiMode ? 'Đồng bộ ngay bây giờ' : 'Cách cập nhật thủ công'}</button>
        <button class="btn btn-sm" onclick="downloadCSV()">Tải file Excel (CSV)</button>
        <a class="btn btn-sm" href="${esc(state.dataUrl)}" target="_blank">Xem dữ liệu JSON</a>
      </div>
    `;
    document.getElementById('scheduleModal').classList.add('open');
    try {
      const res = await fetch(state.apiMode ? './api/history' : './data/history/index.json', { cache: 'no-store' });
      const hist = await res.json();
      const items = (hist.dates || []).slice().reverse();
      document.getElementById('historyListWrap').innerHTML = items.length
        ? items.map((d) => {
          const href = state.apiMode ? `./api/history/${encodeURIComponent(d)}` : `./data/history/${encodeURIComponent(d)}.json`;
          return `
            <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border:1px solid var(--border); border-radius:8px; margin-bottom:6px; font-size:12.5px;">
              <span style="font-weight:600;">📅 Ngày ${esc(d)}</span>
              <a class="btn btn-sm" href="${href}" target="_blank">JSON</a>
            </div>
          `;
        }).join('')
        : '<div style="color:var(--text-soft); font-size:12.5px;">Chưa có bản chụp nào.</div>';
    } catch {
      document.getElementById('historyListWrap').innerHTML = '<div style="color:var(--text-soft); font-size:12.5px;">Không tải được lịch sử.</div>';
    }
  };

  window.openInstallModal = () => {
    document.getElementById('nativeInstallWrap').style.display = state.deferredPrompt ? 'block' : 'none';
    document.getElementById('installModal').classList.add('open');
  };

  window.runNativeInstall = async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    const res = await state.deferredPrompt.userChoice;
    if (res.outcome === 'accepted') showToast('Đã cài đặt App thành công!');
    state.deferredPrompt = null;
    closeModal('installModal');
  };

  window.closeModal = (id) => {
    document.getElementById(id).classList.remove('open');
  };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal-backdrop.open').forEach((m) => m.classList.remove('open'));
    }
  });

  // Live refresh & progress polling
  function updateProgressUI(st) {
    const banner = document.getElementById('progressBanner');
    const btn = document.getElementById('refreshBtn');
    if (st.running) {
      banner.classList.add('show');
      btn.disabled = true;
      const total = st.total || 231;
      const pct = Math.min(100, Math.round(((st.done || 0) / total) * 100));
      document.getElementById('progressText').textContent = st.message || `Đang tra cứu ${st.done}/${total}...`;
      document.getElementById('progressFill').style.width = `${pct}%`;
      document.getElementById('progressPct').textContent = `${pct}%`;
    } else {
      banner.classList.remove('show');
      btn.disabled = false;
    }
  }

  function startPollingStatus() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(async () => {
      try {
        const res = await fetch('/api/status', { cache: 'no-store' });
        const st = await res.json();
        updateProgressUI(st);
        if (!st.running) {
          clearInterval(state.pollTimer);
          state.pollTimer = null;
          await loadData(true);
          showToast('Đã cập nhật bảng xếp hạng mới nhất!');
        }
      } catch {}
    }, 900);
  }

  window.triggerRefresh = async () => {
    if (!state.apiMode) {
      showToast('Bản GitHub Pages tự cập nhật lúc 12:00 trưa VN mỗi ngày. Muốn chạy ngay: vào GitHub → Actions → Run workflow!', 4600);
      return;
    }
    try {
      const res = await fetch('./api/refresh', { method: 'POST' });
      const data = await res.json();
      if (res.status === 409) {
        showToast('Đang có tiến trình cập nhật chạy sẵn...');
      } else {
        showToast('Bắt đầu đồng bộ điểm từ cổng đào tạo...');
      }
      updateProgressUI({ running: true, done: 0, total: state.data?.stats?.total_roster || 231, message: data.message });
      startPollingStatus();
    } catch {
      state.apiMode = false;
      showToast('Không có backend trực tiếp. Vào GitHub → Actions → Run workflow để cập nhật ngay!', 4200);
    }
  };

  function renderAll() {
    if (!state.data) return;
    renderMeta();
    renderKPIs();
    renderPodium();
    const c10List = computeClassSummaries(state.data.students, 'class10');
    const c43List = computeClassSummaries(state.data.students.filter((s) => (s.class43 || '').startsWith('43')), 'class43');
    renderClassBars('overviewClass10Bars', c10List, false, 'jumpToClass10');
    renderClassBars('overviewClass43Bars', c43List, true, 'jumpToClass43');
    renderTop10();
    renderTierDonut();
    renderClass10View();
    renderClass43View();
    renderStudentsTable();
    renderSubjects();
  }

  async function loadData(silent = false) {
    const isGitHubPages = location.hostname.endsWith('.github.io') || location.protocol === 'file:';
    const candidates = isGitHubPages
      ? [{ url: './data/latest.json', api: false }]
      : [
          { url: './api/data', api: true },
          { url: './data/latest.json', api: false },
        ];
    for (const c of candidates) {
      try {
        const res = await fetch(c.url, { cache: 'no-store' });
        if (!res.ok) continue;
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('json')) continue;
        state.data = await res.json();
        state.apiMode = c.api;
        state.dataUrl = c.url;
        const rBtn = document.getElementById('refreshBtn');
        if (rBtn && !state.apiMode) {
          rBtn.title = 'Tự động cập nhật 12:00 trưa VN mỗi ngày qua GitHub Actions';
        }
        populateFilterDropdowns();
        renderAll();
        return;
      } catch {}
    }
    if (!silent) {
      document.getElementById('metaUpdated').textContent = 'Chưa tải được dữ liệu. Kiểm tra data/latest.json hoặc kết nối mạng.';
    }
  }

  // PWA Service Worker & install prompt
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    const btn = document.getElementById('installAppBtn');
    if (btn) btn.classList.add('btn-primary');
  });

  // Boot
  loadData();
})();
