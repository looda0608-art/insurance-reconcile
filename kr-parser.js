/*!
 * LoodaKrParser — 4대보험 고지서 · 급여대장 한국어 컬럼 자동매핑 파서
 * 공용 금형 LoodaCensus(work/_shared/looda-census/census-parser.js)의 CSV 구분자 파서와
 * SheetJS 워크북 리더를 그대로 재사용한다. 민감 컬럼(주민등록번호 등)은 파싱 단계에서 버린다.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LoodaKrParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function C() {
    var c = root && root.LoodaCensus;
    if (!c) throw new Error('LoodaCensus가 로드되지 않았습니다');
    return c;
  }
  function toWon(v) {
    var R = root && root.LoodaReconcile;
    if (R) return R.toWon(v);
    // 엔진이 없는 테스트 환경용 최소 구현
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) ? Math.round(v) : null;
    var s = String(v).replace(/[\s₩￦원,]/g, '');
    if (!s || /^(n\/?a|na|-|—|–)$/i.test(s)) return null;
    if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
    return Math.round(parseFloat(s));
  }

  function normKo(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[\s\u00a0\u3000(){}\[\]<>·_\-./]/g, '')
      .replace(/[（）]/g, '');
  }
  function headerText(h) { return String(h == null ? '' : h).replace(/\s+/g, ' ').trim(); }

  /* 민감 컬럼: 파싱 즉시 폐기(메모리·브라우저 어디에도 보관하지 않음) */
  var SENSITIVE_WORDS = ['주민등록번호', '주민번호', '실명번호', '외국인등록번호', '생년월일', '여권번호', '운전면허',
    '주민', '주소', '거주지', '전화', '휴대', '핸드폰', '연락처', '이메일', '메일주소', '계좌번호', '계좌', '예금주',
    '카드번호', '성별', '국적', '체류자격', 'ci', 'di', '비밀번호'];
  function isSensitiveHeader(h) {
    var n = normKo(h);
    if (!n) return false;
    for (var i = 0; i < SENSITIVE_WORDS.length; i++) {
      var w = SENSITIVE_WORDS[i];
      if (w.length <= 2 && /^[a-z]+$/.test(w)) { if (n === w) return true; }
      else if (n.indexOf(w) >= 0) return true;
    }
    return false;
  }

  /* ── 필드 정의 ── */
  var NOTICE_FIELDS = [
    { key: 'id', label: '사번 / 직원번호', aliases: ['사번', '직원번호', '사원번호', '사번코드', '사원코드', '직원코드', '고유번호', 'empno', 'empid', 'employeeid', 'employeeno'] },
    { key: 'name', label: '성명', aliases: ['성명', '이름', '성명국문', '가입자성명', '가입자명', '근로자성명', '근로자명', '수급자성명', 'name', 'employeename'] },
    { key: 'month', label: '고지년월 / 귀속월', aliases: ['고지년월', '고지연월', '귀속월', '고지월', '기준년월', '귀속년월', '해당월', '정산월', '월', 'yearmonth'] },
    { key: 'pensionBase', label: '기준소득월액 (국민연금)', aliases: ['기준소득월액', '연금기준소득월액', '기준소득월액국민연금', '국민연금기준소득월액'] },
    { key: 'healthBase', label: '보수월액 (건강보험)', aliases: ['보수월액', '건강보험보수월액', '보수월액건강', '보수월액건강보험'] },
    { key: 'healthAnnualSettle', label: '건강보험 연말정산보험료', aliases: ['연말정산보험료', '건강연말정산보험료', '건강보험연말정산보험료', '연말정산보험료건강', '연말정산건강', '건강연말정산'] },
    { key: 'ltcAnnualSettle', label: '장기요양 연말정산보험료', aliases: ['요양연말정산보험료', '장기요양연말정산보험료', '연말정산보험료요양', '요양연말정산', '장기요양연말정산', '노인장기요양연말정산'] },
    { key: 'healthSettle', label: '건강보험 정산보험료', aliases: ['정산보험료', '건강정산보험료', '건강보험정산보험료', '정산보험료건강', '정산조정액건강', '건강정산'] },
    { key: 'ltcSettle', label: '장기요양 정산보험료', aliases: ['요양정산보험료', '장기요양정산보험료', '정산보험료요양', '요양정산'] },
    { key: 'pensionSettle', label: '국민연금 정산보험료', aliases: ['연금정산보험료', '국민연금정산보험료', '정산보험료연금'] },
    { key: 'employSettle', label: '고용보험 정산보험료', aliases: ['고용정산보험료', '고용보험정산보험료', '정산보험료고용'] },
    { key: 'pension', label: '국민연금 고지액', aliases: ['국민연금', '국민연금보험료', '연금보험료', '국민연금고지액', '국민연금고지보험료', '국민연금근로자부담금', '국민연금근로자', '국민연금근로자분', '연금', '연금근로자부담금'] },
    { key: 'health', label: '건강보험 고지액', aliases: ['건강보험', '건강보험료', '건강보험고지액', '건강보험고지보험료', '산출보험료', '고지보험료', '국민건강보험료', '국민건강보험', '건강보험근로자부담금', '건강보험근로자', '건강보험근로자분'] },
    { key: 'ltc', label: '장기요양 고지액', aliases: ['장기요양', '장기요양보험료', '노인장기요양보험료', '장기요양고지보험료', '장기요양근로자부담금', '장기요양근로자', '장기요양근로자분', '요양보험료', '요양고지보험료', '요양산출보험료', '요양', '요양근로자부담금'] },
    { key: 'employ', label: '고용보험 고지액', aliases: ['고용보험', '고용보험료', '고용보험고지액', '고용보험고지보험료', '고용보험근로자부담금', '고용보험근로자', '고용보험근로자분', '실업급여', '실업급여보험료'] },
    { key: 'acqDate', label: '취득일', aliases: ['취득일', '취득일자', '자격취득일', '자격취득일자', '입사일', '입사일자'] },
    { key: 'lossDate', label: '상실일', aliases: ['상실일', '상실일자', '자격상실일', '자격상실일자', '퇴사일', '퇴사일자'] },
    { key: 'reasonCode', label: '감면사유 코드', aliases: ['감면사유', '감면사유코드', '사유코드', '감면코드'] }
  ];

  var PAYROLL_FIELDS = [
    { key: 'id', label: '사번 / 직원번호', aliases: ['사번', '직원번호', '사원번호', '사번코드', '사원코드', '직원코드', '사원번호사번', 'empno', 'empid', 'employeeid', 'employeeno'] },
    { key: 'name', label: '성명', aliases: ['성명', '이름', '성명국문', '근로자성명', '근로자명', '사원명', '직원명', 'name', 'employeename'] },
    { key: 'month', label: '귀속월 / 급여월', aliases: ['귀속월', '급여월', '귀속년월', '급여귀속월', '지급월', '기준월', '귀속월분', '임금귀속월', '월', 'yearmonth'] },
    { key: 'pensionBase', label: '기준소득월액 (국민연금)', aliases: ['기준소득월액', '연금기준소득월액', '국민연금기준소득월액'] },
    { key: 'taxablePay', label: '과세급여 / 보수월액', aliases: ['과세급여', '과세대상급여', '과세소득', '과세임금', '보수월액', '보수총액', '월급여과세', '세전급여', '급여과세', '지급액과세', '과세급여액'] },
    { key: 'pension', label: '국민연금 공제액', aliases: ['국민연금', '국민연금공제', '국민연금공제액', '국민연금보험료', '국민연금근로자', '국민연금근로자부담', '국민연금근로자부담금', '연금', '연금공제', '연금공제액', '연금보험료', '공제국민연금'] },
    { key: 'health', label: '건강보험 공제액', aliases: ['건강보험', '건강보험료', '건강보험공제', '건강보험공제액', '건강보험료공제', '국민건강보험', '국민건강보험료', '건강보험근로자', '건강보험근로자부담', '건강보험근로자부담금', '공제건강보험', '건강보험료공제액'] },
    { key: 'ltc', label: '장기요양 공제액', aliases: ['장기요양', '장기요양보험료', '장기요양공제', '장기요양공제액', '장기요양보험료공제', '노인장기요양', '노인장기요양보험료', '장기요양근로자', '장기요양근로자부담금', '요양보험료', '요양공제', '공제장기요양'] },
    { key: 'employ', label: '고용보험 공제액', aliases: ['고용보험', '고용보험료', '고용보험공제', '고용보험공제액', '고용보험료공제', '고용보험근로자', '고용보험근로자부담금', '실업급여', '실업급여보험료', '공제고용보험'] },
    { key: 'payDate', label: '지급일', aliases: ['지급일', '지급일자', '급여지급일'] }
  ];

  /* 금액 별칭이 엉뚱한 컬럼(보수월액·정산·연말 등)에 붙지 않도록 하는 차단어 */
  var AMOUNT_BLOCK = ['보수월액', '기준소득월액', '정산', '연말', '취득', '상실', '사유', '코드', '차수', '관리번호', '기호', '번호', '일자', '지급일', '입사', '퇴사'];
  var PLAIN_AMOUNTS = { pension: 1, health: 1, ltc: 1, employ: 1 };

  function autoMap(headers, fields, usedSensitive) {
    var norm = headers.map(normKo);
    var mapping = {}, mappedBy = {};
    var used = {};
    var pairs = [];
    fields.forEach(function (f) {
      f.aliases.forEach(function (a) {
        var na = normKo(a);
        if (!na) return;
        pairs.push({ field: f.key, alias: na, len: na.length, plain: !!PLAIN_AMOUNTS[f.key] });
      });
    });
    pairs.sort(function (a, b) { return b.len - a.len; });
    // 1) 완전 일치
    pairs.forEach(function (p) {
      if (mapping[p.field] != null) return;
      for (var c = 0; c < norm.length; c++) {
        if (used[c] || usedSensitive[c]) continue;
        if (norm[c] === p.alias) { mapping[p.field] = c; mappedBy[p.field] = 'exact'; used[c] = true; return; }
      }
    });
    // 2) 포함 일치 (2글자 이상 별칭만)
    pairs.forEach(function (p) {
      if (mapping[p.field] != null) return;
      if (p.len < 2) return;
      for (var c = 0; c < norm.length; c++) {
        if (used[c] || usedSensitive[c]) continue;
        if (norm[c].indexOf(p.alias) < 0) continue;
        if (p.plain) {
          var blocked = false;
          for (var b = 0; b < AMOUNT_BLOCK.length; b++) if (norm[c].indexOf(AMOUNT_BLOCK[b]) >= 0) { blocked = true; break; }
          if (blocked) continue;
          // '건강보험'이 '건강보험료' 등에 붙는 건 허용되지만, 반대(짧은 별칭이 긴 전용 컬럼)는 위 차단어로 걸러진다
        }
        mapping[p.field] = c; mappedBy[p.field] = 'contains'; used[c] = true; return;
      }
    });
    return { mapping: mapping, mappedBy: mappedBy, used: used };
  }

  function headerScore(row, fields) {
    var score = 0;
    var hdr = row.map(normKo);
    fields.forEach(function (f) {
      for (var i = 0; i < hdr.length; i++) {
        if (!hdr[i]) continue;
        for (var k = 0; k < f.aliases.length; k++) {
          var a = normKo(f.aliases[k]);
          if (a.length >= 2 && (hdr[i] === a || hdr[i].indexOf(a) >= 0)) { score++; return; }
        }
      }
    });
    return score;
  }

  function findHeaderRow(rows, fields) {
    var best = 0, bestScore = -1;
    var lim = Math.min(rows.length, 20);
    for (var i = 0; i < lim; i++) {
      var r = rows[i] || [];
      var nonEmpty = 0;
      for (var j = 0; j < r.length; j++) if (String(r[j] == null ? '' : r[j]).trim() !== '') nonEmpty++;
      if (nonEmpty < 2) continue;
      var s = headerScore(r, fields);
      if (s > bestScore) { bestScore = s; best = i; }
    }
    return { index: best, score: bestScore };
  }

  var TOTAL_RE = /^(grand\s*)?totals?$|^sub\s*totals?$|^합\s*계$|^총\s*계$|^소\s*계$|^계$|^합계\s*[\(:]?|^총계\s*[\(:]?|^소계\s*[\(:]?|^total\b/i;

  function isTotalRow(row) {
    var checked = 0;
    for (var i = 0; i < row.length && checked < 4; i++) {
      var s = String(row[i] == null ? '' : row[i]).trim();
      if (!s) continue;
      checked++;
      if (TOTAL_RE.test(s)) return true;
    }
    return false;
  }

  function cellText(v) {
    if (v == null) return '';
    if (typeof v === 'number') return String(v);
    return String(v).replace(/[\u00a0\u3000]/g, ' ').trim();
  }

  function normName(s) { return String(s == null ? '' : s).replace(/[\s\u00a0\u3000]/g, ''); }

  /**
   * analyze(rows, kind) → 헤더·자동매핑·민감컬럼·행 메타
   * kind: 'notice' | 'payroll'
   */
  function analyze(rows, kind) {
    var fields = kind === 'notice' ? NOTICE_FIELDS : PAYROLL_FIELDS;
    rows = (rows || []).filter(function (r) { return r && r.length; });
    if (!rows.length) return { headerRowIndex: 0, headers: [], mapping: {}, mappedBy: {}, sensitive: [], ignored: [], notes: ['빈 파일'], dataRowCount: 0 };
    var hf = findHeaderRow(rows, fields);
    var headerRowIndex = hf.index;
    var headersRaw = (rows[headerRowIndex] || []).map(headerText);
    // 헤더가 1개 뿐이면 실패로 본다
    var sensitive = [];
    var usedSensitive = {};
    for (var c = 0; c < headersRaw.length; c++) {
      if (isSensitiveHeader(headersRaw[c])) {
        sensitive.push({ index: c, header: headersRaw[c] });
        usedSensitive[c] = true;
      }
    }
    var am = autoMap(headersRaw, fields, usedSensitive);
    // 데이터 행 수·메타
    var dataRowCount = 0, skippedTotal = 0, skippedBlank = 0, skippedRepeat = 0;
    for (var i = headerRowIndex + 1; i < rows.length; i++) {
      var r = rows[i] || [];
      var nonEmpty = 0;
      for (var j = 0; j < r.length; j++) if (String(r[j] == null ? '' : r[j]).trim() !== '') nonEmpty++;
      if (nonEmpty === 0) { skippedBlank++; continue; }
      if (isTotalRow(r)) { skippedTotal++; continue; }
      var same = 0;
      for (var k = 0; k < Math.min(headersRaw.length, r.length); k++) {
        if (normKo(r[k]) && normKo(r[k]) === normKo(headersRaw[k])) same++;
      }
      if (same >= Math.max(2, Math.floor(headersRaw.length * 0.6))) { skippedRepeat++; continue; }
      dataRowCount++;
    }
    var notes = [];
    if (skippedTotal) notes.push('합계·총계 행 ' + skippedTotal + '개 자동 무시');
    if (skippedRepeat) notes.push('반복 헤더 행 ' + skippedRepeat + '개 무시');
    if (skippedBlank) notes.push('빈 행 ' + skippedBlank + '개 무시');
    if (hf.score <= 0) notes.push('인식된 컬럼이 없습니다 — 아래 컬럼 매핑에서 직접 지정하세요');
    var ignored = [];
    for (var c2 = 0; c2 < headersRaw.length; c2++) {
      if (usedSensitive[c2]) continue;
      var mapped = false;
      for (var f in am.mapping) if (am.mapping[f] === c2) { mapped = true; break; }
      if (!mapped && headersRaw[c2]) ignored.push(headersRaw[c2]);
    }
    return {
      headerRowIndex: headerRowIndex,
      headers: headersRaw,
      mapping: am.mapping,
      mappedBy: am.mappedBy,
      sensitive: sensitive,
      ignored: ignored,
      notes: notes,
      dataRowCount: dataRowCount,
      headerScore: hf.score
    };
  }

  function parseRecords(rows, kind, headerRowIndex, mapping) {
    var out = [];
    var headersRaw = (rows[headerRowIndex] || []).map(headerText);
    for (var i = headerRowIndex + 1; i < rows.length; i++) {
      var r = rows[i] || [];
      var nonEmpty = 0;
      for (var j = 0; j < r.length; j++) if (String(r[j] == null ? '' : r[j]).trim() !== '') nonEmpty++;
      if (nonEmpty === 0) continue;
      if (isTotalRow(r)) continue;
      var same = 0;
      for (var k = 0; k < Math.min(headersRaw.length, r.length); k++) {
        if (normKo(r[k]) && normKo(r[k]) === normKo(headersRaw[k])) same++;
      }
      if (same >= Math.max(2, Math.floor(headersRaw.length * 0.6))) continue;
      function cell(field) { var c = mapping[field]; if (c == null || c < 0) return null; return (c < r.length ? r[c] : null); }
      function txt(field) { var v = cell(field); return v == null ? '' : cellText(v); }
      var R = root && root.LoodaReconcile;
      var month = null, acq = null, loss = null;
      var mv = cell('month');
      if (mv != null && mv !== '') month = R ? R.toMonth(mv) : null;
      if (kind === 'notice') {
        var av = cell('acqDate'); if (av != null && av !== '') acq = R ? R.toDateStr(av) : null;
        var lv = cell('lossDate'); if (lv != null && lv !== '') loss = R ? R.toDateStr(lv) : null;
      }
      var rec = {
        id: txt('id'),
        name: normName(txt('name')) ? txt('name') : '',
        month: month,
        pension: toWon(cell('pension')),
        health: toWon(cell('health')),
        ltc: toWon(cell('ltc')),
        employ: toWon(cell('employ')),
        pensionBase: toWon(cell('pensionBase')),
        healthBase: toWon(cell('healthBase'))
      };
      if (kind === 'payroll') {
        rec.taxablePay = toWon(cell('taxablePay'));
        rec.payDate = txt('payDate');
      } else {
        rec.healthAnnualSettle = toWon(cell('healthAnnualSettle'));
        rec.ltcAnnualSettle = toWon(cell('ltcAnnualSettle'));
        rec.healthSettle = toWon(cell('healthSettle'));
        rec.ltcSettle = toWon(cell('ltcSettle'));
        rec.pensionSettle = toWon(cell('pensionSettle'));
        rec.employSettle = toWon(cell('employSettle'));
        rec.acqDate = acq;
        rec.lossDate = loss;
        rec.reasonCode = (function () { var v = cell('reasonCode'); if (v == null) return null; var s = cellText(v); if (!s) return null; if (/^\d(\.0)?$/.test(s)) s = '0' + s.charAt(0); return s; })();
      }
      // 사람도 금액도 없는 행은 제외
      var anyAmt = [rec.pension, rec.health, rec.ltc, rec.employ].some(function (x) { return x != null; });
      if (!rec.name && !rec.id && !anyAmt) continue;
      out.push(rec);
    }
    return out;
  }

  function hasInsurance(records, ins) {
    for (var i = 0; i < records.length; i++) if (records[i][ins] != null) return true;
    return false;
  }

  /* 파일 → 시트(행 배열). CSV/TSV/TXT는 LoodaCensus.parseDelimited, XLSX/XLS는 LoodaCensus.workbookToSheets */
  function sheetsFromBuffer(buffer, fileName) {
    var name = String(fileName || '').toLowerCase();
    if (/\.(xlsx|xlsm|xlsb|xls)$/.test(name)) {
      var c = C();
      var sheets = c.workbookToSheets(buffer);
      return sheets.map(function (s) { return { name: s.name, rows: s.rows }; });
    }
    var text = typeof buffer === 'string' ? buffer : new TextDecoder('utf-8').decode(new Uint8Array(buffer));
    var parsed = C().parseDelimited(text);
    return [{ name: 'CSV', rows: parsed.rows }];
  }

  function sheetsFromText(text) {
    // 엑셀 복사·붙여넣기(TSV) 또는 CSV 붙여넣기
    var parsed = C().parseDelimited(text);
    return [{ name: '붙여넣기', rows: parsed.rows }];
  }

  /* 여러 시트 중 이 종류에 맞는 시트 선택(헤더 점수가 가장 높은 시트) */
  function pickSheet(sheets, kind) {
    var fields = kind === 'notice' ? NOTICE_FIELDS : PAYROLL_FIELDS;
    var best = null, bestScore = -1;
    sheets.forEach(function (s) {
      var hf = findHeaderRow(s.rows, fields);
      var rows = s.rows.filter(function (r) { return r && r.length; });
      var score = hf.score * 1000 + rows.length;
      if (score > bestScore) { bestScore = score; best = { name: s.name, rows: rows }; }
    });
    return best || { name: '', rows: [] };
  }

  return {
    NOTICE_FIELDS: NOTICE_FIELDS,
    PAYROLL_FIELDS: PAYROLL_FIELDS,
    normKo: normKo,
    isSensitiveHeader: isSensitiveHeader,
    autoMap: autoMap,
    findHeaderRow: findHeaderRow,
    isTotalRow: isTotalRow,
    analyze: analyze,
    parseRecords: parseRecords,
    hasInsurance: hasInsurance,
    sheetsFromBuffer: sheetsFromBuffer,
    sheetsFromText: sheetsFromText,
    pickSheet: pickSheet
  };
});
