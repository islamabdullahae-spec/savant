/* SAVANT e-invoicing eligibility rules. Pure functions: no DOM, no network.
   Sources: MD 244/2025 (phases), MD 66/2026 (ASP date for AED 50M+), MD 197/2026
   (excluded transactions), Cabinet Decision 173/2026 (penalties). Reviewed 2026-12-18. */
(function (g) {
  'use strict';
  var DATES = {
    large: { asp: '2026-10-30', live: '2027-01-01' },
    small: { asp: '2027-03-31', live: '2027-07-01' },
    gov:   { asp: '2027-03-31', live: '2027-10-01' }
  };
  // direct: cloud/accounting products usually linked through a ready connector
  var SYSTEMS = {
    quickbooks: 'direct', xero: 'direct', zoho: 'direct', odoo: 'direct', wafeq: 'direct', tally: 'direct', sage: 'direct',
    sap: 'api', oracle: 'api', dynamics: 'api', custom: 'custom', excel: 'manual', none: 'manual', other: 'check'
  };
  function has(a, v) { return (a || []).indexOf(v) > -1; }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }

  /* a = {entity:'private|gov', revenue:'lt50|gte50|unsure', customers:['b2b','b2c','b2g'],
          special:['foreign','airline','financial','taxgroup','sovereign'], vat:'yes|no|unsure',
          system:key, custom:bool, invoices:'lt9|9_50|51_300|gt300', asp:'none|talking|signed', services:[]} */
  function evaluate(a, today) {
    var r = { review: [], notes: [], extras: [] }, c = a.customers || [], s = a.special || [];
    var onlyB2C = c.length === 1 && c[0] === 'b2c' && a.entity !== 'gov';

    // 1. Applicability
    if (has(s, 'foreign')) { r.status = 'review'; r.review.push('foreign'); }
    else if (a.entity === 'gov' && has(s, 'sovereign')) { r.status = 'review'; r.review.push('sovereign'); }
    else if (onlyB2C) { r.status = 'notnow'; r.review.push('b2conly'); }
    else r.status = 'applies';
    ['airline', 'financial', 'taxgroup'].forEach(function (k) { if (has(s, k)) r.review.push(k); });
    if (has(s, 'sovereign') && a.entity !== 'gov') r.review.push('sovereign');

    // 2. Phase and dates. No date is given for cases that need a person to decide.
    if (r.status === 'applies') {
      if (a.entity === 'gov') r.phase = 'gov';
      else if (a.revenue === 'gte50') r.phase = 'large';
      else if (a.revenue === 'lt50') r.phase = 'small';
      else { r.phase = null; r.review.push('revenue'); }
      if (r.phase) {
        r.aspDate = DATES[r.phase].asp; r.liveDate = DATES[r.phase].live;
        r.aspDaysLeft = daysBetween(today, r.aspDate); r.liveDaysLeft = daysBetween(today, r.liveDate);
        r.aspOverdue = r.aspDaysLeft < 0 && a.asp !== 'signed';
        r.live = r.liveDaysLeft <= 0;
      }
    }
    if (a.vat === 'no' && r.status === 'applies') r.notes.push('novat');
    if (a.vat === 'unsure') r.notes.push('vatunsure');
    if (has(c, 'b2c') && !onlyB2C) r.notes.push('mixed');

    // 3. Integration
    r.integration = a.custom ? 'custom' : (SYSTEMS[a.system] || 'check');

    // 4. Readiness 0-100: provider 45, system 35, VAT position known 10, revenue known 10
    var pts = { signed: 45, talking: 20, none: 0 }[a.asp] || 0;
    pts += { direct: 35, api: 25, custom: 15, check: 15, manual: 0 }[r.integration];
    if (a.vat !== 'unsure') pts += 10;
    if (a.revenue !== 'unsure') pts += 10;
    r.score = pts;
    r.level = pts >= 80 ? 'ready' : pts >= 45 ? 'partial' : 'early';

    // 5. Package direction (scope only, no price)
    r.pack = r.integration === 'manual' ? 'start' : r.integration === 'direct' ? 'connect' : 'integrate';
    r.freeTier = a.invoices === 'lt9'; // under 9 a month is within 100 a year

    // 6. Suggested extras: gaps found, minus what was already chosen
    if (r.integration === 'manual') r.extras.push('bookkeeping', 'system');
    if (a.vat === 'unsure') r.extras.push('vat');
    if (a.revenue === 'unsure') r.extras.push('reports');
    if (r.integration === 'custom' || r.integration === 'api') r.extras.push('api');
    if (a.revenue === 'gte50') r.extras.push('reports');
    r.extras = r.extras.filter(function (x, i, l) { return l.indexOf(x) === i && !has(a.services, x); });

    // 7. Lead priority for SAVANT
    r.priority = r.aspOverdue || (r.phase === 'large' && a.asp !== 'signed') ? 'A'
      : (r.status === 'applies' && a.asp !== 'signed') || r.status === 'review' ? 'B' : 'C';
    r.human = r.review.length > 0;
    return r;
  }

  // UAE numbers -> 9715xxxxxxxx; other countries need + or 00. Returns '' when not valid.
  function phone(v) {
    var ar = '٠١٢٣٤٥٦٧٨٩', t = String(v || '').replace(/[٠-٩]/g, function (d) { return ar.indexOf(d); }).trim();
    var intl = /^(\+|00)/.test(t), d = t.replace(/\D/g, '').replace(/^00/, '');
    if (/^05\d{8}$/.test(d)) return '971' + d.slice(1);
    if (/^5\d{8}$/.test(d)) return '971' + d;
    if (/^0[234679]\d{7}$/.test(d)) return '971' + d.slice(1);
    if (/^971(5\d{8}|[234679]\d{7})$/.test(d)) return d;
    return intl && !/^971/.test(d) && /^[1-9]\d{7,14}$/.test(d) ? d : '';
  }
  function email(v) { v = String(v || '').trim().toLowerCase(); return /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[a-z]{2,}$/.test(v) ? v : ''; }
  // Meetings: Monday to Thursday, 08:00-17:00 UAE, one hour, so the last start is 16:00
  function meetingOk(date, time, today) {
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || date <= today) return false;
    var w = new Date(date + 'T00:00:00Z').getUTCDay();
    return w >= 1 && w <= 4 && /^\d\d:\d\d$/.test(time) && time >= '08:00' && time <= '16:00';
  }
  var api = { evaluate: evaluate, phone: phone, email: email, meetingOk: meetingOk, DATES: DATES, SYSTEMS: SYSTEMS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else g.EIRules = api;
})(this);
