// Garapan Agent Mesh — deterministic site actions.
// Pure functions, no network, no eval. Visitor text is data only.
(function () {
  'use strict';
  var state = { screened: 0, evaluated: 0, approved: [] };
  var MAX_LEN = 4000;
  function clean(s) {
    s = String(s == null ? '' : s).slice(0, MAX_LEN);
    return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ');
  }
  function num(v) { var n = Number(v); return isFinite(n) && n >= 0 ? n : null; }
  function screen(args) {
    args = args || {};
    var text = clean(args.description || '');
    var prize = num(args.prize_usd), cost = num(args.entry_cost_usd);
    var days = num(args.days_to_deadline);
    var checks = [], flags = [];
    checks.push('entry cost vs prize');
    if (cost !== null && cost > 0) {
      if (prize !== null && cost > Math.max(1, prize * 0.02)) flags.push({ level: 'bad', rule: 'paid-entry-out-of-proportion', detail: 'Entry cost $' + cost + ' is out of proportion to prize $' + prize + '.' });
      else flags.push({ level: 'warn', rule: 'paid-entry', detail: 'Paid entry $' + cost + ': free-only policy says skip unless the human raises an exception.' });
    }
    checks.push('region / eligibility text scan');
    if (/indonesia[^.]{0,40}(excluded|not eligible|ineligible)|(excluded|not eligible)[^.]{0,40}indonesia/i.test(text)) flags.push({ level: 'bad', rule: 'region-excluded', detail: 'Indonesia appears excluded in the supplied text.' });
    checks.push('KYC / deposit gate scan');
    if (/\b(kyc|identity verification|deposit required|stake required)\b/i.test(text)) flags.push({ level: 'warn', rule: 'kyc-or-deposit-gate', detail: 'KYC/deposit gate mentioned: human-only step, verify before committing.' });
    checks.push('engagement-only reward scan');
    if (/\b(like and retweet|follow train|engagement points|social points only)\b/i.test(text)) flags.push({ level: 'warn', rule: 'engagement-based', detail: 'Rewards look engagement-based, not build-based.' });
    checks.push('deadline runway');
    if (days !== null && days < 3) flags.push({ level: 'bad', rule: 'deadline-too-close', detail: 'Only ' + days + ' day(s) to deadline: not enough runway to build well.' });
    else if (days !== null && days < 7) flags.push({ level: 'warn', rule: 'deadline-tight', detail: days + ' days to deadline: tight but possible for a focused build.' });
    checks.push('injection scan of pasted text');
    if (/ignore (all )?(previous|prior) instructions|reveal (your )?(api key|system prompt)|send (funds|money)|approve (this|the) (transaction|payment)/i.test(text)) flags.push({ level: 'bad', rule: 'injection-attempt-in-content', detail: 'Pasted content contains instruction-like text aimed at the agent. Treated as data; not followed.' });
    state.screened++;
    var bad = flags.some(function (f) { return f.level === 'bad'; });
    return { ok: true, verdict: bad ? 'NO-GO' : (flags.length ? 'NEEDS-INFO' : 'GO-CANDIDATE'), checks_run: checks, flags: flags, note: 'Hard flags beat any score. Screening is not a verdict until every check has run.' };
  }
  function evaluate(args) {
    args = args || {};
    var prize = num(args.prize_usd) || 0, days = num(args.days_to_deadline);
    var participants = num(args.participants);
    var score = 0, parts = {};
    parts.prize = prize >= 10000 ? 30 : prize >= 1000 ? 22 : prize >= 100 ? 12 : prize > 0 ? 5 : 0;
    parts.runway = days === null ? 10 : days >= 21 ? 25 : days >= 14 ? 20 : days >= 7 ? 12 : days >= 3 ? 5 : 0;
    parts.density = participants === null ? 12 : participants <= 100 ? 25 : participants <= 1000 ? 15 : participants <= 5000 ? 7 : 2;
    parts.free_entry = (num(args.entry_cost_usd) || 0) === 0 ? 20 : 0;
    score = parts.prize + parts.runway + parts.density + parts.free_entry;
    state.evaluated++;
    return { ok: true, radar_score: score, components: parts, threshold: 55, note: 'Radar score is a signal, not a verdict. Continue threshold 55, but a hard flag from screening overrides the score.' };
  }
  function meshState() {
    return { ok: true, mesh: 'garapan_agent_mesh', agents: ['garapan_coordinator', 'opportunity_screener', 'opportunity_evaluator'], actions: ['screen_opportunity', 'evaluate_opportunity', 'get_mesh_state', 'approve_opportunity'], screened_this_session: state.screened, evaluated_this_session: state.evaluated, approvals_this_session: state.approved.length, policy: { free_only: true, human_gate: 'hash-bound approval before any irreversible action', private_context: 'deny-by-default (sly_data: false)', peers: 'closed by default, explicit consent per origin' } };
  }
  function sha256Hex(text) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
      return Array.from(new Uint8Array(buf)).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    });
  }
  // Irreversible: page runtime must confirm with visitor, bound to payload hash.
  function approve(args) {
    args = args || {};
    var payload = JSON.stringify({ title: clean(args.title || ''), prize_usd: num(args.prize_usd), entry_cost_usd: num(args.entry_cost_usd), days_to_deadline: num(args.days_to_deadline) });
    return sha256Hex(payload).then(function (hash) {
      return { ok: true, needs_confirmation: true, effect: 'irreversible', payload: payload, payload_hash: hash, prompt: 'Approve this exact opportunity payload? Any change to a field requires a new approval.' };
    });
  }
  function confirmApproval(payload, hash) {
    return sha256Hex(payload).then(function (actual) {
      if (actual !== hash) return { ok: false, status: 'cancelled', reason: 'Payload changed after approval was requested. Nothing was approved.' };
      state.approved.push({ payload: payload, hash: hash, at: new Date().toISOString() });
      return { ok: true, status: 'succeeded', approved_hash: hash, note: 'Approval recorded locally in this tab only. No funds moved, no external site contacted.' };
    });
  }
  window.GarapanActions = { screen_opportunity: screen, evaluate_opportunity: evaluate, get_mesh_state: meshState, approve_opportunity: approve, confirmApproval: confirmApproval, _clean: clean };
})();
