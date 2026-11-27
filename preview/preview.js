/*
 * Browser preview: draws the same tab models the Google Sheet gets, in a sheet-like grid.
 * Data comes from window.WORDSCAN_DATA (bundled by scripts/build.rb).
 */
(function () {
  'use strict';
  var C = WordScanCore, L = WordScanLayout, S = L.STYLES;
  var ALL_TABS = L.TAB_NAMES;

  function fmt(v, f) {
    if (v === null || v === undefined) return '-';
    if (v === '') return '';
    switch (f) {
      case 'inr': return C.inr(v);
      case 'int': return C.inr(Math.round(v)).slice(1);
      case 'pct': return Math.round(v * 100) + '%';
      case 'pct1': return (v * 100).toFixed(1) + '%';
      case 'dec1': return Number(v).toFixed(1);
      case 'times': return Number(v).toFixed(2) + '×';
      default: return String(v);
    }
  }
  function colName(j) { var s = ''; j++; while (j) { var m = (j - 1) % 26; s = String.fromCharCode(65 + m) + s; j = (j - m - 1) / 26; } return s; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function render(tab) {
    var nCols = tab.widths.length, covered = {}, spans = {};
    (tab.merges || []).forEach(function (m) {
      spans[m.row + ':' + m.col] = m;
      for (var i = 0; i < m.rows; i++) for (var j = 0; j < m.cols; j++) if (i || j) covered[(m.row + i) + ':' + (m.col + j)] = true;
    });
    var hidden = {}; (tab.hiddenCols || []).forEach(function (j) { hidden[j] = true; });
    var widths = tab.widths.map(function (w, j) { return hidden[j] ? 0 : w; });
    var left = [46], acc = 46;
    widths.forEach(function (w) { acc += w; left.push(acc); });
    var h = '<table class="grid' + (tab.gridlines ? '' : ' nolines') + '" style="width:' + acc + 'px"><colgroup><col style="width:46px">' +
      widths.map(function (w) { return '<col style="width:' + w + 'px">'; }).join('') + '</colgroup>';
    h += '<thead><tr><th class="corner"></th>' + tab.widths.map(function (w, j) {
      var fz = tab.freezeCols && j < tab.freezeCols ? ' class="fzc" style="left:' + left[j] + 'px"' : '';
      return '<th' + fz + (hidden[j] ? ' style="display:none"' : '') + '>' + colName(j) + '</th>';
    }).join('') + '</tr></thead><tbody>';
    tab.rows.forEach(function (row, i) {
      var frozenRow = tab.freezeRows && i < tab.freezeRows;
      var ht = (tab.heights && tab.heights[i]) || 21;
      h += '<tr class="' + (frozenRow ? 'fzr' : '') + (tab.freezeRows && i === tab.freezeRows - 1 ? ' fzlast' : '') +
        '" style="height:' + ht + 'px' + (frozenRow ? ';top:' + (22 + sumHeights(tab, i)) + 'px' : '') + '"><th class="rn">' + (i + 1) + '</th>';
      for (var j = 0; j < nCols; j++) {
        if (covered[i + ':' + j]) continue;
        var c = row[j] || { v: '', fmt: 'text', style: 'cell' }, st = S[c.style] || S.cell, m = spans[i + ':' + j];
        var css = [];
        if (hidden[j]) css.push('display:none');
        if (st.bg) css.push('background:' + st.bg);
        css.push('color:' + (st.color || '#000'));
        if (st.bold) css.push('font-weight:700');
        if (st.italic) css.push('font-style:italic');
        css.push('font-size:' + Math.round((st.size || 10) * 1.333) + 'px');
        var isNull = c.fmt !== 'bar' && (c.v === null || c.v === undefined);
        css.push('text-align:' + (isNull ? 'center' : st.align || (c.fmt === 'text' ? 'left' : 'right')));
        css.push('white-space:' + (st.wrap ? 'normal' : 'nowrap'));
        var cls = [];
        if (tab.freezeCols && j < tab.freezeCols) { cls.push('fzc'); css.push('left:' + left[j] + 'px'); }
        var inner = c.fmt === 'bar'
          ? '<span class="bar"><span style="width:' + Math.max(0, Math.min(100, (c.v || 0) / (c.max || 1) * 100)) + '%;background:' + L.COLORS.tealMid + '"></span></span>'
          : esc(fmt(c.v, c.fmt));
        h += '<td' + (cls.length ? ' class="' + cls.join(' ') + '"' : '') + (m ? ' colspan="' + m.cols + '" rowspan="' + m.rows + '"' : '') +
          ' style="' + css.join(';') + '">' + inner + '</td>';
      }
      h += '</tr>';
    });
    return h + '</tbody></table>';
  }
  function sumHeights(tab, upto) { var s = 0; for (var i = 0; i < upto; i++) s += (tab.heights && tab.heights[i]) || 21; return s; }

  function load() {
    var d = window.WORDSCAN_DATA;
    return {
      searchTerms: C.parseCsv(d.searchTerms), negatives: C.parseCsv(d.negatives),
      campaigns: C.parseCsv(d.campaigns), targets: C.parseCsv(d.targets)
    };
  }

  var snapshot = window.WORDSCAN_TABS || null;   // small, pre-built tabs (no data, no window picker)
  var data = snapshot ? null : load(), current = 0, tabs = [], lastResult = null;
  var settings = JSON.parse(JSON.stringify(WordScanSettings));

  function run() {
    if (snapshot) { tabs = snapshot; document.getElementById('window').disabled = true; document.getElementById('csv').disabled = true; draw(); return; }
    var now = new Date();
    var runAt = now.getDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][now.getMonth()] + ' ' +
      now.getFullYear() + ', ' + String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
    var t0 = performance.now();
    var result = C.scan(data, settings, { levels: ['account', 'campaign', 'adgroup'] });
    lastResult = result;
    tabs = L.build(result, settings, runAt, { context: 'web' });
    document.getElementById('csv').disabled = result.empty || !result.negatives.length;
    document.getElementById('took').textContent = 'Scan took ' + Math.round(performance.now() - t0) + ' ms';
    draw();
  }

  function draw() {
    var bar = document.getElementById('tabs');
    bar.innerHTML = ALL_TABS.map(function (name, i) {
      var ready = tabs.some(function (t) { return t.name === name; });
      return '<button class="tab' + (i === current ? ' on' : '') + '"' + (ready ? '' : ' disabled title="Coming in the next build step"') +
        ' data-i="' + i + '">' + esc(name) + '</button>';
    }).join('');
    var tab = tabs.filter(function (t) { return t.name === ALL_TABS[current]; })[0] || tabs[0];
    document.getElementById('sheet').innerHTML = render(tab);
    document.getElementById('sheet').scrollTop = 0;
  }

  document.getElementById('tabs').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.disabled) return;
    current = Number(b.dataset.i); draw();
  });
  document.getElementById('window').addEventListener('change', function (e) {
    settings.windowDays = Number(e.target.value); run();
  });
  document.getElementById('csv').addEventListener('click', function () {
    if (!lastResult || lastResult.empty) return;
    var blob = new Blob([C.negativesCsv(lastResult.negatives)], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'word-scan-negatives-' + lastResult.end + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  });
  run();
})();
