/* SAVANT e-invoicing rules v3 (STAGING, not published). Preliminary check only.
   Sources: MD 244/2025, MD 66/2026, MD 197/2026. Reviewed 2026-12-18. Same data as crm/rules/rules-2026-12-18-v3.json. */
(function (g) {
  'use strict';
  var VERSION = '2026-12-18-v3', REVIEWED = '2026-12-18';
  var DATES = {
    large: { asp: '2026-10-30', live: '2027-01-01' },
    small: { asp: '2027-03-31', live: '2027-07-01' }
  };
  var SYSTEMS = ['quickbooks', 'xero', 'zoho', 'odoo', 'wafeq', 'tally', 'sage', 'sap', 'oracle', 'dynamics', 'excel', 'none', 'other'];
  var SPECIAL = ['new', 'excluded', 'taxgroup', 'foreign', 'financial', 'airline', 'sovereign'];
  var CUSTOMERS = ['b2b', 'b2c', 'b2g'];
  function day(s) { return Math.floor(Date.parse(s + 'T00:00:00Z') / 864e5); }
  function list(v) { return Array.isArray(v) ? v : []; }
  function realDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }
  function evaluate(a, today) {
    a = a || {};
    var c = list(a.customers), sp = list(a.special), r = {
      ruleVersion: VERSION, reviewed: REVIEWED, status: 'review', review: [], notes: [], scope: null, phase: null,
      aspDate: null, liveDate: null, aspDaysLeft: null, liveDaysLeft: null, aspOverdue: false, live: false,
      integration: 'verify', checklist: []
    };
    if (a.entity === 'gov') r.review.push('government');
    else if (a.entity !== 'private') r.review.push('entity');
    if (!c.length || c.some(function (x) { return CUSTOMERS.indexOf(x) < 0; })) r.review.push('transactions');
    sp.forEach(function (x) { r.review.push(SPECIAL.indexOf(x) < 0 ? 'unknown' : x); });
    var b2c = c.indexOf('b2c') >= 0, inScope = c.indexOf('b2b') >= 0 || c.indexOf('b2g') >= 0;
    var b2cOnly = b2c && !inScope;
    /* Revenue decides the phase, so it is needed only when something is in scope. */
    if (!b2cOnly && a.revenue !== 'lt50' && a.revenue !== 'gte50') r.review.push('revenue');
    if (a.vat === 'no') r.notes.push('novat'); else if (a.vat !== 'yes') r.notes.push('vatunsure');
    if (!r.review.length) {
      if (b2cOnly) { r.status = 'notnow'; r.scope = 'none'; }
      else {
        r.status = 'applies'; r.scope = b2c ? 'partial' : 'all';
        if (b2c) r.notes.push('mixed');
        r.phase = a.revenue === 'gte50' ? 'large' : 'small';
        var d = DATES[r.phase];
        r.aspDate = d.asp; r.liveDate = d.live;
        if (realDate(today)) {
          r.aspDaysLeft = day(d.asp) - day(today); r.liveDaysLeft = day(d.live) - day(today);
          r.aspOverdue = r.aspDaysLeft < 0; r.live = r.liveDaysLeft <= 0;
        }
      }
    }
    /* Options to investigate, never a confirmed integration. */
    if (a.system === 'excel' || a.system === 'none') r.integration = 'upload_or_system';
    else if (a.custom === true || a.custom === 'yes') r.integration = 'api_candidate';
    else if (SYSTEMS.indexOf(a.system) >= 0 && a.system !== 'other') r.integration = 'connector_candidate';
    /* A provider name or a software brand is only "declared"; nothing here is verified. */
    r.checklist = [
      { key: 'provider', state: a.asp === 'signed' ? 'declared' : 'open' },
      { key: 'system', state: 'open' }, { key: 'mapping', state: 'open' },
      { key: 'sandbox', state: 'open' }, { key: 'plan', state: 'open' }
    ];
    return r;
  }
  function digits(v) {
    return String(v == null ? '' : v).replace(/[٠-٩]/g, function (d) { return d.charCodeAt(0) - 1632; })
      .replace(/[۰-۹]/g, function (d) { return d.charCodeAt(0) - 1776; });
  }
  /* UAE mobile only: returns 9715xxxxxxxx or null. */
  function phone(v) {
    var s = digits(v).trim();
    if (!/^\+?[\d\s().-]+$/.test(s)) return null;
    s = s.replace(/\D/g, '').replace(/^00/, '');
    if (/^05\d{8}$/.test(s)) s = '971' + s.slice(1); else if (/^5\d{8}$/.test(s)) s = '971' + s;
    else if (/^97105\d{8}$/.test(s)) s = '971' + s.slice(4);
    return /^9715\d{8}$/.test(s) ? s : null;
  }
  function email(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase();
    return s.length <= 254 && s.indexOf('..') < 0 && /^[a-z0-9][a-z0-9._%+-]*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(s) ? s : null;
  }
  function uaeNow(ms) {
    var s = new Date((ms == null ? Date.now() : ms) + 4 * 36e5).toISOString();
    return { date: s.slice(0, 10), time: s.slice(11, 16) };
  }
  var MEET = { minutes: 20, open: '08:00', close: '17:00' };
  function mins(t) { var m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; }
  /* '' = the request is acceptable. It is a request, never a confirmation. busy = [{date,time,minutes}] */
  function meetingError(date, time, now, busy) {
    var t = mins(time);
    if (!realDate(date)) return 'date';
    if (t === null) return 'time';
    var wd = new Date(date + 'T00:00:00Z').getUTCDay();
    if (wd < 1 || wd > 4) return 'day';
    if (t < mins(MEET.open) || t + MEET.minutes > mins(MEET.close)) return 'hours';
    if (typeof now === 'string') now = { date: now, time: '00:00' };
    now = now || uaeNow();
    if (date < now.date || (date === now.date && t <= mins(now.time))) return 'past';
    var clash = list(busy).some(function (b) {
      var s = mins(b.time); return b.date === date && s !== null && t < s + (b.minutes || MEET.minutes) && s < t + MEET.minutes;
    });
    return clash ? 'conflict' : '';
  }
  function meetingOk(date, time, now, busy) { return meetingError(date, time, now, busy) === ''; }
  var api = { VERSION: VERSION, REVIEWED: REVIEWED, DATES: DATES, SYSTEMS: SYSTEMS, SPECIAL: SPECIAL, CUSTOMERS: CUSTOMERS, MEET: MEET,
    evaluate: evaluate, phone: phone, email: email, uaeNow: uaeNow, meetingError: meetingError, meetingOk: meetingOk };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else g.EIRules = api;
})(this);
