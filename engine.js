/*!
 * LoodaTools — 4대보험 고지서 ↔ 급여대장 대사·차액 원인 진단 엔진
 * 기준일 2026-12-19 · 2026~2027 요율·상하한 반영
 *
 * 모든 금액은 원(정수) 단위. 10원 미만 절사(floor10)는 국고금관리법 제47조·국민연금법 제117조·
 * 국민건강보험법 제107조를 따른다. 이 파일은 브라우저와 QuickJS 테스트에서 함께 실행된다.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LoodaReconcile = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VERSION = '2026-12-19';
  var INS = ['pension', 'health', 'ltc', 'employ'];
  var INS_LABEL = { pension: '국민연금', health: '건강보험', ltc: '장기요양', employ: '고용보험' };
  var TOL = 10; // 10원 미만 절사·비율 반올림 허용오차

  /* ───────────────────────────── 숫자 도우미 ───────────────────────────── */
  function floor10(x) { return Math.floor(x / 10) * 10; }
  function floor1000(x) { return Math.floor(x / 1000) * 1000; }
  function comma(n) {
    n = Math.round(Number(n) || 0);
    var s = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (n < 0 ? '-' : '') + s;
  }
  function won(n) { return n == null ? '—' : comma(n) + '원'; }
  function monthIdx(month) { return (+month.slice(0, 4)) * 12 + (+month.slice(5, 7)) - 1; }
  function addMonths(month, d) {
    var idx = monthIdx(month) + d;
    var y = Math.floor(idx / 12), m = (idx % 12) + 1;
    return y + '-' + (m < 10 ? '0' : '') + m;
  }
  function isMonth(s) { return typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s); }

  /* 문자열 금액 → 원(정수) | null.  "₩1,234,500원", "(12,000)", "-", "" 처리 */
  function toWon(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? Math.round(v) : null;
    var s = String(v).replace(/[\s\u00a0\u3000]/g, '');
    if (!s) return null;
    if (/^(n\/?a|na|none|nil|-|—|–|·|\.)$/i.test(s)) return null;
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/[₩￦원,\s]/g, '');
    if (s === '') return null;
    if (s.charAt(0) === '-') { neg = !neg; s = s.slice(1); }
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    var n = Math.round(parseFloat(s));
    return neg ? -n : n;
  }

  /* 날짜 → 'YYYY-MM-DD' | null  (Date, 엑셀 serial, 2026-04-01, 2026.4.1, 20260401, 2026년 4월 1일) */
  function toDateStr(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) {
      return v.getFullYear() + '-' + pad2(v.getMonth() + 1) + '-' + pad2(v.getDate());
    }
    if (typeof v === 'number' && v > 20000 && v < 80000) {
      var ms = Math.round((v - 25569) * 86400 * 1000);
      var d = new Date(ms);
      return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
    }
    var s = String(v).trim();
    if (!s) return null;
    var m = /^(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})/.exec(s);
    if (m) return m[1] + '-' + pad2(+m[2]) + '-' + pad2(+m[3]);
    m = /^(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일?/.exec(s);
    if (m) return m[1] + '-' + pad2(+m[2]) + '-' + pad2(+m[3]);
    m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    return null;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /* 귀속월 → 'YYYY-MM' | null  (2026-04, 202604, 2026.04, 2026년 4월, 2026-04-25, Date, 엑셀 serial) */
  function toMonth(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) return v.getFullYear() + '-' + pad2(v.getMonth() + 1);
    if (typeof v === 'number') {
      if (v > 20000 && v < 80000) {
        var d = new Date(Math.round((v - 25569) * 86400 * 1000));
        return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1);
      }
      var n = Math.round(v);
      if (n >= 190001 && n <= 220012) return String(Math.floor(n / 100)) + '-' + pad2(n % 100);
      return null;
    }
    var s = String(v).trim();
    if (!s) return null;
    var m = /^(\d{4})[-.\/]?(1[0-2]|0?[1-9])(?:[-.\/]?\d{1,2})?$/.exec(s.replace(/\s/g, ''));
    if (m) return m[1] + '-' + pad2(+m[2]);
    m = /^(\d{4})년\s*(0?[1-9]|1[0-2])월/.exec(s);
    if (m) return m[1] + '-' + pad2(+m[2]);
    return null;
  }

  /* ───────────────────────────── 요율표 ───────────────────────────── */
  /**
   * ratesFor('2026-04') →
   *  pensionBp(전체 bp) · healthBp(전체 bp) · ltcNum/ltcDen(건강보험료 근로자분에 곱하는 비율)
   *  employBp(근로자 bp) · pensionFloor/pensionCap · capSource · flags(pending 등)
   */
  function ratesFor(month) {
    if (!isMonth(month)) throw new Error('ratesFor: bad month ' + month);
    var y = +month.slice(0, 4), m = +month.slice(5, 7);
    var idx = y * 12 + (m - 1);
    var r = { month: month, year: y, monthNo: m };

    // 국민연금: 2025년까지 9.0%, 2026년 9.5%부터 매년 +0.5%p → 2033년 13.0% (국민연금법 개정, 2026.1.1 시행)
    var pensionPct = y <= 2025 ? 9.0 : Math.min(13.0, 9.0 + 0.5 * (y - 2025));
    r.pensionBp = Math.round(pensionPct * 100);

    // 건강보험: 2025년 7.09% · 2026년 7.19% · 2027년 7.19%(동결, 건정심 2026.9.8)
    r.healthBp = y <= 2025 ? 709 : 719;

    // 장기요양 (소득 대비 요율 / 건강보험료 대비 비율)
    if (idx < 2026 * 12) {
      r.ltcPct = 0.9182; r.ltcNum = 9182; r.ltcDen = 70900; r.ltcRatioLabel = '12.95%';
    } else if (idx < 2026 * 12 + 10) { // 2026-01 ~ 2026-10: 0.9448/7.19 그대로
      r.ltcPct = 0.9448; r.ltcNum = 9448; r.ltcDen = 71900; r.ltcRatioLabel = '13.14%';
    } else if (idx < 2027 * 12) { // 2026-11 ~ 2026-12: 소수점 다섯째 자리 반올림 0.1314 (2026.11.27 시행)
      r.ltcPct = 0.9448; r.ltcNum = 1314; r.ltcDen = 10000; r.ltcRatioLabel = '13.14%(0.1314)';
    } else { // 2027: 0.9994% → 13.90% (노인장기요양보험법 시행령 제4조, 대통령령 제37003호, 2026.12.29 공포 · 2027.1.1 시행)
      r.ltcPct = 0.9994; r.ltcNum = 1390; r.ltcDen = 10000; r.ltcRatioLabel = '13.90%';
    }

    // 고용보험 근로자 부담: 실업급여 보험료율의 1/2(법 제13조②).
    // 2022.7~2026: 실업급여 1.8% → 근로자 0.9%. 2027.1.1 시행 대통령령 제37053호(제12조①2: 1천분의 20)부터 2.0% → 근로자 1.0%.
    r.employBp = y >= 2027 ? 100 : 90;

    // 국민연금 기준소득월액 상·하한 (매년 7월 고시, 1년 적용)
    if (idx < 2024 * 12 + 6) { r.pensionFloor = 370000; r.pensionCap = 5900000; r.capSource = '2023.7~2024.6'; }
    else if (idx < 2025 * 12 + 6) { r.pensionFloor = 390000; r.pensionCap = 6170000; r.capSource = '2024.7~2025.6'; }
    else if (idx < 2026 * 12 + 6) { r.pensionFloor = 400000; r.pensionCap = 6370000; r.capSource = '2025.7~2026.6'; }
    else if (idx < 2027 * 12 + 6) { r.pensionFloor = 410000; r.pensionCap = 6590000; r.capSource = '2026.7~2027.6'; }
    else { r.pensionFloor = 410000; r.pensionCap = 6590000; r.capSource = '2027.7~ 미고시(2026.7 값 준용)'; r.capAssumed = true; }

    if (y >= 2028) r.futureAssumed = true;
    return r;
  }

  /* ───────────────────────────── 기대 보험료 (근로자 부담분) ───────────────────────────── */
  function pensionBaseClamp(baseWon, r) {
    return Math.min(r.pensionCap, Math.max(r.pensionFloor, floor1000(baseWon)));
  }
  function pensionRawFromBase(baseWon, r) { return floor10(baseWon * r.pensionBp / 20000); }
  function pensionFromBase(baseWon, r) {
    return floor10(pensionBaseClamp(baseWon, r) * r.pensionBp / 20000);
  }
  function healthFromBase(baseWon, r) {
    return floor10(baseWon * r.healthBp / 20000);
  }
  function ltcFromHealth(healthEmp, r) {
    return floor10(healthEmp * r.ltcNum / r.ltcDen);
  }
  function employFromBase(baseWon, r) {
    return floor10(baseWon * r.employBp / 10000);
  }
  /** 보수월액(또는 기준소득월액)으로 그 달의 근로자 부담 기대액을 계산한다. */
  function expectedFor(ins, baseWon, r) {
    if (baseWon == null || !isFinite(baseWon) || baseWon <= 0) return null;
    if (ins === 'pension') return pensionFromBase(baseWon, r);
    if (ins === 'health') return healthFromBase(baseWon, r);
    if (ins === 'ltc') return ltcFromHealth(healthFromBase(baseWon, r), r);
    if (ins === 'employ') return employFromBase(baseWon, r);
    return null;
  }

  /** 고지서 금액(근로자부담분 또는 노사 합계)을 근로자 부담분으로 환산.
   *  empBp = 그 달의 고용보험 근로자 부담 bp(2026년 90, 2027년부터 100). 생략 시 2026년 값 90. */
  function noticeToEmployee(ins, raw, basis, stabBp, empBp) {
    if (raw == null) return null;
    if (basis === 'employee') return Math.round(raw);
    if (ins === 'employ') {
      // 총액 = 근로자 e + 사업주(e + 고용안정 s) → 근로자분 = 총액 × e / (2e + s)
      var e = empBp || 90;
      return floor10(raw * e / (2 * e + (stabBp || 25)));
    }
    return floor10(raw / 2); // 국민연금·건강·장기요양: 노사 50:50
  }
  /* ───────────────────────────── 원인 코드 메타 ───────────────────────────── */
  var CAUSES = {
    MATCH: { label: '일치', tone: 'ok' },
    ROUNDING: { label: '원단위 절사 허용(10원 이내)', tone: 'ok' },
    BURDEN_MIXUP: { label: '부담 구분 혼동 — 고지액이 노사 합계', tone: 'bad' },
    BURDEN_MIXUP_NOTICE: { label: '부담 구분 혼동 — 급여대장이 총액 공제', tone: 'bad' },
    RATE_CHANGE: { label: '요율 개정 미반영 — 급여대장이 이전 요율', tone: 'bad' },
    RATE_CHANGE_NOTICE: { label: '요율 개정 미반영 — 고지서가 이전 요율', tone: 'bad' },
    PENSION_CAP: { label: '국민연금 기준소득월액 상한 도달', tone: 'bad' },
    PENSION_FLOOR: { label: '국민연금 기준소득월액 하한 도달', tone: 'bad' },
    ANNUAL_SETTLE: { label: '4월 건강보험 연말정산 정산분 포함', tone: 'warn' },
    ANNUAL_SETTLE_APRIL: { label: '4월 연말정산 정산분 추정', tone: 'warn' },
    RETRO_SETTLE: { label: '소급 정산분 포함', tone: 'warn' },
    RETRO_MULTI: { label: '소급 고지(월분 누적) 추정', tone: 'warn' },
    BASE_CHANGE: { label: '보수월액 변경 미반영', tone: 'bad' },
    EXEMPTION: { label: '감면·납부유예(감면사유 코드)', tone: 'warn' },
    LEAVE_DEFERRAL: { label: '휴직·무급 등 납부유예 추정', tone: 'warn' },
    EXEMPTION_OR_LATE: { label: '고지 0 — 면제·상실 후 공제', tone: 'warn' },
    NEW_HIRE_NOTICE: { label: '신규 입사 — 고지서만(급여 미반영)', tone: 'warn' },
    TERMINATED_NOTICE: { label: '퇴사자 정산분 — 고지서만', tone: 'warn' },
    NOTICE_ONLY: { label: '고지서 단독 — 급여대장 누락·취득 지연', tone: 'warn' },
    PAYROLL_ONLY: { label: '급여대장 단독 — 취득신고 지연·예외', tone: 'warn' },
    UNKNOWN: { label: '원인 불명 — 원본 확인', tone: 'warn' }
  };

  /* 감면사유 코드 (국민건강보험 EDI 개인별 고지 산출내역서) */
  var REASON_CODES = {
    '01': '장기요양감면', '02': '장기요양감면', '11': '국외근무(전액면제)', '12': '국외근무(반액면제)',
    '21': '군입대', '22': '상근예비역(현역입대)', '24': '상근예비역소집', '31': '시설수용(교도소)',
    '32': '시설수용(기타)', '38': '보수없는대표자', '41': '도서벽지(사업장)', '42': '도서벽지(거주지)',
    '43': '도서벽지(파견지)', '81': '휴직', '84': '보험료유예', '85': '조정특례면제',
    '98': '감면해제(도서벽지)', '99': '감면해제'
  };
  function reasonLabel(code) {
    if (code == null) return null;
    var s = String(code).trim();
    if (!s) return null;
    if (/^\d$/.test(s)) s = '0' + s;
    return REASON_CODES[s] || ('감면사유 ' + s);
  }

  /* ───────────────────────────── 대사 엔진 ───────────────────────────── */
  function normKeyPart(s) { return String(s == null ? '' : s).replace(/[\s\u00a0\u3000]/g, '').toUpperCase(); }

  function rowKey(row, seen) {
    var k = row.id ? ('ID:' + normKeyPart(row.id)) : ('NM:' + normKeyPart(row.name));
    if (!row.id && !row.name) k = 'ROW:' + (seen.n = (seen.n || 0) + 1);
    if (seen.map[k]) { seen.map[k] += 1; k = k + '#' + seen.map[k]; }
    else seen.map[k] = 1;
    return k;
  }

  function detectBasis(noticeRows, payrollRows, hasN, hasP) {
    // 국민연금·건강·장기요양에서 매칭된 쌍의 합계 비율을 본다 (총액/근로자분 ≈ 2 vs 1)
    function kOf(r) { return r.key || (r.id ? ('ID:' + normKeyPart(r.id)) : ('NM:' + normKeyPart(r.name))); }
    var mapN = {}, mapP = {};
    (noticeRows || []).forEach(function (r) { var k = kOf(r); if (r && !mapN[k]) mapN[k] = r; });
    (payrollRows || []).forEach(function (r) { var k = kOf(r); if (r && !mapP[k]) mapP[k] = r; });
    var sumN = 0, sumP = 0, pairs = 0;
    Object.keys(mapN).forEach(function (k) {
      var n = mapN[k], p = mapP[k];
      if (!p) return;
      ['pension', 'health', 'ltc'].forEach(function (ins) {
        if (!hasN[ins] || !hasP[ins]) return;
        var a = n[ins], b = p[ins];
        if (a > 0 && b > 0) { sumN += a; sumP += b; pairs++; }
      });
    });
    if (pairs === 0 && hasP.employ && hasN.employ) {
      Object.keys(mapN).forEach(function (k) {
        var n = mapN[k], p = mapP[k];
        if (p && n.employ > 0 && p.employ > 0) { sumN += n.employ; sumP += p.employ; pairs++; }
      });
    }
    if (pairs === 0 || sumP === 0) return { basis: 'total', ratio: null, pairs: 0, note: '대조할 공통 행이 없어 고지서 표준(노사 합계)으로 가정' };
    var ratio = sumN / sumP;
    var basis;
    if (ratio >= 0.85 && ratio <= 1.15) basis = 'employee';
    else if (ratio >= 1.6 && ratio <= 2.7) basis = 'total';
    else basis = Math.abs(ratio - 2) <= Math.abs(ratio - 1) ? 'total' : 'employee';
    return { basis: basis, ratio: Math.round(ratio * 1000) / 1000, pairs: pairs, note: null };
  }

  function monthEnd(month) {
    var y = +month.slice(0, 4), m = +month.slice(5, 7);
    var d = new Date(Date.UTC(y, m, 0));
    return y + '-' + pad2(m) + '-' + pad2(d.getUTCDate());
  }

  /**
   * reconcile(noticeRows, payrollRows, opts)
   *  opts: { month:'YYYY-MM', basis:'auto'|'employee'|'total', stabBp:25|45|65|85, noticeHasIns, payrollHasIns }
   * noticeRows: {id,name,month,pension,health,ltc,employ,pensionBase,healthBase,healthAnnualSettle,ltcAnnualSettle,
   *              healthSettle,ltcSettle,pensionSettle,employSettle,acqDate,lossDate,reasonCode}
   * payrollRows: {id,name,month,pension,health,ltc,employ,pensionBase,taxablePay}
   */
  function reconcile(noticeRows, payrollRows, opts) {
    opts = opts || {};
    var month = opts.month;
    if (!isMonth(month)) throw new Error('reconcile: opts.month 필요 (YYYY-MM)');
    var r = ratesFor(month);
    var rateCandidates = [];
    [addMonths(month, -1), addMonths(month, -12)].forEach(function (m) {
      if (rateCandidates.some(function (c) { return c.month === m; })) return;
      var rr = ratesFor(m);
      var same = rr.pensionBp === r.pensionBp && rr.healthBp === r.healthBp && rr.ltcNum * r.ltcDen === r.ltcNum * rr.ltcDen && rr.employBp === r.employBp;
      if (!same) rateCandidates.push(rr);
    });
    var stabBp = opts.stabBp || 25;

    var warnings = [];
    var hasN = {}, hasP = {};
    INS.forEach(function (ins) {
      hasN[ins] = opts.noticeHasIns ? !!opts.noticeHasIns[ins] : true;
      hasP[ins] = opts.payrollHasIns ? !!opts.payrollHasIns[ins] : true;
    });

    // 해당 월만 남긴다 (귀속월 셀이 비어 있으면 대상 월로 본다)
    function inMonth(row) { return !row.month || row.month === month; }
    var nRows = (noticeRows || []).filter(function (r) { return r && inMonth(r); });
    var pRows = (payrollRows || []).filter(function (r) { return r && inMonth(r); });

    var seenN = { map: {} }, seenP = { map: {} };
    nRows.forEach(function (row) { row.key = rowKey(row, seenN); });
    pRows.forEach(function (row) { row.key = rowKey(row, seenP); });
    var nMap = {}, pMap = {}, order = [];
    nRows.forEach(function (row) {
      var k = row.key;
      var copy = {}; for (var f in row) copy[f] = row[f];
      copy.key = k;
      if (!nMap[k]) { nMap[k] = copy; order.push(k); } else { nMap[k] = copy; }
    });
    pRows.forEach(function (row) {
      var k = row.key;
      var copy = {}; for (var f in row) copy[f] = row[f];
      copy.key = k;
      if (!pMap[k]) { if (!nMap[k]) order.push(k); pMap[k] = copy; } else { pMap[k] = copy; }
    });

    // 동명이인 경고 (사번 없이 이름만으로 매칭했는데 이름이 겹치는 경우)
    function dupNameWarning(rows, tag) {
      var cnt = {};
      rows.forEach(function (row) { if (!row.id && row.name) { var n = normKeyPart(row.name); cnt[n] = (cnt[n] || 0) + 1; } });
      Object.keys(cnt).forEach(function (n) { if (cnt[n] > 1) warnings.push(tag + ': 동명이인 "' + n + '" ' + cnt[n] + '건 — 사번 컬럼으로 구분하세요'); });
    }
    dupNameWarning(nRows, '고지서');
    dupNameWarning(pRows, '급여대장');

    // 부담 구분 결정
    var basisReq = opts.basis || 'auto';
    var det = detectBasis(nRows, pRows, hasN, hasP);
    var basis = basisReq === 'auto' ? det.basis : basisReq;

    // 보험별 고지액(근로자분 환산)
    function nAmt(n, ins) {
      if (!n) return null;
      var raw = n[ins];
      if (raw == null) return null;
      return noticeToEmployee(ins, raw, basis, stabBp, r.employBp);
    }

    var activeIns = INS.filter(function (ins) { return hasN[ins] && hasP[ins]; });
    if (!activeIns.length) {
      // 공통 보험이 없으면 양쪽에 있는 보험이라도 각자 단독으로 표시
      activeIns = INS.filter(function (ins) { return hasN[ins] || hasP[ins]; });
      warnings.push('두 파일에서 공통으로 인식된 보험 항목이 없어 단독 행만 분류합니다. 컬럼 매핑을 확인하세요.');
    }

    /* 보수월액/기준소득월액 대리값: 급여대장에 기준소득월액·보수월액이 없으면 과세급여를 대리값으로 쓴다. */
    function baseNotice(n, ins) {
      if (!n) return null;
      if (ins === 'pension') return n.pensionBase != null ? n.pensionBase : null;
      return n.healthBase != null ? n.healthBase : null; // health·ltc·employ
    }
    function basePayroll(p, ins) {
      if (!p) return null;
      if (ins === 'pension') return p.pensionBase != null ? p.pensionBase : (p.taxablePay != null ? p.taxablePay : null);
      return p.taxablePay != null ? p.taxablePay : (p.healthBase != null ? p.healthBase : null);
    }
    function baseNote(ins) { return ins === 'pension' ? '기준소득월액' : '보수월액'; }

    /* ── 한 셀 진단 ── */
    function diagnoseCell(n, p, ins) {
      var hasNoticeAmt = !!(n && n[ins] != null);
      var hasPayrollAmt = !!(p && p[ins] != null);
      var N = hasNoticeAmt ? nAmt(n, ins) : null;
      var P = hasPayrollAmt ? Math.round(p[ins]) : null;
      var tag = INS_LABEL[ins];
      var cell = { ins: ins, tag: tag, notice: N, payroll: P, diff: null, status: null, cause: null, confidence: null, evidence: '', action: '' };

      /* 고지서 단독 */
      if (hasNoticeAmt && !hasPayrollAmt) {
        cell.diff = N;
        cell.status = 'notice_only';
        var acq = n.acqDate ? toDateStr(n.acqDate) : null;
        var loss = n.lossDate ? toDateStr(n.lossDate) : null;
        var mEnd = monthEnd(month);
        var rl = reasonLabel(n.reasonCode);
        if (acq && acq.slice(0, 7) >= month && acq.slice(0, 7) <= addMonths(month, 1)) {
          cell.cause = 'NEW_HIRE_NOTICE'; cell.confidence = 'high';
          cell.evidence = '취득일 ' + acq + ' — 이번 달 고지서에만 있음(급여대장 미반영).';
          cell.action = '취득신고 반영·다음 급여부터 공제 시작 확인';
        } else if (loss && loss <= mEnd) {
          cell.cause = 'TERMINATED_NOTICE'; cell.confidence = 'high';
          cell.evidence = '상실일 ' + loss + ' — 마지막 달 고지가 급여대장에서 빠짐.';
          cell.action = '상실 신고·퇴사 정산분 공제 여부 확인';
        } else if (rl) {
          cell.cause = 'EXEMPTION'; cell.confidence = 'medium';
          cell.evidence = '감면사유 ' + n.reasonCode + ' ' + rl + ' — 급여대장 공제 없음.';
          cell.action = '납부유예·감면 대상 여부 확인 (공단 문의)';
        } else if (p) {
          cell.cause = 'NOTICE_ONLY'; cell.confidence = 'medium';
          cell.evidence = '급여대장에는 ' + tag + ' 공제가 0원인데 고지서에 ' + won(N) + '.';
          cell.action = '휴직·무급·납부유예 여부 확인, 아니면 급여대장 공제 누락';
        } else {
          cell.cause = 'NOTICE_ONLY'; cell.confidence = 'low';
          cell.evidence = '급여대장에 이 사람이 없는데 고지서에 ' + won(N) + '.';
          cell.action = '급여대장 누락·취득신고 시점 확인';
        }
        return finish(cell);
      }

      /* 급여대장 단독 */
      if (!hasNoticeAmt && hasPayrollAmt) {
        cell.diff = -P;
        cell.status = 'payroll_only';
        cell.cause = 'PAYROLL_ONLY'; cell.confidence = 'medium';
        cell.evidence = '급여대장 공제 ' + won(P) + ' — 고지서에 이 사람이 없음.';
        cell.action = '취득신고 지연(건강 14일·연금·고용 익월 15일)·상실 미신고·주 15시간 미만(일용) 예외 확인';
        return finish(cell);
      }

      /* 둘 다 없음 */
      if (!hasNoticeAmt && !hasPayrollAmt) {
        cell.status = 'none';
        cell.cause = 'MATCH'; cell.confidence = 'high'; cell.evidence = '양쪽 모두 금액 없음.';
        cell.action = '조정 불필요';
        return cell;
      }

      var D = N - P;
      cell.diff = D;

      if (D === 0) {
        cell.status = 'match'; cell.cause = 'MATCH'; cell.confidence = 'high';
        cell.evidence = '고지액 = 급여대장 공제액 ' + won(N) + '.';
        cell.action = '조정 불필요';
        return finish(cell);
      }
      if (Math.abs(D) <= TOL) {
        cell.status = 'rounding'; cell.cause = 'ROUNDING'; cell.confidence = 'high';
        cell.evidence = '차액 ' + comma(D) + '원 — 10원 미만 절사(또는 장기요양 비율 반올림) 허용 범위.';
        cell.action = '조정 불필요 (10원 절사 허용)';
        return finish(cell);
      }

      /* ── 여기부터 |차액| > 10 ── */
      cell.status = 'diff';
      var bN = baseNotice(n, ins);
      var bP = basePayroll(p, ins);
      var expN = expectedFor(ins, bN, r);
      var expP = expectedFor(ins, bP, r);
      var near = function (a, b, tol) { return a != null && b != null && Math.abs(a - b) <= (tol == null ? TOL : tol); };

      /* R1 부담 구분 혼동 (금액이 너무 작으면 우연한 ×2 일치를 피하려 최소 1,000원 이상만) */
      if (ins !== 'employ' && P >= 1000 && Math.abs(N - 2 * P) <= 20) {
        cell.cause = 'BURDEN_MIXUP'; cell.confidence = 'high';
        cell.evidence = '고지액 ' + won(N) + ' ≈ 급여대장 공제 ' + won(P) + ' × 2 — 고지액이 노사 합계로 기재됨. 근로자분은 ' + won(floor10(N / 2)) + '.';
        cell.action = '고지서 금액을 근로자 부담분으로 환산(부담 구분 설정: 노사 합계)';
        return finish(cell);
      }
      var eBpMix = r.employBp;
      if (ins === 'employ' && P >= 1000 && Math.abs(N - P * (2 * eBpMix + stabBp) / eBpMix) <= 30) {
        cell.cause = 'BURDEN_MIXUP'; cell.confidence = 'high';
        cell.evidence = '고지액 ' + won(N) + ' 이 사업주 부담(고용안정 ' + (stabBp / 100) + '%) 포함 총액과 일치 — 근로자분은 ' + won(floor10(N * eBpMix / (2 * eBpMix + stabBp))) + '.';
        cell.action = '고지서 금액을 근로자 부담분(' + (eBpMix / 100) + '%)으로 환산(부담 구분·사업장 규모 확인)';
        return finish(cell);
      }
      if (ins !== 'employ' && N >= 1000 && Math.abs(P - 2 * N) <= 20) {
        cell.cause = 'BURDEN_MIXUP_NOTICE'; cell.confidence = 'high';
        cell.evidence = '급여대장 공제 ' + won(P) + ' ≈ 고지액 ' + won(N) + ' × 2 — 급여대장이 노사 합계를 공제한 것으로 보임.';
        cell.action = '급여대장 공제액을 ' + won(N) + '(근로자분)으로 수정, 과다 공제분 상계';
        return finish(cell);
      }

      /* R2 요율 개정 미반영 (직전 달·전년 동월 요율과 비교) */
      if (bP != null) {
        for (var ci = 0; ci < rateCandidates.length; ci++) {
          var prevR = rateCandidates[ci];
          var prevExpP = expectedFor(ins, bP, prevR);
          var curExpP = expectedFor(ins, bP, r);
          if (prevExpP == null || curExpP == null || prevExpP === curExpP) continue;
          if (near(P, prevExpP) && near(N, curExpP)) {
            cell.cause = 'RATE_CHANGE'; cell.confidence = 'high';
            cell.evidence = baseNote(ins) + ' ' + won(bP) + ' 기준 — ' + prevR.month + ' 요율 기대액 ' + won(prevExpP) + '로 공제, 이번 달 요율 기대액 ' + won(curExpP) + '.';
            cell.action = '급여대장 ' + tag + ' 공제를 ' + won(N) + '으로 수정(요율 개정 반영)';
            return finish(cell);
          }
          if (near(P, curExpP) && near(N, prevExpP)) {
            cell.cause = 'RATE_CHANGE_NOTICE'; cell.confidence = 'medium';
            cell.evidence = baseNote(ins) + ' ' + won(bP) + ' 기준 — 고지서 ' + won(N) + '는 ' + prevR.month + ' 요율 기대액과 일치, 이번 달 요율 기대액은 ' + won(curExpP) + '.';
            cell.action = '공단 고지 산출내역 확인 (요율·기준 변경 시점)';
            return finish(cell);
          }
        }
      }

      /* R3 국민연금 상한 */
      if (ins === 'pension') {
        var expCap = pensionFromBase(r.pensionCap, r);
        if (near(N, expCap) && P > N + TOL) {
          var isFromBase = bP != null && bP > r.pensionCap && near(P, pensionRawFromBase(bP, r));
          if (isFromBase || expP == null || near(P, expCap) === false) {
            cell.cause = 'PENSION_CAP'; cell.confidence = 'high';
            cell.evidence = '기준소득월액 상한 ' + won(r.pensionCap) + ' (' + r.capSource + ') — 상한 기준 근로자분 ' + won(expCap) + ', 급여대장 공제 ' + won(P) + (isFromBase ? ' 은 상한을 적용하지 않은 ' + won(bP) + ' 기준(' + won(pensionRawFromBase(bP, r)) + ')과 일치.' : ' (상한 초과 보수 기준 추정).');
            cell.action = '급여대장 국민연금 공제를 ' + won(expCap) + '으로 수정, 과다 공제 ' + won(P - N) + ' 상계';
            return finish(cell);
          }
        }

        /* R4 국민연금 하한 */
        var expFloor = pensionFromBase(r.pensionFloor, r);
        if (near(N, expFloor) && bP != null && bP < r.pensionFloor && near(P, pensionRawFromBase(bP, r))) {
          cell.cause = 'PENSION_FLOOR'; cell.confidence = 'high';
          cell.evidence = '기준소득월액 하한 ' + won(r.pensionFloor) + ' (' + r.capSource + ') — 급여 기준 ' + won(bP) + '은 하한 미만(' + won(pensionRawFromBase(bP, r)) + '으로 공제), 하한 기준 근로자분 ' + won(expFloor) + '.';
          cell.action = '급여대장 공제를 ' + won(expFloor) + '으로 수정(차액 ' + comma(N - P) + '원)';
          return finish(cell);
        }
      }

      /* R5 정산 · 연말정산 (명시 컬럼 우선) */
      if (ins === 'health' || ins === 'ltc') {
        var settleRaw = ins === 'health' ? n.healthAnnualSettle : n.ltcAnnualSettle;
        var settleEmp = settleRaw != null ? noticeToEmployee(ins, settleRaw, basis, stabBp, r.employBp) : 0;
        if (settleEmp > 0 && Math.abs(N - settleEmp - P) <= TOL) {
          cell.cause = 'ANNUAL_SETTLE'; cell.confidence = 'high';
          cell.evidence = '연말정산 정산분(근로자분) ' + won(settleEmp) + ' 포함 — 정산분 제외 시 ' + won(N - settleEmp) + ' = 급여대장 공제.';
          cell.action = (D > 0 ? '이번 달은 정상 반영 — 다음 달부터 정산 제외 ' + won(P) + '원으로 공제' : '정산분 방향 확인');
          return finish(cell);
        }
        var retroRaw = ins === 'health' ? n.healthSettle : n.ltcSettle;
        var retroEmp = retroRaw != null ? noticeToEmployee(ins, retroRaw, basis, stabBp, r.employBp) : 0;
        if (retroEmp > 0 && Math.abs(N - retroEmp - P) <= TOL) {
          cell.cause = 'RETRO_SETTLE'; cell.confidence = 'high';
          cell.evidence = '소급 정산분(근로자분) ' + won(retroEmp) + ' 포함 — 정산분 제외 시 ' + won(N - retroEmp) + ' = 급여대장 공제.';
          cell.action = '소급 정산분은 이번 달 추가 공제(' + won(retroEmp) + '), 다음 달부터 정상 공제';
          return finish(cell);
        }
        if (month.slice(5, 7) === '04' && bN != null && N > P + TOL) {
          var stdN = expectedFor(ins, bN, r);
          if (near(P, stdN) && near(N, stdN) === false) {
            cell.cause = 'ANNUAL_SETTLE_APRIL'; cell.confidence = 'medium';
            cell.evidence = '4월 고지 — ' + baseNote(ins) + ' ' + won(bN) + ' 기준 표준 기대액 ' + won(stdN) + ' = 급여대장 공제, 고지액 차액 ' + won(D) + '.';
            cell.action = '4월 건강보험 연말정산 정산분 여부 확인 후 추가 공제';
            return finish(cell);
          }
        }
      }
      if (ins === 'pension' || ins === 'employ') {
        var rsRaw = ins === 'pension' ? n.pensionSettle : n.employSettle;
        if (rsRaw != null) {
          var rsEmp = noticeToEmployee(ins, rsRaw, basis, stabBp, r.employBp);
          if (rsEmp > 0 && Math.abs(N - rsEmp - P) <= TOL) {
            cell.cause = 'RETRO_SETTLE'; cell.confidence = 'high';
            cell.evidence = '소급 정산분(근로자분) ' + won(rsEmp) + ' 포함 — 정산분 제외 시 ' + won(N - rsEmp) + ' = 급여대장 공제.';
            cell.action = '소급 정산분 ' + won(rsEmp) + ' 이번 달 반영, 다음 달부터 정상 공제';
            return finish(cell);
          }
        }
      }

      /* R7 보수월액(기준소득월액) 변경 미반영 */
      if (bN != null && bP != null && bN !== bP && near(N, expN) && near(P, expP)) {
        cell.cause = 'BASE_CHANGE'; cell.confidence = 'high';
        cell.evidence = baseNote(ins) + ' 고지 ' + won(bN) + ' vs 급여대장 ' + won(bP) + ' (차 ' + comma(bN - bP) + '원) — 각각 기대액 ' + won(expN) + ' / ' + won(expP) + '.';
        if (D > 0) cell.action = '급여대장 ' + baseNote(ins) + '을 ' + won(bN) + '으로 갱신, ' + won(D) + ' 추가 공제(소급분 별도 확인)';
        else cell.action = '급여대장 ' + baseNote(ins) + '을 ' + won(bN) + '으로 갱신, 과다 공제 ' + won(-D) + ' 환급·상계';
        return finish(cell);
      }
      /* R6b 소급 N개월분 (같은 기준에서 급여대장 공제가 기대액과 일치하고 고지가 그 배수) */
      if (P > 0 && near(P, expP) && D > TOL && (bN == null || bP == null || bN === bP)) {
        var k = D / P;
        if (k >= 0.98 && k <= 6.02 && Math.abs(k - Math.round(k)) <= (TOL / P)) {
          cell.cause = 'RETRO_MULTI'; cell.confidence = 'medium';
          cell.evidence = '고지액 ' + won(N) + ' ≈ 급여대장 공제 ' + won(P) + ' × ' + Math.round(k) + '개월분 (차 ' + won(D) + ').';
          cell.action = Math.round(k) + '개월분 소급 고지 여부 확인 후 이번 달 추가 공제 검토';
          return finish(cell);
        }
      }

      /* R8 휴직·납부유예·면제 */
      if (P === 0 && N > TOL) {
        var rl2 = reasonLabel(n.reasonCode);
        if (rl2) {
          cell.cause = 'EXEMPTION'; cell.confidence = 'high';
          cell.evidence = '감면사유 ' + n.reasonCode + ' ' + rl2 + ' — 고지 ' + won(N) + ', 급여대장 공제 0원.';
          cell.action = '납부유예·감면 대상 여부 확인 (공단 문의)';
        } else {
          cell.cause = 'LEAVE_DEFERRAL'; cell.confidence = 'medium';
          cell.evidence = '고지 ' + won(N) + ' — 급여대장 공제 0원(휴직·무급·육아휴직 납부유예 또는 감면 가능).';
          cell.action = '휴직·무급 여부와 납부유예·감면 신청 확인';
        }
        return finish(cell);
      }
      if (N === 0 && P > TOL) {
        var rl3 = reasonLabel(n.reasonCode);
        cell.cause = 'EXEMPTION_OR_LATE'; cell.confidence = 'medium';
        cell.evidence = '고지 0원' + (rl3 ? ' (감면사유 ' + n.reasonCode + ' ' + rl3 + ')' : '') + ' — 급여대장 공제 ' + won(P) + '.';
        cell.action = '면제·감면 통지 또는 상실 후 공제 여부 확인';
        return finish(cell);
      }

      /* R9 원인 불명 */
      cell.cause = 'UNKNOWN'; cell.confidence = 'low';
      cell.evidence = '고지 ' + won(N) + ' vs 급여대장 ' + won(P) + ' (차 ' + comma(D) + '원)' +
        (bN != null ? ' · 고지 ' + baseNote(ins) + ' ' + won(bN) + (expN != null ? ' 기대 ' + won(expN) : '') : '') +
        (bP != null ? ' · 급여 ' + baseNote(ins) + ' ' + won(bP) + (expP != null ? ' 기대 ' + won(expP) : '') : '') + '.';
      cell.action = '고지 산출내역·급여대장 원본 확인 (공단 1577-1000 문의)';
      return finish(cell);
    }

    function finish(cell) {
      var c = CAUSES[cell.cause] || CAUSES.UNKNOWN;
      cell.causeLabel = c.label;
      cell.tone = c.tone;
      return cell;
    }

    /* 직원별로 묶는다 */
    var employees = [];
    var summary = {
      employees: 0, matchedEmployees: 0, noticeOnly: 0, payrollOnly: 0,
      empStatus: { ok: 0, diff: 0, notice_only: 0, payroll_only: 0 },
      cells: { match: 0, rounding: 0, diff: 0, notice_only: 0, payroll_only: 0, none: 0 },
      byIns: {}, causes: [],
      totalNotice: 0, totalPayroll: 0, totalDiff: 0, totalAbsDiff: 0
    };
    INS.forEach(function (ins) { summary.byIns[ins] = { notice: 0, payroll: 0, diff: 0, absDiff: 0, match: 0, rounding: 0, diffCells: 0, noticeOnly: 0, payrollOnly: 0 }; });
    var causeMap = {};

    order.forEach(function (k) {
      var n = nMap[k] || null, p = pMap[k] || null;
      var emp = {
        key: k,
        id: (n && n.id) || (p && p.id) || '',
        name: (n && n.name) || (p && p.name) || '',
        cells: [],
        totalNotice: 0, totalPayroll: 0, totalDiff: 0,
        status: 'ok', primary: null,
        hasNotice: !!n, hasPayroll: !!p
      };
      activeIns.forEach(function (ins) {
        var cell = diagnoseCell(n, p, ins);
        if (cell.status === 'none') return;
        emp.cells.push(cell);
        if (cell.notice != null) { emp.totalNotice += cell.notice; summary.byIns[ins].notice += cell.notice; }
        if (cell.payroll != null) { emp.totalPayroll += cell.payroll; summary.byIns[ins].payroll += cell.payroll; }
        if (cell.diff != null) {
          emp.totalDiff += cell.diff;
          summary.byIns[ins].diff += cell.diff;
          summary.byIns[ins].absDiff += Math.abs(cell.diff);
          summary.totalDiff += cell.diff;
          summary.totalAbsDiff += Math.abs(cell.diff);
        }
        var c = CAUSES[cell.cause] || CAUSES.UNKNOWN;
        if (!causeMap[cell.cause]) causeMap[cell.cause] = { code: cell.cause, label: c.label, tone: c.tone, count: 0, diff: 0, absDiff: 0 };
        causeMap[cell.cause].count += 1;
        causeMap[cell.cause].diff += (cell.diff || 0);
        causeMap[cell.cause].absDiff += Math.abs(cell.diff || 0);
        if (cell.status === 'match') { summary.cells.match++; summary.byIns[ins].match++; }
        else if (cell.status === 'rounding') { summary.cells.rounding++; summary.byIns[ins].rounding++; }
        else if (cell.status === 'diff') { summary.cells.diff++; summary.byIns[ins].diffCells++; }
        else if (cell.status === 'notice_only') { summary.cells.notice_only++; summary.byIns[ins].noticeOnly++; }
        else if (cell.status === 'payroll_only') { summary.cells.payroll_only++; summary.byIns[ins].payrollOnly++; }
      });
      emp.totalNotice = emp.cells.reduce(function (s, c) { return s + (c.notice || 0); }, 0);
      emp.totalPayroll = emp.cells.reduce(function (s, c) { return s + (c.payroll || 0); }, 0);
      emp.totalDiff = emp.cells.reduce(function (s, c) { return s + (c.diff || 0); }, 0);

      /* 직원 상태: 불일치 > 고지서 단독/급여대장 단독 > 일치 */
      if (!emp.hasPayroll) emp.status = 'notice_only';
      else if (!emp.hasNotice) emp.status = 'payroll_only';
      else if (emp.cells.some(function (c) { return c.status === 'diff'; })) emp.status = 'diff';
      else if (emp.cells.some(function (c) { return c.status === 'notice_only'; })) emp.status = 'notice_only';
      else if (emp.cells.some(function (c) { return c.status === 'payroll_only'; })) emp.status = 'payroll_only';
      else emp.status = 'ok';

      /* 주원인: diff 셀 중 |차액| 최대, 없으면 첫 비일치 셀 */
      var prim = null;
      emp.cells.forEach(function (c) {
        if (!prim) { prim = c; return; }
        var s1 = (c.status === 'diff' ? 2 : (c.cause === 'MATCH' ? 0 : 1));
        var s0 = (prim.status === 'diff' ? 2 : (prim.cause === 'MATCH' ? 0 : 1));
        if (s1 > s0 || (s1 === s0 && Math.abs(c.diff || 0) > Math.abs(prim.diff || 0))) prim = c;
      });
      emp.primary = prim ? { cause: prim.cause, label: prim.causeLabel, tone: prim.tone, ins: prim.ins, diff: prim.diff, evidence: prim.evidence, action: prim.action } : null;

      summary.employees++;
      summary.empStatus[emp.status] = (summary.empStatus[emp.status] || 0) + 1;
      if (emp.hasNotice && emp.hasPayroll) summary.matchedEmployees++;
      if (!emp.hasPayroll) summary.noticeOnly++;
      if (!emp.hasNotice) summary.payrollOnly++;
      summary.totalNotice += emp.totalNotice;
      summary.totalPayroll += emp.totalPayroll;
      employees.push(emp);
    });

    summary.causes = Object.keys(causeMap).map(function (k) { return causeMap[k]; })
      .sort(function (a, b) { return (b.count - a.count) || (b.absDiff - a.absDiff) || (a.code < b.code ? -1 : 1); });

    return {
      version: VERSION,
      month: month,
      rates: r,
      basis: basis,
      basisRequested: basisReq,
      basisRatio: det.ratio,
      basisNote: det.note,
      basisPairs: det.pairs,
      stabBp: stabBp,
      activeIns: activeIns.slice(),
      noticeCount: nRows.length,
      payrollCount: pRows.length,
      employees: employees,
      summary: summary,
      warnings: warnings
    };
  }

  return {
    VERSION: VERSION,
    INS: INS,
    INS_LABEL: INS_LABEL,
    CAUSES: CAUSES,
    REASON_CODES: REASON_CODES,
    TOL: TOL,
    floor10: floor10,
    floor1000: floor1000,
    comma: comma,
    won: won,
    toWon: toWon,
    toDateStr: toDateStr,
    toMonth: toMonth,
    isMonth: isMonth,
    addMonths: addMonths,
    ratesFor: ratesFor,
    reasonLabel: reasonLabel,
    pensionBaseClamp: pensionBaseClamp,
    pensionFromBase: pensionFromBase,
    pensionRawFromBase: pensionRawFromBase,
    healthFromBase: healthFromBase,
    ltcFromHealth: ltcFromHealth,
    employFromBase: employFromBase,
    expectedFor: expectedFor,
    noticeToEmployee: noticeToEmployee,
    detectBasis: detectBasis,
    reconcile: reconcile
  };
});
