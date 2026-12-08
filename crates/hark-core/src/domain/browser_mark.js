(function (TOKEN, send) {
  // Hark's marker for a page of the browser panel (domain::browser_marks).
  // The person turned marking on: a click marks an element instead of
  // reaching the page, and every change of the list is told to Hark by
  // a trip to a `hark-mark:` address that Hark cancels and reads.
  //
  // It runs in somebody else's page and takes nothing from it but what
  // is clicked: a few steps of a path, the words, the start of the html.
  // Everything is styled through the CSSOM, never with a <style> or a
  // style attribute in markup, so a page's own policy does not stop it.
  if (window.__harkMarkOff) window.__harkMarkOff();
  var MAX = 20;
  var STEPS = 5;
  var marks = [];
  var cur = null;

  var layer = document.createElement('div');
  layer.setAttribute('data-hark-mark', '');
  css(layer, { position: 'fixed', left: '0', top: '0', width: '0', height: '0', zIndex: '2147483647', pointerEvents: 'none' });
  var hover = frame('rgba(110,168,254,.14)', '2px solid #6ea8fe');
  layer.appendChild(hover);
  var badges = document.createElement('div');
  layer.appendChild(badges);
  document.documentElement.appendChild(layer);
  var cursorWas = document.documentElement.style.cursor;
  document.documentElement.style.cursor = 'crosshair';

  function css(el, rules) { for (var k in rules) el.style[k] = rules[k]; }
  function frame(fill, border) {
    var el = document.createElement('div');
    css(el, { position: 'fixed', boxSizing: 'border-box', background: fill, border: border, borderRadius: '2px', display: 'none', pointerEvents: 'none' });
    return el;
  }
  function put(el, r) { css(el, { display: r.width > 0 && r.height > 0 ? 'block' : 'none', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); }
  function clean(s, n) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n); }
  // What the person may point at: an element of the page, not the page
  // itself and not Hark's own layer.
  function pickable(el) {
    if (!el || el.nodeType !== 1 || el === document.documentElement || el === document.body) return null;
    return layer.contains(el) ? null : el;
  }
  function named(el) {
    var id = el.getAttribute('id');
    if (id && /^[A-Za-z][\w-]{0,40}$/.test(id)) return '#' + id;
    var name = el.getAttribute('data-part') || el.getAttribute('data-testid');
    return name ? clean(name, 60) : '';
  }
  function nth(el) { var i = 1, s = el; while ((s = s.previousElementSibling)) if (s.tagName === el.tagName) i++; return el.tagName.toLowerCase() + '[' + i + ']'; }
  // The innermost steps, up to the nearest element with an id or a name.
  function path(el) {
    var out = [];
    while (el && el !== document.body && el !== document.documentElement && out.length < STEPS) {
      var name = named(el);
      out.unshift(name || nth(el));
      if (name) break;
      el = el.parentElement;
    }
    return out;
  }
  function describe(el) {
    var open = el.outerHTML || '', gt = open.indexOf('>');
    return { p: path(el), t: clean(el.innerText == null ? el.textContent : el.innerText, 160), h: clean(gt >= 0 ? open.slice(0, gt + 1) : '', 200) };
  }
  function tell() { send('hark-mark://marks?t=' + TOKEN + '&d=' + encodeURIComponent(JSON.stringify(marks.map(describe)))); }
  function draw() {
    if (cur && cur.isConnected) put(hover, cur.getBoundingClientRect()); else hover.style.display = 'none';
    while (badges.firstChild) badges.removeChild(badges.firstChild);
    marks.forEach(function (el, i) {
      if (!el.isConnected) return;
      var r = el.getBoundingClientRect();
      var box = frame('rgba(110,168,254,.10)', '2px solid #6ea8fe');
      put(box, r);
      var n = document.createElement('div');
      n.textContent = String(i + 1);
      css(n, { position: 'absolute', right: '-10px', top: '-10px', width: '20px', height: '20px', borderRadius: '50%', background: '#6ea8fe', color: '#fff', font: '600 12px/20px system-ui, sans-serif', textAlign: 'center' });
      box.appendChild(n);
      badges.appendChild(box);
    });
  }
  function over(e) { cur = pickable(e.target); draw(); }
  function out() { cur = null; draw(); }
  // The page does not get the click: a link does not open, a button does not fire.
  function swallow(e) { e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
  function click(e) {
    swallow(e);
    var el = pickable(e.target);
    if (!el) return;
    var at = marks.indexOf(el);
    if (at >= 0) marks.splice(at, 1); else if (marks.length < MAX) marks.push(el); else return;
    draw();
    tell();
  }
  var QUIET = ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'auxclick', 'contextmenu', 'submit'];
  document.addEventListener('mouseover', over, true);
  document.addEventListener('mouseout', out, true);
  document.addEventListener('click', click, true);
  QUIET.forEach(function (name) { document.addEventListener(name, swallow, true); });
  window.addEventListener('scroll', draw, true);
  window.addEventListener('resize', draw);

  window.__harkMarkOff = function () {
    document.removeEventListener('mouseover', over, true);
    document.removeEventListener('mouseout', out, true);
    document.removeEventListener('click', click, true);
    QUIET.forEach(function (name) { document.removeEventListener(name, swallow, true); });
    window.removeEventListener('scroll', draw, true);
    window.removeEventListener('resize', draw);
    if (layer.parentNode) layer.parentNode.removeChild(layer);
    document.documentElement.style.cursor = cursorWas;
    try { delete window.__harkMarkOff; } catch (err) { window.__harkMarkOff = undefined; }
  };
  tell();
})
