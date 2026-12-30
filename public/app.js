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
            <div class="student-sub">${esc(s.student_code)}${s.birth_date ? ` • ${esc(s.birth_date)}` : ''}</div>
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
            <div class="student-sub">${esc(s.student_code)}${s.birth_date ? ` • ${esc(s.birth_date)}` : ''}</div>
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
            <div class="student-sub">${esc(s.student_code)}${s.birth_date ? ` • ${esc(s.birth_date)}` : ''} • ${esc(s.major)}</div>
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
        const hay = normVi(`${s.name} ${s.student_code} ${s.class10} ${s.class43} ${s.major} ${s.faculty} ${s.birth_date || ''} ${s.birth_place || ''} ${s.gender || ''}`);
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
      const subParts = [
        s.student_code,
        s.birth_date || '',
        s.birth_place || '',
        s.cohort && s.cohort !== 'K43' ? s.cohort : '',
      ].filter(Boolean);
      return `
        <tr class="clickable" onclick="openStudent('${esc(s.student_code || s.name)}')">
          <td class="center">${rankPill(rk, delta)}</td>
          <td>
            <div class="student-name">${esc(s.name)}</div>
            <div class="student-sub-ellipsis" title="${esc(subParts.join(' • '))}">${esc(subParts.join(' • '))}</div>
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

  // Active subjects matching scraper.py compute_metrics()
  function getActiveSubjects(student) {
    const all = student.subjects || [];
    const cur = all.filter((sub) => (sub.term || '').includes('2026-2027'));
    return cur.length ? cur : all;
  }

  function fmtMult(v, w) {
    const vs = Number.isInteger(v) ? String(v) : String(v);
    const ws = Number.isInteger(w) ? String(w) : String(w);
    return `${vs}×${ws}`;
  }

  function buildStudentCalcHtml(s) {
    const active = getActiveSubjects(s);
    const combItems = [];
    const tbktItems = [];
    const tkmItems = [];
    let combSum = 0, combW = 0;
    let tbktSum = 0, tbktW = 0;
    let tkmSum = 0, tkmW = 0;

    for (const sub of active) {
      const w = Number(sub.credits) > 0 ? Number(sub.credits) : 1;
      if (sub.tkm_best !== null && sub.tkm_best !== undefined) {
        tkmItems.push({ name: sub.name, score: sub.tkm_best, w });
        tkmSum += sub.tkm_best * w;
        tkmW += w;
      }
      if (sub.tbkt !== null && sub.tbkt !== undefined) {
        tbktItems.push({ name: sub.name, score: sub.tbkt, w });
        tbktSum += sub.tbkt * w;
        tbktW += w;
      }
      const eff = (sub.tkm_best !== null && sub.tkm_best !== undefined) ? sub.tkm_best : sub.tbkt;
      if (eff !== null && eff !== undefined) {
        const src = (sub.tkm_best !== null && sub.tkm_best !== undefined) ? 'TKM' : 'TBKT';
        combItems.push({ name: sub.name, score: eff, w, src });
        combSum += eff * w;
        combW += w;
      }
    }

    const ungradedCount = active.length - combItems.length;
    const renderBlock = (title, gpa, items, sum, totalW, isCombined) => {
      const expr = items.length
        ? `(${items.map((x) => fmtMult(x.score, x.w)).join(' + ')}) / (${items.map((x) => x.w).join(' + ')}) = ${sum.toFixed(2).replace(/\.00$/, '')} / ${totalW} = ${fmt(gpa)}`
        : 'Chưa có môn nào có điểm để tính.';
      const chips = items.map((x) => `
        <span class="calc-subj-chip ${isCombined && x.src === 'TKM' ? 'tkm' : ''}">
          ${esc(x.name)}: <b>${x.score}×${x.w}</b>${isCombined ? ` (${x.src})` : ''}
        </span>
      `).join('');
      return `
        <div class="calc-block">
          <div class="calc-block-head">
            <span>${title}</span>
            <span class="tabular" style="color:var(--primary);">${fmt(gpa)}</span>
          </div>
          <div class="calc-formula-line">${esc(expr)}</div>
          ${chips ? `<div class="calc-chips">${chips}</div>` : ''}
        </div>
      `;
    };

    // Build a real per-subject worked example for TKM = (TBKT × 40% + Thi × 60%)
    const sampleSub = active.find((sub) => sub.tbkt !== null && sub.tbkt !== undefined && sub.exam_l1 !== null && sub.exam_l1 !== undefined && sub.tkm_l1 !== null && sub.tkm_l1 !== undefined);
    let subjExampleHtml = '';
    if (sampleSub) {
      const kttx = sampleSub.kttx || [];
      const ktdk = sampleSub.ktdk || [];
      const tbktParts = [];
      if (kttx.length) tbktParts.push(`${kttx.join('+')}`);
      if (ktdk.length) tbktParts.push(ktdk.length === 1 ? `${ktdk[0]}×2` : `(${ktdk.join('+')})×2`);
      const denParts = [];
      if (kttx.length) denParts.push(`${kttx.length}`);
      if (ktdk.length) denParts.push(`${ktdk.length * 2}`);
      const tbktLine = tbktParts.length ? `TBKT = (${tbktParts.join(' + ')}) / (${denParts.join(' + ')}) = ${sampleSub.tbkt} → ` : '';
      const tkmCalcRaw = sampleSub.tbkt * 0.4 + sampleSub.exam_l1 * 0.6;
      const tkmCalcDisp = Math.round(tkmCalcRaw * 10) / 10;
      subjExampleHtml = `
        <div class="calc-formula-line" style="margin-top:6px; white-space:normal;">
          Ví dụ môn <b>${esc(sampleSub.name)}</b>: ${esc(tbktLine)}TKM = (${sampleSub.tbkt} × 40% + ${sampleSub.exam_l1} × 60%) = ${tkmCalcDisp.toFixed(1)}
        </div>
      `;
    }

    return `
      ${renderBlock('TB Tổng hợp (ưu tiên TKM, chưa thi lấy TBKT)', s.gpa_combined, combItems, combSum, combW, true)}
      ${ungradedCount > 0 ? `<div style="font-size:11.5px; color:var(--text-soft); margin:-2px 0 8px 2px;">* Không tính ${ungradedCount} môn chưa có điểm kiểm tra/thi trong học kỳ.</div>` : ''}
      ${renderBlock('TBKT (chỉ tính điểm kiểm tra quá trình)', s.gpa_tbkt, tbktItems, tbktSum, tbktW, false)}
      ${renderBlock('TKM (chỉ tính các môn đã thi tổng kết)', s.gpa_tkm, tkmItems, tkmSum, tkmW, false)}
      <div class="calc-block">
        <div class="calc-block-head">
          <span>Công thức điểm từng môn &amp; xếp loại</span>
        </div>
        <div class="calc-formula-line">TBKT = (Σ KTTX×1 + Σ KTĐK×2) / (SL KTTX + 2×SL KTĐK)<br/>TKM &nbsp;= (TBKT × 40% + Thi × 60%)</div>
        ${subjExampleHtml}
        <div style="font-size:11.5px; color:var(--text-muted); margin-top:4px;">
          <b>KTTX</b> hệ số 1, <b>KTĐK</b> hệ số 2, <b>TKM = (TBKT × 40% + Thi × 60%)</b> (làm tròn 1 chữ số; ĐẠT khi TKM ≥ 5.0).
          Xếp loại: <b>Xuất sắc</b> ≥ 9.0 · <b>Giỏi</b> 8.0–8.99 · <b>Khá</b> 7.0–7.99 · <b>Trung bình</b> 5.0–6.99 · <b>Yếu</b> &lt; 5.0.
        </div>
      </div>
    `;
  }

  window.toggleStudentCalc = (forceOpen = null) => {
    const btn = document.getElementById('studentCalcToggle');
    const box = document.getElementById('studentCalcBreakdown');
    if (!btn || !box) return;
    const next = forceOpen !== null ? forceOpen : !box.classList.contains('open');
    box.classList.toggle('open', next);
    btn.classList.toggle('open', next);
    const label = btn.querySelector('.calc-toggle-text');
    if (label) {
      label.textContent = next
        ? 'Ẩn cách tính điểm chi tiết'
        : 'Xem cách tính điểm chi tiết';
    }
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
      <div class="student-profile-grid">
        <div class="profile-item">
          <div class="profile-icon" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
          </div>
          <div class="profile-text">
            <span class="profile-label">Ngày sinh</span>
            <span class="profile-val tabular">${esc(s.birth_date || 'Chưa cập nhật')}</span>
          </div>
        </div>
        <div class="profile-item profile-place">
          <div class="profile-icon" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
          </div>
          <div class="profile-text">
            <span class="profile-label">Nơi sinh</span>
            <span class="profile-val">${esc(s.birth_place || 'Chưa cập nhật')}</span>
          </div>
        </div>
        <div class="profile-item">
          <div class="profile-icon" aria-hidden="true">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
          </div>
          <div class="profile-text">
            <span class="profile-label">Giới tính</span>
            <span class="profile-val">${esc(s.gender || '—')}</span>
          </div>
        </div>
      </div>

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

      <div class="modal-score-grid">
        <button type="button" class="modal-score-card primary" onclick="toggleStudentCalc(true)" title="Nhấn để xem cách tính TB Tổng hợp">
          <div class="modal-score-label">TB Tổng hợp (HSMH)</div>
          <div class="modal-score-val">${fmt(s.gpa_combined)}</div>
        </button>
        <button type="button" class="modal-score-card" onclick="toggleStudentCalc(true)" title="Nhấn để xem cách tính TBKT">
          <div class="modal-score-label">TBKT (Kiểm tra)</div>
          <div class="modal-score-val">${fmt(s.gpa_tbkt)}</div>
        </button>
        <button type="button" class="modal-score-card" onclick="toggleStudentCalc(true)" title="Nhấn để xem cách tính TKM">
          <div class="modal-score-label">TKM (Đã thi)</div>
          <div class="modal-score-val">${fmt(s.gpa_tkm)}</div>
        </button>
      </div>

      <button type="button" id="studentCalcToggle" class="calc-toggle-btn" onclick="toggleStudentCalc()">
        <span class="calc-toggle-left">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="11" x2="10" y2="11"/><line x1="14" y1="11" x2="16" y2="11"/><line x1="8" y1="15" x2="10" y2="15"/><line x1="14" y1="15" x2="16" y2="15"/><line x1="8" y1="19" x2="16" y2="19"/></svg>
          <span class="calc-toggle-text">Xem cách tính điểm chi tiết</span>
        </span>
        <svg class="calc-chevron" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      </button>
      <div id="studentCalcBreakdown" class="calc-breakdown">
        ${buildStudentCalcHtml(s)}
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

  function buildFormulaModalHtml() {
    const top = sortedStudents().filter((s) => s.gpa_combined !== null && s.gpa_combined !== undefined)[0];
    let exampleHtml = '';
    if (top) {
      const active = getActiveSubjects(top);
      const combItems = active
        .map((sub) => {
          const w = Number(sub.credits) > 0 ? Number(sub.credits) : 1;
          const eff = (sub.tkm_best !== null && sub.tkm_best !== undefined) ? sub.tkm_best : sub.tbkt;
          const src = (sub.tkm_best !== null && sub.tkm_best !== undefined) ? 'TKM' : (sub.tbkt !== null && sub.tbkt !== undefined ? 'TBKT' : null);
          return eff !== null && eff !== undefined ? { name: sub.name, score: eff, w, src } : null;
        })
        .filter(Boolean);
      const numStr = combItems.map((x) => `${x.score}×${x.w}`).join(' + ');
      const denStr = combItems.map((x) => x.w).join(' + ');
      const sumVal = combItems.reduce((acc, x) => acc + x.score * x.w, 0);
      const sumW = combItems.reduce((acc, x) => acc + x.w, 0);
      exampleHtml = `
        <div class="example-box">
          <div class="example-box-head">
            📌 Ví dụ thực tế: <a href="javascript:void(0)" onclick="closeModal('formulaModal'); openStudent('${esc(top.student_code || top.name)}')" style="color:var(--primary); text-decoration:underline;">${esc(top.name)} (${esc(top.student_code)})</a>
          </div>
          <div style="color:var(--text-muted); margin-bottom:6px;">
            Ngày sinh: <b>${esc(top.birth_date || '—')}</b> • Nơi sinh: <b>${esc(top.birth_place || '—')}</b> • Lớp 10: <b>${esc(top.class10)}</b> • Lớp 43: <b>${esc(top.class43 || '—')}</b>
          </div>
          <div class="calc-formula-line">(${esc(numStr)}) / (${esc(denStr)}) = ${sumVal.toFixed(2).replace(/\.00$/, '')} / ${sumW} = ${fmt(top.gpa_combined)}</div>
          <div class="calc-chips">
            ${combItems.map((x) => `<span class="calc-subj-chip ${x.src === 'TKM' ? 'tkm' : ''}">${esc(x.name)}: <b>${x.score}×${x.w}</b> (${x.src})</span>`).join('')}
          </div>
          <div style="margin-top:8px; font-size:12px; color:var(--text-muted);">
            Tương tự: <b>TBKT = ${fmt(top.gpa_tbkt)}</b> (trung bình gia quyền HSMH các môn có điểm kiểm tra) · <b>TKM = ${fmt(top.gpa_tkm)}</b> (trung bình gia quyền HSMH các môn đã thi tổng kết).
          </div>
        </div>
      `;
    }

    return `
      <div class="formula-grid">
        <div class="formula-box highlight">
          <div class="formula-title">1. TB Tổng hợp (HSMH) — Xếp hạng chính</div>
          <div class="formula-expr">TB Tổng hợp = Σ(Điểm môn × HSMH) / Σ(HSMH)</div>
          <div class="formula-desc">
            Ưu tiên lấy điểm <b>TKM</b> cao nhất của từng môn; môn chưa thi lấy <b>TBKT</b>. Môn chưa có điểm nào không đưa vào tử số lẫn mẫu số. Làm tròn <b>2 chữ số thập phân</b>.
          </div>
        </div>
        <div class="formula-box">
          <div class="formula-title">2. Điểm từng môn (KTTX, KTĐK, TBKT, TKM)</div>
          <div class="formula-expr">TBKT = (Σ KTTX×1 + Σ KTĐK×2) / (SL KTTX + 2×SL KTĐK)<br/>TKM &nbsp;= (TBKT × 40% + Thi × 60%)</div>
          <div class="formula-desc">
            <b>KTTX</b> hệ số 1, <b>KTĐK</b> hệ số 2. Khi đã thi (L1/L2/L3), <b>TKM = (TBKT × 40% + Thi × 60%)</b> (làm tròn 1 chữ số; lấy TKM cao nhất nếu thi nhiều lần). <b>ĐẠT</b> khi <b>TKM ≥ 5.0</b>.
          </div>
        </div>
        <div class="formula-box">
          <div class="formula-title">3. Chế độ TBKT &amp; TKM (Đã thi)</div>
          <div class="formula-expr">TBKT = Σ(TBKT × HSMH) / Σ(HSMH có TBKT)<br/>TKM &nbsp;= Σ(TKM &nbsp;× HSMH) / Σ(HSMH đã có TKM)</div>
          <div class="formula-desc">
            Dùng thanh chuyển đổi <b>TB Tổng hợp / TBKT / TKM</b> ở đầu mỗi bảng để xem xếp hạng theo từng tiêu chí riêng biệt.
          </div>
        </div>
        <div class="formula-box">
          <div class="formula-title">4. Xếp hạng lớp &amp; Quy tắc đồng hạng</div>
          <ul class="rule-list" style="margin-top:2px;">
            <li><b>Điểm TB Lớp 10 / Lớp 43:</b> Trung bình cộng điểm các học sinh trong lớp đã có điểm (4 HS khóa K42 không gộp vào TB Lớp 43).</li>
            <li><b>Đồng hạng (1, 2, 2, 4):</b> Bằng điểm sẽ đồng hạng; thứ tự ưu tiên hiển thị: <b>TKM → TBKT → số môn có điểm → Mã SV</b>.</li>
            <li><b>Biến động ▲ / ▼:</b> Số hạng tăng/giảm so với lần cập nhật ngày hôm trước.</li>
          </ul>
        </div>
      </div>

      <div class="tier-scale-grid" aria-label="Thang xếp loại học lực">
        <div class="tier-scale-item"><span class="tier-badge tier-xs">Xuất sắc</span><span class="tier-scale-range">9.00 – 10.00</span></div>
        <div class="tier-scale-item"><span class="tier-badge tier-gioi">Giỏi</span><span class="tier-scale-range">8.00 – 8.99</span></div>
        <div class="tier-scale-item"><span class="tier-badge tier-kha">Khá</span><span class="tier-scale-range">7.00 – 7.99</span></div>
        <div class="tier-scale-item"><span class="tier-badge tier-tb">Trung bình</span><span class="tier-scale-range">5.00 – 6.99</span></div>
        <div class="tier-scale-item"><span class="tier-badge tier-yeu">Yếu</span><span class="tier-scale-range">&lt; 5.00</span></div>
      </div>

      ${exampleHtml}
    `;
  }

  function renderScoringExample() {
    const el = document.getElementById('scoringLiveExample');
    if (!el || !state.data) return;
    const top = sortedStudents().filter((s) => s.gpa_combined !== null && s.gpa_combined !== undefined)[0];
    if (!top) return;
    const active = getActiveSubjects(top);
    const combItems = active
      .map((sub) => {
        const w = Number(sub.credits) > 0 ? Number(sub.credits) : 1;
        const eff = (sub.tkm_best !== null && sub.tkm_best !== undefined) ? sub.tkm_best : sub.tbkt;
        const src = (sub.tkm_best !== null && sub.tkm_best !== undefined) ? 'TKM' : (sub.tbkt !== null && sub.tbkt !== undefined ? 'TBKT' : null);
        return eff !== null && eff !== undefined ? { name: sub.name, score: eff, w, src } : null;
      })
      .filter(Boolean);
    const numStr = combItems.map((x) => `${x.score}×${x.w}`).join(' + ');
    const denStr = combItems.map((x) => x.w).join(' + ');
    const sumVal = combItems.reduce((acc, x) => acc + x.score * x.w, 0);
    const sumW = combItems.reduce((acc, x) => acc + x.w, 0);

    el.innerHTML = `
      <div class="example-box-head">
        📌 Ví dụ minh họa thực tế:
        <a href="javascript:void(0)" onclick="openStudent('${esc(top.student_code || top.name)}')" style="color:var(--primary); text-decoration:underline;">${esc(top.name)}</a>
        <span style="font-weight:600; color:var(--text-muted);">(${esc(top.student_code)} • ${esc(top.birth_date || '—')} • ${esc(top.birth_place || '—')})</span>
      </div>
      <div class="calc-formula-line">TB Tổng hợp = (${esc(numStr)}) / (${esc(denStr)}) = ${sumVal.toFixed(2).replace(/\.00$/, '')} / ${sumW} = ${fmt(top.gpa_combined)}</div>
      <div class="calc-chips">
        ${combItems.map((x) => `<span class="calc-subj-chip ${x.src === 'TKM' ? 'tkm' : ''}">${esc(x.name)}: <b>${x.score}×${x.w}</b> (${x.src})</span>`).join('')}
      </div>
    `;
  }

  window.openFormulaModal = () => {
    document.getElementById('formulaModalBody').innerHTML = buildFormulaModalHtml();
    document.getElementById('formulaModal').classList.add('open');
  };

  window.openScheduleModal = () => {
    const body = document.getElementById('scheduleModalBody');
    const modeNote = state.apiMode
      ? '<b>Chế độ:</b> Máy chủ trực tiếp'
      : '<b>Chế độ:</b> GitHub Pages tĩnh 0đ (tự động cập nhật bằng GitHub Actions)';
    body.innerHTML = `
      <div style="padding:14px 16px; background:var(--primary-soft); border:1px solid var(--primary-border); border-radius:10px; font-size:13px; display:flex; flex-direction:column; gap:6px;">
        <div><b>Lịch tự động:</b> 12:00 trưa mỗi ngày (giờ Việt Nam, GMT+7)</div>
        <div>${modeNote}</div>
        <div><b>Lần cập nhật gần nhất:</b> ${esc(state.data?.updated_at_display || '—')}</div>
        <div><b>Lần kế tiếp dự kiến:</b> ${esc(state.data?.next_update_display || '—')}</div>
        <div><b>Thời gian đồng bộ:</b> ${esc(state.data?.duration_seconds ?? '—')} giây (${state.data?.stats?.total_roster || 0} học sinh)</div>
      </div>
    `;
    document.getElementById('scheduleModal').classList.add('open');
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
    renderScoringExample();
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
    const hadController = Boolean(navigator.serviceWorker.controller);
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      window.location.reload();
    });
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
