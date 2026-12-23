// Renders a small subset of Markdown (headings, lists, tables, links, bold, code) for the
// credits and changelog pages. Source files are our own, but escape everything anyway.
(function () {
  var root = document.getElementById('doc');
  var esc = function (s) { return s.replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var inline = function (s) {
    return esc(s)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\(((?:https?:\/\/|\/)[^)\s]+|[A-Za-z0-9_.-]+)\)/g, function (_, t, u) {
        if (!/^(https?:|\/)/.test(u)) u = '/' + u.replace(/\.md$/, '').toLowerCase();
        return '<a href="' + u + '" rel="noopener">' + t + '</a>';
      });
  };
  fetch(root.getAttribute('data-src')).then(function (r) { return r.text(); }).then(function (md) {
    var out = [], list = false, table = null;
    var flush = function () {
      if (list) { out.push('</ul>'); list = false; }
      if (table) { out.push('<table>' + table.join('') + '</table>'); table = null; }
    };
    md.split('\n').forEach(function (line) {
      var m;
      if (/^\s*\|/.test(line)) {
        if (/^\s*\|[\s|:-]+\|\s*$/.test(line)) return;
        var cells = line.trim().replace(/^\||\|$/g, '').split('|').map(function (c) { return inline(c.trim()); });
        if (!table) { table = ['<tr><th>' + cells.join('</th><th>') + '</th></tr>']; }
        else table.push('<tr><td>' + cells.join('</td><td>') + '</td></tr>');
        return;
      }
      if ((m = line.match(/^(#{1,4})\s+(.*)/))) { flush(); out.push('<h' + (m[1].length) + '>' + inline(m[2]) + '</h' + m[1].length + '>'); return; }
      if ((m = line.match(/^\s*[-*]\s+(.*)/))) { if (table) flush(); if (!list) { out.push('<ul>'); list = true; } out.push('<li>' + inline(m[1]) + '</li>'); return; }
      if (/^\s+\S/.test(line) && list) { out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ' ' + inline(line.trim()) + '</li>'); return; }
      if (!line.trim()) { flush(); return; }
      flush();
      out.push('<p>' + inline(line) + '</p>');
    });
    flush();
    root.innerHTML = out.join('\n');
  }).catch(function () { root.textContent = 'Could not load this page.'; });
})();
