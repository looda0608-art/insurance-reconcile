/* LoodaTools — 4대보험 고지서·급여대장 대사 UI (2026-12-19)
 * 모든 계산은 브라우저 안에서만. 파일·입력값은 어디에도 전송하지 않는다. */
(function () {
  'use strict';
  var P = window.LoodaKrParser;
  var E = window.LoodaReconcile;
  var INS = ['pension', 'health', 'ltc', 'employ'];
  var $ = function (id) { return document.getElementById(id); };

  var STATUS_LABEL = { ok: '일치·절사', diff: '차액', notice_only: '고지서만', payroll_only: '급여대장만', match: '일치', rounding: '절사 허용' };

  var state = { notice: null, payroll: null, month: '', monthOptions: [], result: null, filter: 'all', expanded: {} };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function won(n) { return n == null ? '—' : E.comma(n) + '원'; }
  function signedWon(n) { if (n == null) return '—'; return (n > 0 ? '+' : '') + E.comma(n) + '원'; }
  function fieldsOf(kind) { return kind === 'notice' ? P.NOTICE_FIELDS : P.PAYROLL_FIELDS; }
  function el(kindId) { return kindId === 'notice' ? 'Notice' : 'Payroll'; }

  /* ───────────── 파일 읽기 ───────────── */
  function loadSheet(kind, sheets, fileName) {
    var pick = P.pickSheet(sheets, kind);
    var analysis = P.analyze(pick.rows, kind);
    var st = {
      fileName: fileName || '(붙여넣기)',
      sheetName: pick.name || '',
      rows: pick.rows,
      analysis: analysis,
      mapping: Object.assign({}, analysis.mapping),
      records: [],
      hasIns: {}
    };
    state[kind] = st;
    rebuildRecords(kind);
    refreshMonths(true);
    renderFileCard(kind);
    runReconcile();
  }

  function loadText(kind, text, fileName) {
    var sheets = P.sheetsFromText(text);
    loadSheet(kind, sheets, fileName);
  }

  function loadBuffer(kind, buffer, fileName) {
    try {
      var sheets = P.sheetsFromBuffer(buffer, fileName);
      loadSheet(kind, sheets, fileName);
    } catch (err) {
      pushWarning('err', kind === 'notice' ? '고지서' : '급여대장' + ' 파일을 읽지 못했습니다: ' + (err && err.message ? err.message : err));
      renderWarnings();
    }
  }

  function rebuildRecords(kind) {
    var st = state[kind];
    if (!st) return;
    st.records = P.parseRecords(st.rows, kind, st.analysis.headerRowIndex, st.mapping);
    st.hasIns = {};
    INS.forEach(function (ins) { st.hasIns[ins] = P.hasInsurance(st.records, ins); });
  }

  function allMonthsList() {
    var out = [];
    for (var y = 2025; y <= 2027; y++) for (var m = 1; m <= 12; m++) out.push(y + '-' + (m < 10 ? '0' : '') + m);
    return out;
  }

  function refreshMonths(resetIfMissing) {
    var sets = { notice: {}, payroll: {} }, union = {}, inter = null;
    ['notice', 'payroll'].forEach(function (k) {
      var st = state[k];
      if (!st) return;
      st.records.forEach(function (r) { if (r.month) { sets[k][r.month] = 1; union[r.month] = 1; } });
    });
    var u = Object.keys(union).sort();
    var nKeys = Object.keys(sets.notice), pKeys = Object.keys(sets.payroll);
    var common = nKeys.filter(function (m) { return sets.payroll[m]; }).sort();
    var detected = u.length ? u : (nKeys.length ? nKeys : pKeys);
    var list = detected.length ? detected : allMonthsList();
    state.monthOptions = list;
    var sel = $('selMonth');
    sel.innerHTML = '';
    if (!detected.length) {
      var opt0 = document.createElement('option');
      opt0.value = ''; opt0.textContent = '귀속월 컬럼 없음 — 직접 선택';
      sel.appendChild(opt0);
    }
    list.forEach(function (m) {
      var o = document.createElement('option');
      o.value = m; o.textContent = m + (sets.notice[m] && sets.payroll[m] ? ' (양쪽 파일)' : (sets.notice[m] ? ' (고지서)' : ''));
      sel.appendChild(o);
    });
    sel.disabled = false;
    var pickMonth = '';
    if (resetIfMissing && state.month && list.indexOf(state.month) >= 0) pickMonth = state.month;
    else if (common.length) pickMonth = common[common.length - 1];
    else if (detected.length) pickMonth = detected[detected.length - 1];
    else pickMonth = state.month || '2026-12';
    state.month = pickMonth;
    sel.value = pickMonth;
    if (state.month !== pickMonth && pickMonth) state.month = pickMonth;
  }

  /* ───────────── 파일 카드 렌더 ───────────── */
  function renderFileCard(kind) {
    var K = el(kind), st = state[kind];
    var statusEl = $(kind + 'Status'), sensEl = $(kind + 'Sensitive'), nameEl = $(kind + 'FileName');
    var det = $('mapDetails' + K), grid = $('mapGrid' + K);
    if (!st) {
      statusEl.textContent = kind === 'notice' ? '아직 고지서가 없습니다 — 샘플 버튼을 누르거나 파일을 올려 주세요.' : '아직 급여대장이 없습니다.';
      sensEl.textContent = ''; nameEl.textContent = ''; det.classList.add('hidden'); grid.innerHTML = '';
      return;
    }
    nameEl.textContent = st.fileName + (st.sheetName ? ' · 시트 ' + st.sheetName : '');
    var a = st.analysis;
    var months = {};
    st.records.forEach(function (r) { if (r.month) months[r.month] = 1; });
    var mlist = Object.keys(months).sort();
    var line = a.dataRowCount + '행 인식 · ' + st.records.length + '건 파싱' + (mlist.length ? ' · 귀속월 ' + mlist.join(', ') : ' · 귀속월 컬럼 없음');
    statusEl.textContent = line + (a.notes.length ? ' · ' + a.notes.join(' · ') : '');
    if (a.sensitive.length) {
      sensEl.textContent = '민감 컬럼 ' + a.sensitive.length + '개 자동 무시(값 비보관): ' + a.sensitive.map(function (s) { return s.header; }).join(', ');
    } else {
      sensEl.textContent = '민감 컬럼(주민등록번호 등) 없음.';
    }
    det.classList.remove('hidden');
    var headers = a.headers;
    var sensitiveIdx = {};
    a.sensitive.forEach(function (s) { sensitiveIdx[s.index] = 1; });
    var html = '';
    fieldsOf(kind).forEach(function (f) {
      var cur = st.mapping[f.key];
      html += '<div class="mf"><label>' + esc(f.label) + '<select data-kind="' + kind + '" data-field="' + f.key + '">';
      html += '<option value="-1"' + (cur == null ? ' selected' : '') + '>— 없음 —</option>';
      for (var i = 0; i < headers.length; i++) {
        html += '<option value="' + i + '"' + (cur === i ? ' selected' : '') + '>' + esc(headers[i] || ('열 ' + (i + 1))) + (sensitiveIdx[i] ? ' (민감·무시)' : '') + '</option>';
      }
      html += '</select></label></div>';
    });
    grid.innerHTML = html;
  }

  /* ───────────── 경고 ───────────── */
  var warnings = [];
  function pushWarning(level, msg) { warnings.push({ level: level, msg: msg }); }
  function renderWarnings() {
    var box = $('warnBox');
    if (!warnings.length) { box.innerHTML = ''; return; }
    box.innerHTML = warnings.map(function (w) { return '<div class="warn ' + w.level + '">' + esc(w.msg) + '</div>'; }).join('');
  }

  /* ───────────── 대사 실행 ───────────── */
  function runReconcile() {
    warnings = [];
    var res = null;
    if (!state.notice || !state.payroll) {
      $('resultsSection').classList.add('hidden');
      state.result = null;
      if ((state.notice && !state.payroll) || (!state.notice && state.payroll)) {
        pushWarning('info', '두 파일이 모두 있어야 대사합니다 — ' + (state.notice ? '급여대장' : '고지서') + '를 올려 주세요.');
      }
      renderWarnings();
      return;
    }
    if (!state.month) {
      pushWarning('err', '대사 대상 귀속월을 선택해 주세요.');
      renderWarnings();
      $('resultsSection').classList.add('hidden');
      return;
    }
    try {
      var basis = $('selBasis').value;
      var stabBp = Number($('selStab').value) || 25;
      res = E.reconcile(state.notice.records, state.payroll.records, {
        month: state.month, basis: basis, stabBp: stabBp,
        noticeHasIns: state.notice.hasIns, payrollHasIns: state.payroll.hasIns
      });
    } catch (err) {
      pushWarning('err', '대사 중 오류: ' + (err && err.message ? err.message : err));
      renderWarnings();
      return;
    }
    state.result = res;
    state.expanded = {};

    // 경고 수집
    res.warnings.forEach(function (w) { pushWarning('warnlvl', w); });
    if (res.basisNote) pushWarning('info', res.basisNote);
    if (basis === 'auto') {
      pushWarning('ok', '부담 구분 자동 판정: 고지서 금액은 ' + (res.basis === 'total' ? '노사 합계(총액) — 근로자 부담분으로 환산해 비교합니다' : '근로자 부담분') + (res.basisRatio != null ? ' (금액 비율 ' + res.basisRatio + ')' : '') + '.');
    }
    if (res.rates.ltcPending) pushWarning('warnlvl', res.month + ' 장기요양보험료율 0.9994%(13.90%)는 장기요양위원회 의결 후 시행령 공포 전 값입니다 — 공포 시점·적용 월을 공단 고지서로 확인하세요.');
    if (res.rates.employPending) pushWarning('warnlvl', res.month + ' 고용보험은 현행 근로자 0.9%로 계산했습니다. 실업급여 2.0%(근로자 1.0%) 개정안은 입법예고 후 공포 전입니다.');
    if (res.rates.capAssumed) pushWarning('warnlvl', res.month + ' 국민연금 기준소득월액 상·하한은 아직 고시 전이라 2026.7 고시값(41만~659만 원)을 참고용으로 썼습니다.');
    if (res.rates.futureAssumed) pushWarning('warnlvl', '2028년 이후 요율은 확인 범위 밖입니다 — 참고용으로만 보세요.');

    var nIns = INS.filter(function (i) { return res.activeIns.indexOf(i) >= 0; });
    if (nIns.length < 4) pushWarning('info', '양쪽 파일에서 함께 인식된 보험: ' + nIns.map(function (i) { return E.INS_LABEL[i]; }).join(', ') + '. 나머지 보험은 두 파일 모두에 컬럼이 있어야 대사합니다.');
    renderWarnings();
    renderResults();
  }

  /* ───────────── 결과 렌더 ───────────── */
  function renderResults() {
    var res = state.result;
    if (!res) return;
    $('resultsSection').classList.remove('hidden');
    var s = res.summary;

    $('resultMeta').textContent = res.month + ' · 고지서 ' + res.noticeCount + '행 / 급여대장 ' + res.payrollCount + '행 · 부담 구분 ' +
      (res.basis === 'total' ? '노사 합계→근로자 환산' : '근로자 부담분') + ' · 국민연금 ' + (res.rates.pensionBp / 100) + '% · 건강 ' + (res.rates.healthBp / 100) + '% · 장기요양 ' + res.rates.ltcRatioLabel + ' · 고용 ' + (res.rates.employBp / 100) + '%';

    // 타일
    var top = s.causes.filter(function (c) { return c.code !== 'MATCH' && c.code !== 'ROUNDING'; })[0];
    var tiles = [
      { k: '대상 직원', v: s.employees + '명', s: '양쪽 매칭 ' + s.matchedEmployees + '명', cls: '' },
      { k: '일치·절사', v: s.empStatus.ok + '명', s: '일치 ' + s.cells.match + ' · 절사 ' + s.cells.rounding + '건', cls: 'ok' },
      { k: '차액 있음', v: s.empStatus.diff + '명', s: '불일치 셀 ' + s.cells.diff + '건', cls: s.empStatus.diff ? 'bad' : 'ok' },
      { k: '고지서만 / 급여대장만', v: s.noticeOnly + ' / ' + s.payrollOnly + '명', s: '고지 ' + s.cells.notice_only + ' · 급여 ' + s.cells.payroll_only + '건', cls: (s.noticeOnly + s.payrollOnly) ? 'warn' : '' },
      { k: '총 차액 (고지−공제)', v: signedWon(s.totalDiff), s: '절대값 합 ' + won(s.totalAbsDiff), cls: s.totalDiff === 0 ? 'ok' : 'warn' },
      { k: '고지액 합계 (근로자 환산)', v: won(s.totalNotice), s: '급여대장 공제 합 ' + won(s.totalPayroll), cls: '' },
      { k: '가장 많은 원인', v: top ? top.count + '건' : '없음', s: top ? top.label : '차액 원인 없음', cls: top ? 'warn' : 'ok' },
      { k: '기준 귀속월', v: res.month, s: '상한 ' + won(res.rates.pensionCap) + ' · 하한 ' + won(res.rates.pensionFloor), cls: '' }
    ];
    $('summaryTiles').innerHTML = tiles.map(function (t) {
      return '<div class="tile ' + t.cls + '"><div class="tk">' + esc(t.k) + '</div><div class="tv">' + esc(t.v) + '</div><div class="ts">' + esc(t.s) + '</div></div>';
    }).join('');

    // 보험별 합계
    var h = '<div class="rescard"><h3>보험별 합계 <span class="pill na">근로자 부담분 기준</span></h3><div class="tablewrap"><table class="tbl"><thead><tr><th>보험</th><th>고지액 합계</th><th>급여대장 공제 합계</th><th>차액 합계</th><th>일치</th><th>절사</th><th>불일치</th><th>고지서만</th><th>급여대장만</th></tr></thead><tbody>';
    res.activeIns.forEach(function (ins) {
      var b = s.byIns[ins];
      h += '<tr><td><b>' + esc(E.INS_LABEL[ins]) + '</b></td><td class="num">' + won(b.notice) + '</td><td class="num">' + won(b.payroll) + '</td><td class="num"><b>' + signedWon(b.diff) + '</b></td>' +
        '<td class="num">' + b.match + '</td><td class="num">' + b.rounding + '</td><td class="num">' + b.diffCells + '</td><td class="num">' + b.noticeOnly + '</td><td class="num">' + b.payrollOnly + '</td></tr>';
    });
    h += '</tbody></table></div></div>';
    $('insSummary').innerHTML = h;

    // 원인별 집계
    var causes = s.causes.filter(function (c) { return c.code !== 'MATCH'; });
    var c2 = '<div class="rescard"><h3>차액 원인별 집계</h3>';
    if (!causes.length) c2 += '<p class="hint">차액이 없습니다 — 모든 셀이 일치합니다.</p>';
    else {
      c2 += '<div class="tablewrap"><table class="tbl"><thead><tr><th>원인</th><th>건수</th><th>차액 합계</th><th>절대값 합</th><th>일반 조치</th></tr></thead><tbody>';
      causes.forEach(function (c) {
        c2 += '<tr><td><span class="pill ' + esc(c.tone) + '">' + esc(c.label) + '</span></td><td class="num">' + c.count + '</td><td class="num">' + signedWon(c.diff) + '</td><td class="num">' + won(c.absDiff) + '</td><td>' + esc(genericAction(c.code)) + '</td></tr>';
      });
      c2 += '</tbody></table></div>';
    }
    c2 += '</div>';
    $('causeSummary').innerHTML = c2;

    renderResultTable();
  }

  function genericAction(code) {
    switch (code) {
      case 'ROUNDING': return '조정 불필요 (10원 절사 허용)';
      case 'BURDEN_MIXUP': case 'BURDEN_MIXUP_NOTICE': return '부담 구분 설정을 바꿔 재계산';
      case 'RATE_CHANGE': case 'RATE_CHANGE_NOTICE': return '이번 달 요율로 급여대장 공제 수정';
      case 'PENSION_CAP': case 'PENSION_FLOOR': return '상한·하한 기준 금액으로 공제 수정, 과다·과소분 상계';
      case 'ANNUAL_SETTLE': case 'ANNUAL_SETTLE_APRIL': return '정산분 이번 달 반영, 다음 달부터 정상 공제';
      case 'RETRO_SETTLE': case 'RETRO_MULTI': return '소급분 반영 후 다음 달부터 정상 공제';
      case 'BASE_CHANGE': return '급여대장 보수월액 갱신, 차액 추가 공제·환급';
      case 'EXEMPTION': case 'LEAVE_DEFERRAL': return '납부유예·감면 여부 확인 (공단 문의)';
      case 'EXEMPTION_OR_LATE': return '면제·감면 통지 또는 상실 후 공제 확인';
      case 'NEW_HIRE_NOTICE': return '취득신고 반영·다음 급여부터 공제 시작';
      case 'TERMINATED_NOTICE': return '상실 신고·퇴사 정산분 공제 확인';
      case 'NOTICE_ONLY': return '급여대장 누락·취득신고 시점 확인';
      case 'PAYROLL_ONLY': return '취득신고 지연·상실 누락·주 15시간 미만 예외 확인';
      default: return '원본 고지 산출내역·급여대장 확인 (공단 문의)';
    }
  }

  function empPassesFilter(emp) {
    if (state.filter === 'all') return true;
    if (state.filter === 'ok') return emp.status === 'ok';
    return emp.status === state.filter;
  }

  function renderResultTable() {
    var res = state.result;
    if (!res) return;
    var active = res.activeIns;
    var rows = res.employees.filter(empPassesFilter);
    var h = '<table class="rtable"><thead><tr><th>직원</th>';
    active.forEach(function (ins) { h += '<th>' + esc(E.INS_LABEL[ins]) + ' 고지 / 공제 / 차액</th>'; });
    h += '<th>진단 · 조치</th></tr></thead><tbody>';
    if (!rows.length) {
      h += '<tr><td colspan="' + (active.length + 2) + '" style="color:var(--dim);padding:18px 8px">이 필터에 해당하는 직원이 없습니다.</td></tr>';
    }
    rows.forEach(function (emp) {
      var exp = !!state.expanded[emp.key];
      h += '<tr class="emprow" data-key="' + esc(emp.key) + '">';
      h += '<td class="emp"><span class="nm">' + esc(emp.name || '(이름 없음)') + '</span><span class="id">' + esc(emp.id || '사번 없음') + ' · <span class="pill ' + (emp.status === 'ok' ? 'ok' : emp.status === 'diff' ? 'bad' : 'warn') + '">' + esc(STATUS_LABEL[emp.status]) + '</span></span></td>';
      active.forEach(function (ins) {
        var c = null;
        for (var i = 0; i < emp.cells.length; i++) if (emp.cells[i].ins === ins) { c = emp.cells[i]; break; }
        if (!c) { h += '<td class="amt"><span class="p">—</span></td>'; return; }
        h += '<td class="amt">';
        h += '<span class="n">' + (c.notice == null ? '—' : E.comma(c.notice)) + '</span>';
        h += '<span class="p">공제 ' + (c.payroll == null ? '—' : E.comma(c.payroll)) + '</span>';
        if (c.diff == null || c.diff === 0) h += '<span class="d zero">0</span>';
        else if (c.status === 'rounding') h += '<span class="d warn">' + (c.diff > 0 ? '+' : '') + E.comma(c.diff) + ' 절사</span>';
        else h += '<span class="d ' + (c.diff > 0 ? 'pos' : 'neg') + '">' + (c.diff > 0 ? '+' : '') + E.comma(c.diff) + '</span>';
        h += '</td>';
      });
      // 진단
      h += '<td class="diag">';
      var seen = {};
      emp.cells.forEach(function (c) {
        if (c.cause === 'MATCH' || c.cause === 'ROUNDING') return;
        if (seen[c.cause]) return;
        seen[c.cause] = 1;
        h += '<span class="cause ' + esc(c.tone) + '">' + esc(c.causeLabel) + '</span>';
      });
      if (emp.status === 'ok') {
        var rnd = emp.cells.some(function (c) { return c.status === 'rounding'; });
        h += '<span class="cause ok">' + (rnd ? '원단위 절사 허용' : '일치') + '</span>';
        if (rnd) h += '<div class="act">조정 불필요 (10원 절사 허용)' + (emp.totalDiff ? ' · 합계 ' + esc(signedWon(emp.totalDiff)) : '') + '</div>';
      } else if (emp.primary) {
        h += '<div class="act">' + esc(emp.primary.action) + (emp.totalDiff ? ' · 합계 ' + esc(signedWon(emp.totalDiff)) : '') + '</div>';
      }
      h += '<div class="toggle">' + (exp ? '접기 ▲' : '근거 보기 ▼') + '</div></td></tr>';
      h += '<tr class="exp' + (exp ? '' : ' hidden') + '" data-for="' + esc(emp.key) + '"><td colspan="' + (active.length + 2) + '"><ul class="ev">';
      emp.cells.forEach(function (c) {
        h += '<li><span class="tag">' + esc(E.INS_LABEL[c.ins]) + '</span>' + esc(c.causeLabel) + ' [' + esc(c.confidence || '-') + '] — ' + esc(c.evidence) + ' <b>→ ' + esc(c.action) + '</b></li>';
      });
      h += '</ul></td></tr>';
    });
    h += '</tbody></table>';
    $('resultTable').innerHTML = h;
  }

  /* ───────────── 내보내기 ───────────── */
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function toCsv(rows) { return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n'; }
  function download(name, text, mime) {
    var blob = new Blob([text], { type: mime || 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
  }

  function exportReportCsv() {
    var res = state.result; if (!res) return;
    var out = [['사번', '성명', '보험', '고지액(근로자환산)', '급여대장공제', '차액(고지-공제)', '판정', '원인코드', '원인', '신뢰도', '일반조치', '근거', '처리상태']];
    res.employees.forEach(function (emp) {
      emp.cells.forEach(function (c) {
        out.push([
          emp.id, emp.name, E.INS_LABEL[c.ins], c.notice, c.payroll, c.diff,
          STATUS_LABEL[c.status] || c.status, c.cause, c.causeLabel, c.confidence, genericAction(c.cause), c.evidence, c.action
        ]);
      });
    });
    download('4대보험_고지서_급여대장_차액리포트_' + res.month + '.csv', '\ufeff' + toCsv(out));
  }

  function exportEmployeeCsv() {
    var res = state.result; if (!res) return;
    var out = [['사번', '성명', '상태', '고지합계(근로자환산)', '급여대장공제합계', '차액합계', '주원인', '주원인보험', '주요조치']];
    res.employees.forEach(function (emp) {
      out.push([
        emp.id, emp.name, STATUS_LABEL[emp.status] || emp.status, emp.totalNotice, emp.totalPayroll, emp.totalDiff,
        emp.primary ? emp.primary.label : '일치', emp.primary ? E.INS_LABEL[emp.primary.ins] : '', emp.primary ? emp.primary.action : '조정 불필요'
      ]);
    });
    download('4대보험_직원별_요약_' + res.month + '.csv', '\ufeff' + toCsv(out));
  }

  /* ───────────── 초기화 ───────────── */
  function resetAll() {
    state.notice = null; state.payroll = null; state.month = ''; state.monthOptions = []; state.result = null; state.filter = 'all'; state.expanded = {};
    warnings = [];
    $('selMonth').innerHTML = '<option value="">파일을 올리면 자동 인식</option>'; $('selMonth').disabled = true;
    $('selBasis').value = 'auto'; $('selStab').value = '25';
    $('fileNotice').value = ''; $('filePayroll').value = '';
    $('pasteNotice').value = ''; $('pastePayroll').value = '';
    $('pasteWrapNotice').classList.add('hidden'); $('pasteWrapPayroll').classList.add('hidden');
    $('btnPasteNotice').setAttribute('aria-expanded', 'false'); $('btnPastePayroll').setAttribute('aria-expanded', 'false');
    $('resultsSection').classList.add('hidden');
    $('basisNote').textContent = '고지서가 노사 합계(총액)인지 근로자 부담분만인지 자동으로 판정합니다. 국민연금·건강보험·장기요양은 절반이 근로자 몫이고, 고용보험은 위 사업장 규모의 고용안정 요율을 빼고 환산합니다.';
    renderFileCard('notice'); renderFileCard('payroll'); renderWarnings();
    document.querySelectorAll('#filterBar .btn').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-filter') === 'all'); });
  }

  function loadSample(scrollTo) {
    var S = window.LOODA_INS_SAMPLE;
    if (!S) return;
    resetAll();
    $('selBasis').value = 'auto'; $('selStab').value = '25';
    state.month = S.month;
    loadText('notice', S.noticeCsv, S.noticeName);
    loadText('payroll', S.payrollCsv, S.payrollName);
    state.month = S.month;
    $('selMonth').value = S.month;
    runReconcile();
    if (scrollTo) {
      var t = $('resultsSection');
      if (t && !t.classList.contains('hidden')) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      else $('workbench').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  /* ───────────── 이벤트 ───────────── */
  function bindDrop(kind) {
    var K = el(kind);
    var zone = $('drop' + K), input = $('file' + K);
    zone.addEventListener('click', function () { input.click(); });
    zone.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    zone.addEventListener('dragover', function (e) { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', function () { zone.classList.remove('over'); });
    zone.addEventListener('drop', function (e) {
      e.preventDefault(); zone.classList.remove('over');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) readFile(kind, f);
    });
    input.addEventListener('change', function () { var f = input.files && input.files[0]; if (f) readFile(kind, f); });
    $('btnPaste' + K).addEventListener('click', function () {
      var w = $('pasteWrap' + K);
      var hidden = w.classList.toggle('hidden');
      this.setAttribute('aria-expanded', hidden ? 'false' : 'true');
      if (!hidden) $('paste' + K).focus();
    });
    $('btnParsePaste' + K).addEventListener('click', function () {
      var txt = $('paste' + K).value;
      if (!txt || !txt.trim()) { pushWarning('warnlvl', '붙여넣은 내용이 비어 있습니다.'); renderWarnings(); return; }
      loadText(kind, txt, '붙여넣은 표');
    });
  }

  function readFile(kind, file) {
    var reader = new FileReader();
    reader.onload = function () { loadBuffer(kind, reader.result, file.name); };
    reader.onerror = function () { pushWarning('err', '파일을 읽지 못했습니다: ' + file.name); renderWarnings(); };
    reader.readAsArrayBuffer(file);
  }

  function init() {
    bindDrop('notice');
    bindDrop('payroll');

    document.getElementById('mapGridNotice').addEventListener('change', onMappingChange);
    document.getElementById('mapGridPayroll').addEventListener('change', onMappingChange);

    $('selMonth').addEventListener('change', function () { state.month = this.value; runReconcile(); });
    $('selBasis').addEventListener('change', function () { runReconcile(); });
    $('selStab').addEventListener('change', function () { runReconcile(); });

    $('btnSample').addEventListener('click', function () { loadSample(true); });
    $('btnSampleHero').addEventListener('click', function () { loadSample(true); });
    $('btnReset').addEventListener('click', resetAll);

    $('btnCsvReport').addEventListener('click', exportReportCsv);
    $('btnCsvEmployees').addEventListener('click', exportEmployeeCsv);
    $('btnPrint').addEventListener('click', function () { window.print(); });

    $('filterBar').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-filter]');
      if (!b) return;
      state.filter = b.getAttribute('data-filter');
      Array.prototype.forEach.call(this.querySelectorAll('button[data-filter]'), function (x) { x.classList.toggle('on', x === b); });
      renderResultTable();
    });

    $('resultTable').addEventListener('click', function (e) {
      var row = e.target.closest('tr.emprow');
      if (!row) return;
      var key = row.getAttribute('data-key');
      if (!key) return;
      state.expanded[key] = !state.expanded[key];
      renderResultTable();
    });
  }

  function onMappingChange(e) {
    var sel = e.target.closest('select[data-field]');
    if (!sel) return;
    var kind = sel.getAttribute('data-kind');
    var field = sel.getAttribute('data-field');
    var v = Number(sel.value);
    var st = state[kind];
    if (!st) return;
    if (v < 0) delete st.mapping[field]; else st.mapping[field] = v;
    rebuildRecords(kind);
    var months = {};
    st.records.forEach(function (r) { if (r.month) months[r.month] = 1; });
    var ml = Object.keys(months).sort();
    $('status' + el(kind)) && ($(kind + 'Status').textContent = st.analysis.dataRowCount + '행 인식 · ' + st.records.length + '건 파싱' + (ml.length ? ' · 귀속월 ' + ml.join(', ') : ' · 귀속월 컬럼 없음'));
    refreshMonths(false);
    runReconcile();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
