// Elemental 12 admin client (no build step, no dependencies).
(function () {
  'use strict';

  var $ = function (s, root) { return (root || document).querySelector(s); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var fmt = function (n) { return new Intl.NumberFormat().format(n || 0); };
  var when = function (d) { return d ? new Date(d).toLocaleString() : ''; };

  var PALETTE = {
    white: '#FFFFFF', black: '#000000', grey: '#7F7F7F', brown: '#B58148', red: '#E35454', orange: '#E38454',
    yellow: '#E3CB54', 'yellow-green': '#B3E354', green: '#54E360', aqua: '#54E3B3', blue: '#54b3e3',
    'dark-blue': '#5475e3', purple: '#8654E3', magenta: '#D054E3', 'hot-pink': '#E354A2'
  };
  function colorCss(c) {
    var hex = PALETTE[c && c.base] || '#cccccc';
    var rgb = [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); });
    var l = Math.max(-1, Math.min(1, Number(c && c.lightness) || 0)) * 0.6;
    rgb = rgb.map(function (v) { return Math.round(l > 0 ? v + (255 - v) * l : v * (1 + l)); });
    var lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return 'background:rgb(' + rgb.join(',') + ');color:' + (lum > 0.55 ? '#111' : '#fff');
  }

  var state = { servers: [], current: null, tab: 'overview' };

  // -------------------------------------------------------------------------------------
  // API helpers

  function api(path, opts) {
    opts = opts || {};
    var headers = { 'X-Requested-With': 'e12-admin' };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    return fetch(path, {
      method: opts.method || 'GET',
      headers: headers,
      credentials: 'same-origin',
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.status === 401 && path.indexOf('/api/servers') === 0) { showLogin(); }
        if (!r.ok) throw new Error(data.error || ('Request failed (' + r.status + ')'));
        return data;
      });
    });
  }
  function serverApi(path, opts) {
    return api('/api/servers/' + state.current.id + '/' + path, opts);
  }

  function toast(msg, isError) {
    var t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error' : '');
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.hidden = true; }, 3500);
  }
  function fail(e) { toast(e.message || String(e), true); }

  // -------------------------------------------------------------------------------------
  // Login

  function showLogin() {
    $('#app').hidden = true;
    $('#login').hidden = false;
    $('#password').focus();
  }
  $('#login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    $('#login-error').hidden = true;
    api('/api/login', { method: 'POST', body: { password: $('#password').value } })
      .then(function () { $('#password').value = ''; start(); })
      .catch(function (err) { $('#login-error').textContent = err.message; $('#login-error').hidden = false; });
  });
  $('#logout').addEventListener('click', function () {
    api('/api/logout', { method: 'POST', body: {} }).then(showLogin);
  });
  $('#theme-toggle').addEventListener('click', function () {
    var dark = document.documentElement.getAttribute('data-theme') !== 'dark';
    localStorage.setItem('e12-admin:theme', dark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  });

  // -------------------------------------------------------------------------------------
  // Servers

  function loadServers() {
    return api('/api/servers').then(function (r) {
      state.servers = r.servers;
      if (!state.current || !state.servers.some(function (s) { return s.id === state.current.id; })) {
        state.current = state.servers[0] || null;
      } else {
        state.current = state.servers.filter(function (s) { return s.id === state.current.id; })[0];
      }
      renderNav();
      render();
    });
  }
  function renderNav() {
    var nav = $('#server-nav');
    nav.innerHTML = '';
    state.servers.forEach(function (s) {
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-current', String(state.current && s.id === state.current.id));
      var cls = !s.online ? 'bad' : s.error ? 'warn' : 'ok';
      var name = s.overview ? s.overview.settings.name : s.label;
      b.innerHTML = '<span class="dot ' + cls + '"></span><span>' + esc(name) +
        '<small>' + esc(s.overview ? s.overview.settings.mode + ' · ' + s.overview.database : (s.error || s.url)) + '</small></span>';
      b.addEventListener('click', function () { state.current = s; renderNav(); render(); });
      nav.appendChild(b);
    });
  }

  // -------------------------------------------------------------------------------------
  // Views

  var views = {};

  function render() {
    document.querySelectorAll('#tabs button').forEach(function (b) {
      b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
    });
    var s = state.current;
    var view = $('#view');
    if (!s) {
      $('#server-title').textContent = 'No servers configured';
      $('#server-sub').textContent = 'Set ADMIN_SERVERS on the admin service.';
      view.innerHTML = '';
      return;
    }
    $('#server-title').textContent = s.overview ? s.overview.settings.name : s.label;
    $('#server-sub').textContent = s.url + (s.overview ? ' · database ' + s.overview.database + ' · v' + s.overview.version : '');
    if (!s.overview) {
      view.innerHTML = '<div class="card"><h2>Cannot manage this server</h2><p class="muted">' + esc(s.error) +
        '</p><p class="muted">Make sure the server is running, reachable from the admin service, and has the same <code>ADMIN_TOKEN</code>.</p></div>';
      return;
    }
    view.innerHTML = '<div class="card muted">Loading…</div>';
    views[state.tab](view, s);
  }
  document.querySelectorAll('#tabs button').forEach(function (b) {
    b.addEventListener('click', function () { state.tab = b.dataset.tab; render(); });
  });

  views.overview = function (view) {
    serverApi('overview').then(function (o) {
      var st = o.stats;
      view.innerHTML =
        '<div class="stats">' +
        [['elements', 'Elements'], ['combos', 'Combinations'], ['players', 'Players'], ['pending', 'Pending votes'], ['entries', 'Log entries']]
          .map(function (k) { return '<div class="card stat"><strong>' + fmt(st[k[0]]) + '</strong><span>' + k[1] + '</span></div>'; }).join('') +
        '<div class="card stat"><strong>' + esc(o.settings.mode) + '</strong><span>Mode' + (o.settings.locked ? ' (locked)' : '') + '</span></div>' +
        '</div>' +
        '<div class="card"><h2>Newest elements</h2><div class="row">' +
        o.recent.map(function (e) { return '<span class="swatch" style="' + colorCss(e.color) + '" title="#' + esc(e.id) + '">' + esc(e.name) + '</span>'; }).join('') +
        '</div></div>' +
        '<div class="card"><h2>Server</h2><table>' +
        '<tr><td>Server id</td><td><code>' + esc(o.serverId) + '</code></td></tr>' +
        '<tr><td>Database</td><td><code>' + esc(o.database) + '</code></td></tr>' +
        '<tr><td>Database id (changes when the log is rewritten)</td><td><code>' + esc(o.settings.dbId) + '</code></td></tr>' +
        '<tr><td>Uptime</td><td>' + Math.round(o.uptime / 60) + ' minutes</td></tr>' +
        '</table></div>';
    }).catch(fail);
  };

  views.settings = function (view) {
    serverApi('overview').then(function (o) {
      var s = o.settings;
      view.innerHTML =
        '<form class="card" id="settings-form" style="max-width:640px">' +
        '<h2>Server settings</h2>' +
        '<label class="field"><span>Name</span><input name="name" maxlength="64" value="' + esc(s.name) + '"></label>' +
        '<label class="field"><span>Description</span><textarea name="description" maxlength="500">' + esc(s.description) + '</textarea></label>' +
        '<label class="field"><span>Icon URL (optional)</span><input name="icon" maxlength="500" value="' + esc(s.icon) + '"></label>' +
        '<label class="field"><span>Mode</span><select name="mode">' +
        '<option value="anarchy"' + (s.mode === 'anarchy' ? ' selected' : '') + '>Anarchy: first suggestion is added instantly</option>' +
        '<option value="voting"' + (s.mode === 'voting' ? ' selected' : '') + '>Voting: suggestions need votes</option>' +
        '</select></label>' +
        '<label class="row" style="margin-bottom:12px"><input type="checkbox" name="locked"' + (s.locked ? ' checked' : '') + '> Lock server (read-only: no new suggestions or votes)</label>' +
        '<button class="btn btn-primary" type="submit">Save settings</button>' +
        '</form>';
      $('#settings-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var f = e.target;
        serverApi('settings', { method: 'PUT', body: {
          name: f.name.value, description: f.description.value, icon: f.icon.value, mode: f.mode.value, locked: f.locked.checked
        } }).then(function () { toast('Settings saved'); return loadServers(); }).catch(fail);
      });
    }).catch(fail);
  };

  views.elements = function (view) {
    var q = views.elements.q || '';
    var offset = views.elements.offset || 0;
    var limit = 50;
    serverApi('elements?limit=' + limit + '&offset=' + offset + '&q=' + encodeURIComponent(q)).then(function (r) {
      view.innerHTML =
        '<div class="card"><form class="row" id="el-search"><input name="q" placeholder="Search by name or #id" value="' + esc(q) + '" style="flex:1">' +
        '<button class="btn" type="submit">Search</button></form></div>' +
        '<div class="card"><table><thead><tr><th class="num">#</th><th>Element</th><th>Creators</th><th class="num">Recipes</th><th class="num">Used in</th><th>Created</th><th></th></tr></thead><tbody>' +
        (r.elements.length ? r.elements.map(function (e) {
          return '<tr><td class="num">' + e.id + '</td><td><span class="swatch" style="' + colorCss(e.color) + '">' + esc(e.name) + '</span></td>' +
            '<td>' + esc((e.creators || []).join(', ')) + '</td><td class="num">' + e.recipes + '</td><td class="num">' + e.uses + '</td>' +
            '<td class="muted">' + when(e.created_at) + '</td><td><button class="btn btn-small" data-edit="' + e.id + '">Edit</button></td></tr>';
        }).join('') : '<tr><td colspan="7" class="muted">No elements found.</td></tr>') +
        '</tbody></table>' +
        '<div class="pager"><span class="muted">' + (r.total ? (offset + 1) + '–' + Math.min(offset + limit, r.total) + ' of ' + fmt(r.total) : '') + '</span>' +
        '<button class="btn btn-small" id="prev"' + (offset === 0 ? ' disabled' : '') + '>Previous</button>' +
        '<button class="btn btn-small" id="next"' + (offset + limit >= r.total ? ' disabled' : '') + '>Next</button></div></div>';
      $('#el-search').addEventListener('submit', function (e) { e.preventDefault(); views.elements.q = e.target.q.value; views.elements.offset = 0; render(); });
      $('#prev').addEventListener('click', function () { views.elements.offset = Math.max(0, offset - limit); render(); });
      $('#next').addEventListener('click', function () { views.elements.offset = offset + limit; render(); });
      view.querySelectorAll('[data-edit]').forEach(function (b) {
        b.addEventListener('click', function () { editElement(b.dataset.edit); });
      });
    }).catch(fail);
  };

  function editElement(id) {
    serverApi('elements/' + id).then(function (r) {
      var e = r.element;
      var c = e.color;
      var body = $('#modal-body');
      body.innerHTML =
        '<h2>Element #' + e.id + '</h2>' +
        '<div class="preview" id="pv"></div>' +
        '<label class="field"><span>Name</span><input id="ed-name" maxlength="50" value="' + esc(e.name) + '"></label>' +
        '<div class="row">' +
        '<label class="field" style="flex:1"><span>Colour</span><select id="ed-base">' +
        Object.keys(PALETTE).map(function (k) { return '<option' + (k === c.base ? ' selected' : '') + '>' + k + '</option>'; }).join('') +
        '</select></label>' +
        '<label class="field" style="flex:1"><span>Saturation <b id="sv"></b></span><input id="ed-sat" type="range" min="-1" max="1" step="0.05" value="' + c.saturation + '"></label>' +
        '<label class="field" style="flex:1"><span>Lightness <b id="lv"></b></span><input id="ed-light" type="range" min="-1" max="1" step="0.05" value="' + c.lightness + '"></label>' +
        '</div>' +
        '<p class="muted">Saving rewrites the server\'s element log. Players re-download the database the next time they connect.</p>' +
        '<h2 style="margin-top:14px">Recipes that make it</h2>' +
        (r.recipes.length ? '<table>' + r.recipes.map(function (x) {
          return '<tr><td>' + esc(x.a_name) + ' + ' + esc(x.b_name) + '</td><td class="num"><button class="btn btn-small" data-del="' + esc(x.recipe) + '">Remove</button></td></tr>';
        }).join('') + '</table>' : '<p class="muted">Starting element.</p>') +
        '<div class="modal-actions"><button class="btn" id="ed-cancel">Close</button><button class="btn btn-primary" id="ed-save">Save element</button></div>';
      var update = function () {
        var col = { base: $('#ed-base').value, saturation: +$('#ed-sat').value, lightness: +$('#ed-light').value };
        $('#pv').setAttribute('style', colorCss(col));
        $('#pv').textContent = $('#ed-name').value || '…';
        $('#sv').textContent = col.saturation;
        $('#lv').textContent = col.lightness;
        return col;
      };
      ['#ed-name', '#ed-base', '#ed-sat', '#ed-light'].forEach(function (s) { $(s).addEventListener('input', update); });
      update();
      $('#ed-cancel').addEventListener('click', function () { $('#modal').close(); });
      $('#ed-save').addEventListener('click', function () {
        serverApi('elements/' + e.id, { method: 'PATCH', body: { text: $('#ed-name').value, color: update() } })
          .then(function () { toast('Element saved'); $('#modal').close(); render(); }).catch(fail);
      });
      body.querySelectorAll('[data-del]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!confirm('Remove this combination? It can then be suggested again.')) return;
          serverApi('combos/' + encodeURIComponent(b.dataset.del), { method: 'DELETE' })
            .then(function () { toast('Combination removed'); $('#modal').close(); render(); }).catch(fail);
        });
      });
      $('#modal').showModal();
    }).catch(fail);
  }

  views.players = function (view) {
    var q = views.players.q || '';
    serverApi('users?limit=100&q=' + encodeURIComponent(q)).then(function (r) {
      view.innerHTML =
        '<div class="card"><form class="row" id="pl-search"><input name="q" placeholder="Search by screen name or public id" value="' + esc(q) + '" style="flex:1">' +
        '<button class="btn" type="submit">Search</button></form></div>' +
        '<div class="card"><table><thead><tr><th>Player</th><th class="num">Elements</th><th class="num">Suggestions</th><th class="num">Votes</th><th>Last seen</th><th></th></tr></thead><tbody>' +
        (r.users.length ? r.users.map(function (u) {
          return '<tr><td>' + esc(u.display || 'Anonymous') + (u.banned ? ' <span class="pill bad">blocked</span>' : '') +
            '<br><small class="muted"><code>' + esc(u.public_id) + '</code></small></td>' +
            '<td class="num">' + fmt(u.element_count) + '</td><td class="num">' + fmt(u.suggest_count) + '</td><td class="num">' + fmt(u.vote_count) + '</td>' +
            '<td class="muted">' + when(u.last_seen) + '</td>' +
            '<td><button class="btn btn-small" data-ban="' + esc(u.public_id) + '" data-banned="' + u.banned + '">' + (u.banned ? 'Unblock' : 'Block') + '</button></td></tr>';
        }).join('') : '<tr><td colspan="6" class="muted">No players yet.</td></tr>') +
        '</tbody></table></div>';
      $('#pl-search').addEventListener('submit', function (e) { e.preventDefault(); views.players.q = e.target.q.value; render(); });
      view.querySelectorAll('[data-ban]').forEach(function (b) {
        b.addEventListener('click', function () {
          var banned = b.dataset.banned !== 'true';
          if (banned && !confirm('Block this player? They will not be able to suggest or vote.')) return;
          serverApi('users/' + encodeURIComponent(b.dataset.ban) + '/ban', { method: 'POST', body: { banned: banned } })
            .then(function () { toast(banned ? 'Player blocked' : 'Player unblocked'); render(); }).catch(fail);
        });
      });
    }).catch(fail);
  };

  views.suggestions = function (view, s) {
    serverApi('suggestions?limit=100').then(function (r) {
      view.innerHTML = (s.overview.settings.mode === 'anarchy'
        ? '<div class="card muted">This server is in anarchy mode, so suggestions are added straight away and nothing waits for votes.</div>' : '') +
        '<div class="card"><table><thead><tr><th>Combination</th><th>Options (score / votes)</th><th class="num">Voters</th><th>Last activity</th><th></th></tr></thead><tbody>' +
        (r.suggestions.length ? r.suggestions.map(function (x) {
          return '<tr><td>' + esc(x.recipeNames.join(' + ')) + '</td><td>' +
            x.options.map(function (o) { return esc(o.name) + ' <span class="muted">(' + o.score + ' / ' + o.votes + ')</span>'; }).join('<br>') +
            '</td><td class="num">' + x.voters + '</td><td class="muted">' + when(x.updatedAt) + '</td>' +
            '<td><button class="btn btn-small" data-del="' + esc(x.recipe) + '">Discard</button></td></tr>';
        }).join('') : '<tr><td colspan="5" class="muted">Nothing is waiting for votes.</td></tr>') +
        '</tbody></table></div>';
      view.querySelectorAll('[data-del]').forEach(function (b) {
        b.addEventListener('click', function () {
          serverApi('suggestions/' + encodeURIComponent(b.dataset.del), { method: 'DELETE' })
            .then(function () { toast('Suggestion discarded'); render(); }).catch(fail);
        });
      });
    }).catch(fail);
  };

  views.activity = function (view) {
    serverApi('audit?limit=200').then(function (r) {
      view.innerHTML = '<div class="card"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead><tbody>' +
        (r.events.length ? r.events.map(function (ev) {
          return '<tr><td class="muted">' + when(ev.at) + '</td><td><code>' + esc(ev.actor) + '</code></td><td>' + esc(ev.action) + '</td><td><code>' + esc(JSON.stringify(ev.details)) + '</code></td></tr>';
        }).join('') : '<tr><td colspan="4" class="muted">No activity yet.</td></tr>') +
        '</tbody></table></div>';
    }).catch(fail);
  };

  views.danger = function (view, s) {
    var id = s.overview.serverId;
    view.innerHTML =
      '<div class="card danger" style="max-width:640px"><h2>Reset this server</h2>' +
      '<p>Deletes every element, combination and suggestion on <strong>' + esc(s.overview.settings.name) + '</strong> and starts again from Air, Earth, Fire and Water. Player accounts are kept, their counts are reset. Other servers are not affected.</p>' +
      '<label class="field"><span>Type <code>' + esc(id) + '</code> to confirm</span><input id="reset-confirm" autocomplete="off"></label>' +
      '<button class="btn btn-danger" id="reset-go" disabled>Reset server</button></div>';
    $('#reset-confirm').addEventListener('input', function (e) { $('#reset-go').disabled = e.target.value !== id; });
    $('#reset-go').addEventListener('click', function () {
      serverApi('reset', { method: 'POST', body: { confirm: $('#reset-confirm').value } })
        .then(function () { toast('Server reset'); return loadServers(); }).catch(fail);
    });
  };

  // -------------------------------------------------------------------------------------

  function start() {
    $('#login').hidden = true;
    $('#app').hidden = false;
    loadServers().catch(fail);
  }

  api('/api/me').then(function (r) { if (r.signedIn) start(); else showLogin(); }).catch(showLogin);
})();
