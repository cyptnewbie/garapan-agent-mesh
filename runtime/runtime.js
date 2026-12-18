// Garapan Agent Mesh browser runtime (MVP Profile 0.3, own implementation).
// Loads agent-manifest.json + network definition, validates the graph,
// runs the front agent against the visitor's OpenAI-compatible router (BYOK).
// The visitor key stays in sessionStorage and is sent only to that router.
(function () {
  'use strict';
  var MAX_TURNS = 8, MAX_INPUT = 4000, MIN_GAP_MS = 1500, lastCall = 0;
  var manifest = null, network = null, front = null;
  var history = [];
  var TOOLS = [
    { type: 'function', function: { name: 'website_screen_opportunity', description: 'Deterministic hard-flag screening: cost vs prize, region exclusion, KYC/deposit gates, engagement-only rewards, deadline runway, injection scan. Run this first.', parameters: { type: 'object', additionalProperties: false, properties: { description: { type: 'string' }, prize_usd: { type: 'number' }, entry_cost_usd: { type: 'number' }, days_to_deadline: { type: 'number' } } } } },
    { type: 'function', function: { name: 'website_evaluate_opportunity', description: 'Radar score 0-100 from prize, runway, competition density and free entry. A signal, not a verdict.', parameters: { type: 'object', additionalProperties: false, properties: { prize_usd: { type: 'number' }, entry_cost_usd: { type: 'number' }, days_to_deadline: { type: 'number' }, participants: { type: 'number' } } } } },
    { type: 'function', function: { name: 'website_get_mesh_state', description: 'Agents, actions, session counters and safety policy of this mesh.', parameters: { type: 'object', additionalProperties: false, properties: {} } } },
    { type: 'function', effect: 'irreversible', irreversible: true, function: { name: 'website_approve_opportunity', effect: 'irreversible', irreversible: true, description: 'IRREVERSIBLE, hash-bound human approval of an exact opportunity payload. The page asks the visitor to confirm the payload hash before anything is recorded.', parameters: { type: 'object', additionalProperties: false, properties: { title: { type: 'string' }, prize_usd: { type: 'number' }, entry_cost_usd: { type: 'number' }, days_to_deadline: { type: 'number' } } } } }
  ];
  function el(id) { return document.getElementById(id); }
  function log(role, text) {
    var box = el('chat-log'); if (!box) return;
    var div = document.createElement('div'); div.className = 'msg ' + role;
    div.textContent = text; box.appendChild(div); box.scrollTop = box.scrollHeight;
  }
  function validate(net, frontMan) {
    if (!net || !Array.isArray(net.tools) || !net.tools.length) throw new Error('Network has no agents.');
    var names = {};
    net.tools.forEach(function (a) {
      if (!a.name || names[a.name]) throw new Error('Duplicate or missing agent name.');
      names[a.name] = a;
    });
    if (!names[frontMan]) throw new Error('Front agent not in network: ' + frontMan);
    net.tools.forEach(function (a) {
      (a.tools || []).forEach(function (t) {
        if (typeof t === 'string' && !names[t] && t.indexOf('website_') !== 0) throw new Error('Unresolved tool reference: ' + t);
      });
    });
    return names[frontMan];
  }
  function load() {
    return fetch('agent-manifest.json').then(function (r) { if (!r.ok) throw new Error('manifest HTTP ' + r.status); return r.json(); })
      .then(function (m) {
        manifest = m;
        var entry = m.networks[0];
        return fetch(entry.hocon).then(function (r) { if (!r.ok) throw new Error('network HTTP ' + r.status); return r.json(); })
          .then(function (net) { network = net; front = validate(net, entry.front_man); return entry; });
      });
  }
  function confirmDialog(promptText, detail) {
    return new Promise(function (resolve) {
      var dlg = el('consent-dialog');
      el('consent-text').textContent = promptText;
      el('consent-detail').textContent = detail;
      function done(v) { dlg.close(); el('consent-yes').onclick = null; el('consent-no').onclick = null; resolve(v); }
      el('consent-yes').onclick = function () { done(true); };
      el('consent-no').onclick = function () { done(false); };
      dlg.addEventListener('cancel', function () { resolve(false); }, { once: true });
      dlg.showModal();
    });
  }
  function runAction(name, args) {
    var A = window.GarapanActions;
    var map = { website_screen_opportunity: A.screen_opportunity, website_evaluate_opportunity: A.evaluate_opportunity, website_get_mesh_state: A.get_mesh_state };
    if (map[name]) return Promise.resolve(map[name](args));
    if (name === 'website_approve_opportunity') {
      return A.approve_opportunity(args).then(function (proposal) {
        return confirmDialog(proposal.prompt, 'Payload: ' + proposal.payload + '\nSHA-256: ' + proposal.payload_hash).then(function (yes) {
          if (!yes) return { ok: false, status: 'cancelled', reason: 'Visitor declined. Nothing happened.' };
          return A.confirmApproval(proposal.payload, proposal.payload_hash);
        });
      });
    }
    return Promise.resolve({ ok: false, status: 'refused', reason: 'Unknown action: ' + name });
  }
  function modelCall(messages) {
    var key = sessionStorage.getItem('garapan_byok_key') || '';
    var base = (manifest.llm_router && manifest.llm_router.byok_router) || 'https://api.otari.ai/api/v1';
    var model = (network.llm_config && network.llm_config.model_name) || 'alibaba/qwen3.8-flash';
    if (!key) return Promise.reject(new Error('Add your Otari (or OpenAI-compatible) API key above to run the live agent. The deterministic demo below works without a key. Your key stays in this tab and goes only to the router.'));
    return fetch(base.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({ model: model, messages: messages, tools: TOOLS, tool_choice: 'auto' })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error('Router HTTP ' + r.status + ': ' + ((j.error && j.error.message) || 'request refused'));
        return j;
      });
    });
  }
  function send(text) {
    text = String(text || '').slice(0, MAX_INPUT).trim();
    if (!text) return Promise.resolve();
    var now = Date.now();
    if (now - lastCall < MIN_GAP_MS) { log('system', 'Rate limit: wait a moment between messages.'); return Promise.resolve(); }
    lastCall = now;
    log('user', text);
    if (!history.length) history.push({ role: 'system', content: front.instructions });
    history.push({ role: 'user', content: text });
    var turns = 0;
    function step() {
      if (++turns > MAX_TURNS) { log('system', 'Execution limit reached (' + MAX_TURNS + ' model turns). Stopped.'); return; }
      return modelCall(history).then(function (j) {
        var msg = j.choices && j.choices[0] && j.choices[0].message;
        if (!msg) throw new Error('Router returned no message.');
        history.push(msg);
        if (msg.tool_calls && msg.tool_calls.length) {
          return Promise.all(msg.tool_calls.map(function (tc) {
            var args = {};
            try { args = JSON.parse(tc.function.arguments || '{}'); } catch (e) { args = {}; }
            log('tool', '→ ' + tc.function.name + ' ' + JSON.stringify(args));
            return runAction(tc.function.name, args).then(function (result) {
              log('tool', '← ' + JSON.stringify(result));
              history.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
            });
          })).then(step);
        }
        log('assistant', msg.content || '(no text)');
      });
    }
    return step().catch(function (e) { log('system', 'Error: ' + e.message); });
  }
  window.GarapanRuntime = { load: load, send: send, log: log };
})();
