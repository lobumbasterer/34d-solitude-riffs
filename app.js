var L = "ABCDE";
var S = { mode: "", list: [], i: 0, ans: {}, fb: {}, filter: "all", done: false, view: {} };
var POOL_KEY = "solitude-falsch";
var STATS_KEY = "solitude-stats";
var SESS_KEY = "solitude-session";
var USED_KEY = "used-questions";
var MEMK = {};
var USER = "";
try { USER = localStorage.getItem("solitude-user") || ""; } catch (e) { USER = ""; }
function pk(k) { return "solitude:" + USER + ":" + k; }

function $(s) { return document.querySelector(s); }

function getJ(k, d) {
  var key = pk(k);
  try {
    var v = localStorage.getItem(key);
    if (v !== null) return JSON.parse(v);
  } catch (e) { /* kein Speicher: Fallback */ }
  return MEMK.hasOwnProperty(key) ? MEMK[key] : d;
}
function setJ(k, v) {
  var key = pk(k);
  MEMK[key] = v;
  try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* nur im Speicher */ }
  schedulePush();
}

// Geräteübergreifend: Der Stand liegt im privaten Bereich des Claude-Kontos, je Anmeldename ein Dokument.
// Ohne Verbindung bleibt alles im Browser.
var DB = null, DBPATH = "", pulled = false, pushT = null, syncFor = "";
function schedulePush() {
  if (!DB || !pulled) return;
  clearTimeout(pushT);
  pushT = setTimeout(pushNow, 600);
}
function pushNow() {
  if (!DB || !DBPATH || !pulled) return;
  var kv = {}, pre = "solitude:" + USER + ":";
  try {
    Object.keys(localStorage).forEach(function (k) {
      if (k.indexOf(pre) === 0) kv[k.slice(pre.length)] = JSON.parse(localStorage.getItem(k));
    });
  } catch (e) { return; }
  DB.doc(DBPATH).set({ kv: kv }).catch(function () {});
}
async function initSync() {
  if (!USER || syncFor === USER) return;
  syncFor = USER; pulled = false; DB = null;
  try {
    var db = await claude.use("db"), user = await claude.use("user");
    if (!db || !user) return;
    var uid = await user.id();
    DBPATH = "data/users/" + uid + "/" + USER;
    var snap = await db.doc(DBPATH).get();
    if (snap && snap.exists) {
      var kv = (snap.data() || {}).kv || {};
      Object.keys(kv).forEach(function (k) {
        var key = pk(k);
        MEMK[key] = kv[k];
        try { localStorage.setItem(key, JSON.stringify(kv[k])); } catch (e) { /* nur im Speicher */ }
      });
    }
    DB = db; pulled = true;
    pushNow();
    if (document.body.className === "home") home();
  } catch (e) { /* ohne Verbindung bleibt der lokale Stand */ }
}

function loadPool() {
  var p = getJ(POOL_KEY, []);
  return Array.isArray(p) ? p : [];
}
// Falsch beantwortete Fragen kommen in den Pool. Im Bereich "Meine falschen Antworten" entfernt man eine Frage erst nach zwei richtigen Antworten in Folge; eine falsche Antwort setzt den Zähler auf 0.
function updatePool(qi, ok, inPool) {
  var p = loadPool();
  var k = p.indexOf(qi);
  var st = getJ("pool-streak", {});
  if (!ok) {
    if (k < 0) p.push(qi);
    st[qi] = 0;
  } else if (inPool && k >= 0) {
    st[qi] = (st[qi] || 0) + 1;
    if (st[qi] >= 2) { p.splice(k, 1); delete st[qi]; }
  }
  setJ(POOL_KEY, p);
  setJ("pool-streak", st);
}
function loadStats() {
  var s = getJ(STATS_KEY, null);
  if (!s || !Array.isArray(s.answers) || !Array.isArray(s.tests)) s = { answers: [], tests: [] };
  return s;
}
function recordAnswer(qi, ok, tid) {
  var s = loadStats();
  s.answers.push(tid ? [qi, ok ? 1 : 0, tid] : [qi, ok ? 1 : 0]);
  if (s.answers.length > 5000) s.answers = s.answers.slice(-5000);
  setJ(STATS_KEY, s);
}
function recordTest(c, ok, tid) {
  var s = loadStats();
  s.tests.push({ t: Date.now(), n: c, ok: ok, pct: c ? Math.round(ok / c * 100) : 0, tid: tid || null });
  setJ(STATS_KEY, s);
}
function loadUsed() {
  var u = getJ(USED_KEY, []);
  return Array.isArray(u) ? u : [];
}
function markUsed() {
  var used = loadUsed();
  Object.keys(S.fb).forEach(function (k) {
    var qi = +k;
    if (used.indexOf(qi) < 0) used.push(qi);
  });
  setJ(USED_KEY, used);
}

function shuffle(a) {
  for (var i = a.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}
function range(n) {
  var r = [];
  for (var i = 0; i < n; i++) r.push(i);
  return r;
}
function inFilter(sub, f) {
  if (f === "all") return true;
  if (f.charAt(0) === "h") return sub.charAt(0) === f.charAt(1);
  return sub === f;
}
function pool(f) {
  if (f === "falsch") return loadPool().slice();
  var r = [];
  for (var i = 0; i < Q.length; i++) if (inFilter(Q[i][0], f)) r.push(i);
  return r;
}

// Ansicht einer Frage: Polarität (zutreffend / nicht zutreffend), Antwortreihenfolge und richtige Antworten.
function baseView(qi) {
  var q = Q[qi];
  if (q[1] === 2) return { num: 1 };
  return { neg: q[1] === 1 ? 1 : 0, perm: range(q[3].length), c: q[4].slice() };
}
function buildView(qi, flip) {
  var q = Q[qi];
  var m = q[3].length, base = q[1] === 1 ? 1 : 0, C = q[4];
  var corr = [];
  for (var i = 0; i < m; i++) {
    if (flip ? C.indexOf(i) < 0 : C.indexOf(i) >= 0) corr.push(i);
  }
  var perm = shuffle(range(m));
  var dc = [];
  for (var k = 0; k < m; k++) if (corr.indexOf(perm[k]) >= 0) dc.push(k);
  return { neg: flip ? 1 - base : base, perm: perm, c: dc };
}
// Ca. 30 % der Multiple-Choice-Fragen einer Auswahl haben genau eine richtige Antwort, ca. 70 % mehrere.
function makeViews(list) {
  var mc = list.filter(function (qi) { return Q[qi][1] !== 2; });
  var sizes = function (qi) {
    var n = Q[qi][4].length, m = Q[qi][3].length;
    return [{ flip: false, size: n }, { flip: true, size: m - n }];
  };
  var canSingle = mc.filter(function (qi) {
    return sizes(qi).some(function (o) { return o.size === 1; });
  });
  var singles = shuffle(canSingle.slice()).slice(0, Math.round(mc.length * 0.3));
  var v = {};
  list.forEach(function (qi) {
    if (Q[qi][1] === 2) { v[qi] = { num: 1 }; return; }
    var wantSingle = singles.indexOf(qi) >= 0;
    var o = sizes(qi);
    var match = o.filter(function (x) { return wantSingle ? x.size === 1 : x.size >= 2; });
    if (!match.length) match = o;
    var pick = match[Math.floor(Math.random() * match.length)];
    v[qi] = buildView(qi, pick.flip);
  });
  return v;
}
function viewOf(qi) {
  return (S.view && S.view[qi]) || baseView(qi);
}

function instr(qi) {
  var q = Q[qi];
  if (q[1] === 2) return "Gib das Ergebnis als Zahl ein" + (q[7] ? " (" + q[7] + ")" : "") + ".";
  var v = viewOf(qi), n = v.c.length, neg = v.neg === 1;
  var verb = n === 1
    ? (neg ? "Welche Aussage trifft nicht zu?" : "Welche Aussage trifft zu?")
    : (neg ? "Welche Aussagen treffen nicht zu?" : "Welche Aussagen treffen zu?");
  var c = n === 1
    ? (neg ? "Es ist genau 1 Aussage falsch." : "Es ist genau 1 Aussage richtig.")
    : (neg ? "Es sind mehrere Aussagen falsch." : "Es sind mehrere Aussagen richtig.");
  return verb + " " + c;
}

function right(qi, ans, view) {
  var a = ans || S.ans;
  var q = Q[qi];
  if (q[1] === 2) {
    var v = parseFloat(String(a[qi] || "").replace(",", "."));
    return !isNaN(v) && Math.abs(v - q[4][0]) <= q[6];
  }
  var vw = ((view || S.view || {})[qi]) || baseView(qi);
  var s = (a[qi] || []).slice().sort().join(",");
  var c = vw.c.slice().sort().join(",");
  return s === c;
}
function ratio(list, ans, fb, view) {
  var c = 0, ok = 0;
  list.forEach(function (qi) {
    if (fb[qi]) { c++; if (right(qi, ans, view)) ok++; }
  });
  return { c: c, ok: ok, pct: c ? Math.round(ok / c * 100) : 0 };
}
function stats() { return ratio(S.list, S.ans, S.fb, S.view); }

function tile(label, value) {
  return '<div class="tile"><span class="meta">' + label + "</span><b>" + value + "</b></div>";
}
function statsCard() {
  var s = loadStats();
  if (!s.answers.length && !s.tests.length) {
    return '<section class="card"><h3>Deine Statistik</h3><p class="meta">Noch keine Daten. Nach dem Prüfen von Fragen erscheinen hier deine Werte.</p></section>';
  }
  var n = s.tests.length;
  var tavg = n ? Math.round(s.tests.reduce(function (a, t) { return a + t.pct; }, 0) / n) : 0;
  var best = n ? Math.max.apply(null, s.tests.map(function (t) { return t.pct; })) : 0;
  var last = n ? s.tests[n - 1].pct : 0;
  var passed = s.tests.filter(function (t) { return t.pct >= 75; }).length;
  var done = {};
  s.tests.forEach(function (t) { if (t.tid) done[t.tid] = true; });
  var counted = s.answers.filter(function (x) { return x.length < 3 || done[x[2]]; });
  // Vollständige Durchläufe: wie oft wurde jede Frage in einem abgeschlossenen Test gestellt; der kleinste Wert zählt.
  var tcnt = {};
  s.answers.forEach(function (x) { if (x.length >= 3 && done[x[2]]) tcnt[x[0]] = (tcnt[x[0]] || 0) + 1; });
  var rounds = Q.length ? Math.min.apply(null, Q.map(function (q, i) { return tcnt[i] || 0; })) : 0;
  var doneNext = Q.filter(function (q, i) { return (tcnt[i] || 0) > rounds; }).length;
  var pctNext = Q.length ? Math.round(doneNext / Q.length * 100) : 0;
  var okAll = counted.reduce(function (a, x) { return a + x[1]; }, 0);
  var tot = counted.length;
  var h = '<section class="card"><h3>Deine Statistik</h3><div class="stats">' +
    tile("Tests absolviert", n) +
    tile("Ø Testquote", (n ? tavg + " %" : "–")) +
    tile("Bester Test", (n ? best + " %" : "–")) +
    tile("Letzter Test", (n ? last + " %" : "–")) +
    tile("Bestehquote", (n ? Math.round(passed / n * 100) + " %" : "–")) +
    tile("Bestandene Tests", passed) +
    tile("Fragen geprüft", tot) +
    '<div class="tile"><span class="meta">Durchläufe aller Fragen im Test</span><b>' + rounds + '×</b><div class="hbar" style="margin-top:8px;height:4px" title="' + doneNext + ' von ' + Q.length + ' Fragen im nächsten Durchlauf"><i style="width:' + pctNext + '%"></i></div></div>' +
    tile("Quote aller Fragen", (tot ? Math.round(okAll / tot * 100) : 0) + " %") +
    "</div><h4>Quote je Hauptthema</h4>";
  for (var k = 1; k <= 4; k++) {
    var c = 0, ok = 0;
    s.answers.forEach(function (x) {
      if (Q[x[0]] && Q[x[0]][0].charAt(0) === String(k)) { c++; ok += x[1]; }
    });
    var p = c ? Math.round(ok / c * 100) : 0;
    h += '<div class="hrow"><span>' + HAUPT[k - 1] + '</span><div class="hbar"><i style="width:' + p +
      '%"></i></div><b>' + (c ? p + " %" : "–") + "</b></div>";
  }
  return h + "</section>";
}
function progressCard() {
  var s = loadStats(), latest = {};
  s.answers.forEach(function (x) { latest[x[0]] = x[1]; });
  var h = '<section class="card"><h3>Fortschritt je Themengebiet</h3>' +
    '<p class="meta">Anteil der Fragen, deren letzte Antwort richtig war.</p>';
  for (var k in SUBS) {
    var ids = [];
    Q.forEach(function (q, i) { if (q[0] === k) ids.push(i); });
    var ok = ids.filter(function (i) { return latest[i] === 1; }).length;
    var p = ids.length ? Math.round(ok / ids.length * 100) : 0;
    h += '<div class="hrow"><span>' + k + " " + SUBS[k] + '</span><div class="hbar"><i style="width:' + p +
      '%"></i></div><b>' + ok + " / " + ids.length + "</b></div>";
  }
  return h + "</section>";
}

// Fragen, die im nächsten vollständigen Durchlauf noch fehlen (wie die Leiste in der Statistik).
function nextRoundLeft() {
  var s = loadStats(), done = {};
  s.tests.forEach(function (t) { if (t.tid) done[t.tid] = true; });
  var tcnt = {};
  s.answers.forEach(function (x) { if (x.length >= 3 && done[x[2]]) tcnt[x[0]] = (tcnt[x[0]] || 0) + 1; });
  var rounds = Q.length ? Math.min.apply(null, Q.map(function (q, i) { return tcnt[i] || 0; })) : 0;
  return Q.length - Q.filter(function (q, i) { return (tcnt[i] || 0) > rounds; }).length;
}
function home(msg) {
  if (!USER) return loginScreen();
  leaveInner();
  initSync();
  document.body.className = "home";
  var sess = validSess();
  var used = loadUsed();
  var unseen = pool("all").filter(function (i) { return used.indexOf(i) < 0; }).length;
  var opts = ['<option value="all">Alle Themen (' + Q.length + ')</option>'];
  for (var h = 1; h <= 4; h++) {
    opts.push('<option value="h' + h + '">' + HAUPT[h - 1] + " (" + pool("h" + h).length + ")</option>");
  }
  for (var k in SUBS) {
    opts.push('<option value="' + k + '">' + k + " " + SUBS[k] + "</option>");
  }
  var resume = "";
  if (sess && sess.list && sess.list.length) {
    var r = ratio(sess.list, sess.ans || {}, sess.fb || {}, sess.view || {});
    resume = '<section class="card resume"><b>Offener ' + (sess.mode === "test" ? "Test" : "Übungsdurchgang") + "</b>" +
      '<p class="meta">Frage ' + (sess.i + 1) + " von " + sess.list.length + " · Punkte " + r.ok + " / " + r.c +
      " · Quote " + r.pct + " %</p>" +
      '<div class="nav"><button onclick="resume()">Fortsetzen</button>' +
      '<button class="ghost" onclick="dropSession()">Verwerfen</button></div></section>';
  }
  $("#app").innerHTML = userBar() +
    '<section class="card hero" style="position:relative"><h1>§34d Solitude Riffs</h1>' +
    '<button class="ghost" onclick="toggleHelp()" title="Hinweise" style="position:absolute;top:10px;right:10px;width:34px;height:34px;border-radius:50%;padding:0">?</button>' +
    '<div id="helpbox" style="display:none;position:absolute;top:52px;right:10px;z-index:5;max-width:320px;padding:12px;border:1px solid #555;border-radius:8px;background:#111;font-size:14px;line-height:1.4;box-shadow:0 4px 16px rgba(0,0,0,.5)">' +
    "<p>" + Q.length + " Fragen in vier Hauptthemen. Die meisten Fragen haben 3 bis 5 Antworten (A bis E). Bei Berechnungsfragen gibst du das Ergebnis als Zahl ein. Die Aufgabenstellung sagt, ob die Aussagen zutreffen oder nicht zutreffen, und nennt die Anzahl richtiger Antworten.</p>" +
    "<p>Ein Punkt gibt es nur, wenn alle Antworten richtig angekreuzt oder richtig nicht angekreuzt sind. Falsch beantwortete Fragen landen automatisch in „Schwierige Fragen“.</p>" +
    '</div>' +
    '<p class="meta">Fragen bis zum nächsten Durchlauf: ' + nextRoundLeft() + " von " + Q.length + "</p>" +
    (msg ? '<p class="warn">' + msg + "</p>" : "") +
    '<label class="sel">Themenbereich<select id="f">' + opts.join("") + "</select></label>" +
    '<style>#mainbtns button{width:100%;padding:18px;font-size:18px}</style><div id="mainbtns" class="nav" style="display:flex;flex-direction:column;gap:12px"><button onclick="startTest($(\'#f\').value)">Test (30 Fragen)</button>' +
    '<button class="ghost" onclick="startPractice($(\'#f\').value)">Alle Fragen üben (' + Q.length + ')</button>' + '<button class="ghost" onclick="startPractice(\'falsch\')">Schwierige Fragen üben (' + loadPool().length + ')</button>' + '<button class="ghost" onclick="vocabOpen()">Vokabeln</button></div></section>' +
    resume + statsCard() + progressCard();
  window.scrollTo(0, 0);
}

// Fingerabdruck des Fragenstands: ändert sich die Reihenfolge oder der Inhalt, passen gespeicherte Ansichten nicht mehr.
function qver() {
  var s = Q.map(function (q) { return q[0] + q[2]; }).join("|"), h = 0;
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Q.length + ":" + h;
}
function validSess() {
  var s = getJ(SESS_KEY, null);
  if (s && s.qv !== qver()) { setJ(SESS_KEY, null); return null; }
  return s;
}

function toggleHelp() {
  var b = document.getElementById("helpbox");
  if (b) b.style.display = b.style.display === "block" ? "none" : "block";
}

function startTestNow(f) {
  var all = pool(f);
  var avail = all;
  if (f !== "falsch") {
    var used = loadUsed();
    avail = all.filter(function (i) { return used.indexOf(i) < 0; });
    if (!avail.length && all.length) {
      // Alle Fragen dieses Bereichs wurden bereits gestellt: neuer Durchlauf.
      var rest = loadUsed().filter(function (i) { return all.indexOf(i) < 0; });
      setJ(USED_KEY, rest);
      avail = all;
    }
  }
  var list;
  if (avail.length >= 30) {
    list = shuffle(avail.slice()).slice(0, 30);
  } else {
    // Weniger als 30 noch nicht gestellte Fragen: mit bereits gestellten auffüllen.
    var fill = shuffle(all.filter(function (i) { return avail.indexOf(i) < 0; }));
    list = shuffle(avail.slice().concat(fill.slice(0, 30 - avail.length)));
  }
  if (!list.length) return home("Für diesen Bereich gibt es keine Fragen.");
  setJ(SESS_KEY, null);
  start("test", list, f);
}
function startPracticeNow(f) {
  var list = shuffle(pool(f));
  if (!list.length) return home("Für diesen Bereich gibt es keine Fragen.");
  setJ(SESS_KEY, null);
  start("practice", list, f);
}
function start(mode, list, f) {
  S = { mode: mode, list: list, i: 0, ans: {}, fb: {}, filter: f, done: false, view: makeViews(list), tid: mode === "test" ? Date.now() : null, qv: qver() };
  screenSwap(function () { show(); });
  window.scrollTo(0, 0);
}
function resume() {
  var sess = validSess();
  if (!sess) return home();
  S = { mode: sess.mode, list: sess.list, i: sess.i, ans: sess.ans || {}, fb: sess.fb || {},
    filter: sess.filter || "all", done: false, view: sess.view || {}, tid: sess.tid || null };
  show();
  window.scrollTo(0, 0);
}
function dropSession() {
  setJ(SESS_KEY, null);
  home();
}
function pause() {
  if (!S.done && S.list.length) {
    setJ(SESS_KEY, { mode: S.mode, list: S.list, i: S.i, ans: S.ans, fb: S.fb, filter: S.filter, view: S.view, tid: S.tid, qv: S.qv || qver() });
  }
  screenSwap(function () { home(); });
}
function tog(k) {
  var qi = S.list[S.i];
  if (S.fb[qi]) return;
  var a = S.ans[qi] || [];
  S.ans[qi] = a.indexOf(k) >= 0 ? a.filter(function (x) { return x !== k; }) : a.concat([k]);
  show();
}
function setNum(v) {
  var qi = S.list[S.i];
  if (S.fb[qi]) return;
  S.ans[qi] = String(v);
  var b = document.getElementById("chk");
  if (b) b.disabled = String(v).trim() === "";
}
function check() {
  var qi = S.list[S.i];
  if (S.fb[qi]) return;
  S.fb[qi] = true;
  var ok = right(qi);
  updatePool(qi, ok, S.filter === "falsch");
  recordAnswer(qi, ok, S.mode === "test" ? S.tid : null);
  S.flash = ok ? "good" : "bad";
  show();
  window.scrollTo(0, document.documentElement.scrollHeight);
}
function go(d) {
  S.i += d;
  S.animate = d > 0 ? "r" : "l";
  show();
  window.scrollTo(0, 0);
}
function show() {
  document.body.className = "quiz";
  markInner();
  ensureVPanel();
  $("#app").classList.remove("shake");
  var qi = S.list[S.i], q = Q[qi], sel = S.ans[qi] || [], fb = S.fb[qi], v = viewOf(qi);
  var st = stats();
  var label = S.mode === "test" ? "Test" : "Üben";
  var h = '<div class="top"><button class="ghost" onclick="pause()">' + (S.mode === "test" ? "Test beenden" : "Üben beenden") +
    '</button><span class="prog">' + label + " · Frage " + (S.i + 1) + " / " + S.list.length + "</span></div>" +
    '<div class="score">Punkte: <b>' + st.ok + " / " + st.c + "</b> · Quote: <b>" + st.pct + " %</b></div>" +
    '<div class="bar"><i style="width:' + ((S.i + 1) / S.list.length * 100) + '%"></i></div>' +
    '<article class="card' + (S.animate ? " q-in-" + S.animate : "") + '"><div class="meta">' + SUBS[q[0]] + "</div>" +
    '<h2>' + q[2] + '</h2><p class="instr">' + instr(qi) + '</p><div class="opts">';
  var m = q[3].length;
  for (var k = 0; k < m; k++) {
    var orig = v.perm ? v.perm[k] : k;
    var cls = "opt", dis = "";
    if (fb) {
      dis = " disabled";
      if (v.c.indexOf(k) >= 0) cls += " good";
      else if (sel.indexOf(k) >= 0) cls += " bad";
    }
    h += '<label class="' + cls + '"><input type="checkbox"' + (sel.indexOf(k) >= 0 ? " checked" : "") +
      dis + ' onchange="tog(' + k + ')"><b>' + L.charAt(k) + "</b><span>" + q[3][orig] + "</span></label>";
  }
  if (q[1] === 2) {
    var nv = typeof S.ans[qi] === "string" ? S.ans[qi].replace(/[^0-9.,\-]/g, "") : "";
    h += '<div class="numwrap"><label>Dein Ergebnis <input id="num" type="number" inputmode="decimal" step="any" value="' +
      nv + '"' + (fb ? " disabled" : "") + ' oninput="setNum(this.value)"> <span>' + (q[7] || "") + "</span></label></div>";
  }
  h += "</div>";
  if (fb) {
    var ok = right(qi);
    var korrekt = q[1] === 2 ? (q[4][0] + " " + (q[7] || "")) : v.c.map(function (x) { return L.charAt(x); }).join(", ");
    h += '<p class="res ' + (ok ? "good" : "bad") + '">' + (ok ? "Richtig beantwortet. +1 Punkt." : "Nicht korrekt. Kein Punkt.") +
      " Korrekte Antworten: " + korrekt + "</p>";
    h += '<p class="expl"><b>Erklärung:</b> ' + (q[5] || "") + "</p>";
    if (!ok) h += '<p class="pooled">In „Schwierige Fragen“ gespeichert.</p>';
  }
  h += '</article><div class="nav">' + hardBtn(qi) + '<button class="ghost" ' + (S.i === 0 ? "disabled" : "") + ' onclick="go(-1)">Zurück</button>';
  if (!fb) h += '<button id="chk" onclick="check()" ' + (sel.length ? "" : "disabled") + ">Prüfen</button>";
  if (fb && S.i < S.list.length - 1) h += '<button onclick="go(1)">Weiter</button>';
  if (S.fb[S.list[S.list.length - 1]]) h += '<button class="ghost" onclick="finish()">Auswertung</button>';
  h += "</div>";
  $("#app").innerHTML = userBar() + h;
  // Bei Zahleneingabe-Fragen steht der Cursor direkt im Feld, solange noch nicht geprüft wurde.
  if (q[1] === 2 && !fb) {
    var numEl = document.getElementById("num");
    if (numEl) numEl.focus({ preventScroll: true });
  }
  if (S.flash === "bad") {
    void $("#app").offsetWidth;
    $("#app").classList.add("shake");
  }
  if (S.flash === "good") {
    document.querySelectorAll(".opt.good").forEach(function (el) { el.classList.add("flash"); });
  }
  // Fortschrittsbalken füllt sich sanft vom alten zum neuen Stand (nur beim Fragewechsel).
  var barEl = document.querySelector(".bar i");
  var target = ((S.i + 1) / S.list.length * 100) + "%";
  if (barEl && S.animate && S.prevBar) {
    barEl.style.transition = "none";
    barEl.style.width = S.prevBar;
    void barEl.offsetWidth;
    barEl.style.transition = "width .3s ease";
    barEl.style.width = target;
  }
  S.prevBar = target;
  S.animate = null;
  S.flash = null;
}
// Manuell in den Wiederholungspool ("Schwierige Fragen") aufnehmen; Zähler für zwei richtige Antworten in Folge startet bei 0.
function hardBtn(qi) {
  var inP = loadPool().indexOf(qi) >= 0;
  return '<button class="ghost" style="margin-right:auto" onclick="addHard()"' + (inP ? " disabled" : "") + ">" +
    (inP ? "Bereits in schwierigen Fragen" : "Zu schwierigen Fragen hinzufügen") + "</button>";
}
function addHard() {
  var qi = S.list[S.i];
  var p = loadPool();
  if (p.indexOf(qi) < 0) p.push(qi);
  var st = getJ("pool-streak", {});
  st[qi] = 0;
  setJ(POOL_KEY, p);
  setJ("pool-streak", st);
  show();
}

function finish() {
  document.body.className = "quiz result";
  markInner();
  var st = stats(), unchecked = S.list.length - st.c;
  if (!S.done) {
    S.done = true;
    if (S.mode === "test") {
      if (st.c >= 30) recordTest(st.c, st.ok, S.tid);
      markUsed();
    }
    setJ(SESS_KEY, null);
  }
  var topic = {};
  S.list.forEach(function (qi) {
    if (!S.fb[qi]) return;
    var hh = Q[qi][0].charAt(0);
    topic[hh] = topic[hh] || [0, 0];
    topic[hh][1]++;
    if (right(qi)) topic[hh][0]++;
  });
  var h = '<section class="card"><h2>Ergebnis</h2>' +
    '<p class="big">' + st.ok + " / " + st.c + " Punkte · " + st.pct + " % richtig</p>" +
    (S.mode === "test" && st.c ? '<p class="verdict ' + (st.pct >= 75 ? "good" : "bad") + '">' + (st.pct >= 75 ? "Bestanden" : "Nicht bestanden") + "</p>" : "") +
    (unchecked ? '<p class="meta">' + unchecked + " Fragen wurden nicht geprüft und zählen nicht.</p>" : "") +
    '<div class="topics">';
  for (var t in topic) {
    h += "<div><span>" + HAUPT[+t - 1] + "</span><b>" + topic[t][0] + " / " + topic[t][1] + "</b></div>";
  }
  h += '</div><div class="nav"><button onclick="startTest(S.filter)">Neuer Test</button>' +
    '<button class="ghost" onclick="home()">Startseite</button></div></section><h3>Auswertung</h3>';
  S.list.forEach(function (qi, k) {
    if (!S.fb[qi]) return;
    var q = Q[qi], good = right(qi), sel = S.ans[qi] || [], v = viewOf(qi);
    h += '<details class="card rev ' + (good ? "good" : "bad") + '"><summary>' + (k + 1) + ". " +
      (good ? "✓" : "✗") + " " + q[2] + ' <span class="meta">' + SUBS[q[0]] + "</span></summary>" +
      '<p class="instr">' + instr(qi) + "</p><ul>";
    for (var j = 0; j < q[3].length; j++) {
      var orig = v.perm ? v.perm[j] : j;
      var c = v.c.indexOf(j) >= 0, s = sel.indexOf(j) >= 0;
      h += '<li class="' + (c ? "good" : (s ? "bad" : "")) + '">' + L.charAt(j) + ") " + q[3][orig] +
        (s ? " [gewählt]" : "") + "</li>";
    }
    if (q[1] === 2) h += '<p class="instr">Deine Eingabe: ' + sel + " · richtig: " + q[4][0] + " " + (q[7] || "") + "</p>";
    h += "</ul>" + '<p class="expl"><b>Erklärung:</b> ' + (q[5] || "") + "</p></details>";
  });
  $("#app").innerHTML = userBar() + h;
  window.scrollTo(0, 0);
}

// Klick irgendwo außerhalb schließt das Hilfe-Popup.
document.addEventListener("click", function (e) {
  var b = document.getElementById("helpbox");
  if (!b || b.style.display !== "block") return;
  if (e.target.closest && (e.target.closest("#helpbox") || e.target.closest("[title='Hinweise']"))) return;
  b.style.display = "none";
});

// Tastatur: Enter und Leertaste lösen „Prüfen“ aus, nach der Prüfung „Weiter“. Auf Buttons greift das normale Verhalten.
// Leertaste im Zahlenfeld und auf den Kontrollkästchen bleibt für die Eingabe frei; Enter gilt dort als Prüfen.
document.addEventListener("keydown", function (e) {
  var cls = document.body.className || "";
  if (cls.indexOf("quiz") < 0 || cls.indexOf("result") >= 0) return;
  if (!S || !S.list || !S.list.length || e.repeat) return;
  var t = e.target || {};
  if (t.id === "vin" || t.tagName === "TEXTAREA") return;
  // Zahlenfelder bleiben für die Eingabe frei.
  var typing = t.tagName === "INPUT" && t.type !== "checkbox";
  // Tasten 1 bis 5 (Zeile oder Ziffernblock) wählen die Antworten A bis E von oben nach unten.
  if (/^[1-5]$/.test(e.key)) {
    var qd = S.list[S.i];
    if (!typing && !S.fb[qd] && Q[qd][1] !== 2 && (+e.key - 1) < Q[qd][3].length) {
      e.preventDefault();
      tog(+e.key - 1);
    }
    return;
  }
  // Pfeil links oder A: zurück. Pfeil rechts oder D: weiter (erst nach der Prüfung).
  if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") {
    if (!typing && S.i > 0) { e.preventDefault(); go(-1); }
    return;
  }
  if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") {
    if (!typing && S.fb[S.list[S.i]] && S.i < S.list.length - 1) { e.preventDefault(); go(1); }
    return;
  }
  // Rücktaste: zurück zur vorherigen Frage.
  if (e.key === "Backspace") {
    if (!typing && S.i > 0) { e.preventDefault(); go(-1); }
    return;
  }
  if (t.tagName === "BUTTON") return;
  var isSpace = e.key === " " || e.key === "Spacebar";
  if (!(e.key === "Enter" || isSpace)) return;
  if (isSpace && t.tagName === "INPUT") return;
  var qi = S.list[S.i];
  if (!S.fb[qi]) {
    var a = S.ans[qi];
    var has = Array.isArray(a) ? a.length > 0 : (typeof a === "string" && a.trim() !== "");
    if (!has) return;
    e.preventDefault();
    check();
  } else if (S.i < S.list.length - 1) {
    e.preventDefault();
    go(1);
  }
});

// Animationen: Folienwechsel nach rechts oder links, respektiert reduzierte Bewegung.
var qStyle = document.createElement("style");
qStyle.textContent = "@keyframes qInR{from{opacity:0;transform:translateX(24px)}to{opacity:1;transform:none}}@keyframes qInL{from{opacity:0;transform:translateX(-24px)}to{opacity:1;transform:none}}.q-in-r{animation:qInR .28s ease-out}.q-in-l{animation:qInL .28s ease-out}@media (prefers-reduced-motion: reduce){.q-in-r,.q-in-l{animation:none}}";
document.head.appendChild(qStyle);

// Übergänge zwischen den Bildschirmen: Fade-through, View Transitions (Titel gleitet mit) und Druckeffekt am Start-Button.
var sStyle = document.createElement("style");
sStyle.textContent = ".fade-out{opacity:0;transition:opacity .2s ease}.fade-in{animation:fadeIn .26s ease-out}@keyframes fadeIn{from{opacity:0}to{opacity:1}}.press{transform:scale(.94);transition:transform .14s ease}#app h1{view-transition-name:app-title}@media (prefers-reduced-motion: reduce){.fade-out{transition:none}.fade-in{animation:none}::view-transition-group(*),::view-transition-old(*),::view-transition-new(*){animation:none!important}}";
document.head.appendChild(sStyle);

function screenSwap(render) {
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) { render(); return; }
  if (document.startViewTransition) { document.startViewTransition(function () { render(); }); return; }
  var app = $("#app");
  app.classList.add("fade-out");
  setTimeout(function () {
    app.classList.remove("fade-out");
    render();
    app.classList.add("fade-in");
    setTimeout(function () { app.classList.remove("fade-in"); }, 300);
  }, 200);
}
function launch(fn) {
  var b = window.event && window.event.target;
  var el = b && b.closest ? b.closest("button") : null;
  if (el) el.classList.add("press");
  setTimeout(fn, 140);
}
function startTest(f) { launch(function () { startTestNow(f); }); }
function startPractice(f) { launch(function () { startPracticeNow(f); }); }

// Vokabelmodul: Kartei mit Töpfen Wiederholung 1 bis 4 und einer Liste "Gelernt".
var VOCAB_START = [
['Versicherungsnehmer','Person, die den Versicherungsvertrag abschließt'],
['Versicherte Person','Person, deren Leben, Gesundheit oder Arbeitsfähigkeit versichert ist'],
['Bezugsberechtigter','Person, die im Leistungsfall die Versicherungsleistung erhalten soll'],
['Widerrufliches Bezugsrecht','Der Versicherungsnehmer kann den Bezugsberechtigten jederzeit ohne dessen Zustimmung ändern'],
['Unwiderrufliches Bezugsrecht','Der Bezugsberechtigte erhält bereits mit der Einräumung einen rechtlich gesicherten Anspruch; der Versicherungsnehmer kann ihn nicht mehr einseitig entziehen'],
['Versicherer','Versicherungsunternehmen, das das Risiko übernimmt und im Versicherungsfall die vereinbarte Leistung erbringt'],
['Versicherungsvermittler','Person oder Unternehmen, das Versicherungsverträge vermittelt oder abschließt'],
['Versicherungsvertreter','Vermittelt im Auftrag eines oder mehrerer Versicherer'],
['Versicherungsmakler','Vermittelt im Auftrag des Kunden und ist nicht an einen einzelnen Versicherer gebunden'],
['Versicherungsvertrag','Rechtliche Vereinbarung zwischen Versicherungsnehmer und Versicherer'],
['Versicherungsschein (Police)','Dokument, das den abgeschlossenen Versicherungsvertrag belegt'],
['Versicherungssumme','Vertraglich vereinbarter Geldbetrag, der im Versicherungsfall als Leistung vorgesehen ist'],
['Versicherungsbeitrag (Prämie)','Geld, das der Versicherungsnehmer regelmäßig oder einmalig an den Versicherer zahlt'],
['Einwilligungserklärung','Ausdrückliche Zustimmung zu einer bestimmten Handlung oder Datenverarbeitung'],
['Abtretung','Übertragung eines Anspruchs auf eine andere Person'],
['Verpfändung','Ein Anspruch wird als Sicherheit für eine Forderung hinterlegt. Anders als bei der Abtretung bleibt der Anspruch beim Inhaber und wird nur belastet.'],
['Vinkulierung','Verfügungen und Vertragsänderungen sind nur mit Zustimmung des Berechtigten möglich (z. B. der Bank bei einer Verpfändung)'],
['Anzeigepflicht','Pflicht des Versicherungsnehmers, relevante Informationen mitzuteilen'],
['Vorvertragliche Anzeigepflicht','Pflicht des Versicherungsnehmers, vor Vertragsschluss alle nach Textform gefragten Umstände vollständig und wahrheitsgemäß anzugeben'],
['Risikolebensversicherung','Versicherung, die ausschließlich das Todesfallrisiko absichert'],
['Kapitallebensversicherung','Kombination aus Todesfallschutz und Kapitalbindung'],
['Fondsgebundene Lebensversicherung','Lebensversicherung, bei der das angesparte Kapital in Investmentfonds angelegt wird'],
['Todesfallleistung','Betrag, den der Versicherer beim Tod der versicherten Person an den Bezugsberechtigten zahlt'],
['Erlebensfallleistung','Betrag, den der Versicherer an die versicherte Person zahlt, wenn sie einen bestimmten Zeitpunkt erlebt'],
['Ablaufleistung','Betrag, den der Versicherer am Ende der Vertragslaufzeit auszahlt'],
['Todesfallschutz','Versicherung, die das finanzielle Risiko des Todes der versicherten Person absichert'],
['Kapitalbildung','Aufbau eines Geldvermögens über einen längeren Zeitraum'],
['Versicherungsdauer','Zeitraum, in dem der Versicherungsschutz besteht'],
['Beitragszahlungsdauer','Zeitraum, in dem der Versicherungsnehmer Beiträge zahlen muss'],
['Beitragsfreistellung','Beitragszahlungen enden, der Vertrag läuft mit verminderter Leistung weiter'],
['Rückkaufswert','Betrag, den der Versicherungsnehmer bei vorzeitiger Kündigung einer kapitalbildenden Lebensversicherung erhält (in der Regel weniger als die eingezahlten Beiträge)'],
['Deckungskapital','Kapital, das der Versicherer für seine künftigen Verpflichtungen aus dem Vertrag zurückstellt'],
['Überschussbeteiligung','Beteiligung des Versicherungsnehmers an Überschüssen des Versicherers (z. B. aus Kapitalanlageergebnissen, geringeren Kosten oder geringeren Leistungen als kalkuliert)'],
['Schlussüberschuss','Zusätzliche Überschussbeteiligung, die am Ende der Vertragslaufzeit berücksichtigt wird'],
['Bewertungsreserven','Nicht realisierte Wertsteigerungen der Kapitalanlagen des Versicherers'],
['Garantiezins','Vertraglich garantierter Zinssatz, mit dem das Guthaben mindestens verzinst wird'],
['Rechnungszins','Zinssatz, den der Versicherer bei der versicherungsmathematischen Kalkulation verwendet'],
['Zillmerung','Verrechnung der Abschlusskosten mit den Beiträgen in den ersten Jahren'],
['Abschlusskosten','Kosten für den Vertragsabschluss, z. B. Vermittlungsprovision, Beratung, Antragsbearbeitung'],
['Verwaltungskosten','Laufende Kosten des Versicherers für die Verwaltung des Vertrags, z. B. Kundenservice, Buchhaltung, Kapitalanlagen'],
['Risikobeitrag','Beitragsanteil, der das versicherte Risiko finanziert'],
['Dynamik','Vertraglich vereinbarte, regelmäßige Erhöhung von Beitrag und Leistung, in der Praxis meist 2 bis 3 % jährlich (Angabe prüfen)'],
['Nachversicherungsgarantie','Recht, die Versicherungssumme ohne erneute Gesundheitsprüfung zu erhöhen, z. B. bei Heirat, Geburt eines Kindes, Immobilienkauf oder Gehaltserhöhung'],
['Gesundheitsprüfung','Prüfung des Gesundheitszustands vor Vertragsabschluss, z. B. durch Gesundheitsfragen, Arztberichte oder Untersuchungen'],
['Risikozuschlag','Zusätzlicher Beitrag wegen eines erhöhten individuellen Risikos'],
['Leistungsausschluss','Regelung, nach der bestimmte Risiken oder Ereignisse nicht versichert sind'],
['Private Rentenversicherung','Versicherung, mit der man eine zusätzliche Altersversorgung aufbauen kann'],
['Klassische Rentenversicherung','Private Rentenversicherung mit sicherheitsorientierter Kapitalanlage und garantierter Kalkulation'],
['Fondsgebundene Rentenversicherung','Private Rentenversicherung, bei der das Guthaben in Investmentfonds angelegt wird'],
['Sofortrente','Die Rentenzahlung beginnt direkt nach der Einmalzahlung'],
['Aufgeschobene Rentenversicherung','Zwischen Vertragsbeginn und Rentenbeginn liegt eine Ansparzeit'],
['Ansparphase','Zeitraum, in dem Beiträge eingezahlt und Kapital aufgebaut wird'],
['Auszahlungsphase','Zeitraum, in dem die vereinbarten Leistungen ausgezahlt werden'],
['Rentenbeginn','Zeitpunkt, zu dem die Rentenzahlungen beginnen'],
['Lebenslange Leibrente','Rentenzahlung, die bis zum Tod der versicherten Person geleistet wird'],
['Abgekürzte Leibrente','Rente, die an das Leben der Person gebunden ist, aber höchstens für einen festgelegten Zeitraum gezahlt wird'],
['Kapitalwahlrecht','Recht, die Rente ganz oder teilweise als Einmalzahlung bei Rentenbeginn zu erhalten'],
['Kapitalauszahlung','Auszahlung der Leistung als Einmalbetrag'],
['Rentenfaktor','Rechengröße, mit der aus dem Vertragsguthaben die monatliche Rente berechnet wird'],
['Rentengarantiezeit','Zeitraum, in dem die Rente auch nach dem Tod der versicherten Person weitergezahlt wird (üblich 5 bis 10 Jahre)'],
['Hinterbliebenenrente','Rentenzahlung, die nach dem Tod der versicherten Person an bestimmte Hinterbliebene gezahlt wird'],
['Beitragsrückgewähr','Vereinbarung, nach der Beiträge bei einem vereinbarten Ereignis, z. B. dem Tod der versicherten Person, zurückgezahlt werden'],
['Überschussrente','Zusätzliche Rente aus der Überschussbeteiligung des Versicherers'],
['Bonusrente','Zusätzliche Rente aus der Überschussbeteiligung, die die vereinbarte Rente erhöht'],
['Dynamische Rente','Rente, die während der Auszahlungsphase regelmäßig steigt'],
['Konstante Rente','Rente, die während der Auszahlungsphase gleich bleibt'],
['Aufschubzeit','Zeitraum zwischen Vertragsbeginn und vereinbartem Rentenbeginn bei einer aufgeschobenen Rentenversicherung'],
['Rentenbezugszeit','Zeitraum, in dem die vereinbarte Rente ausgezahlt wird'],
['Riester-Rente','Staatlich geförderte private Altersvorsorge mit Steuervorteilen und Zulagen'],
['Basisrente','Staatlich geförderte private Altersvorsorge mit Steuervorteilen (Beiträge als Sonderausgaben)'],
['Rürup-Rente','Anderer Name für die Basisrente'],
['Altersvorsorgevertrag','Vertrag, der dem Aufbau einer Altersvorsorge dient'],
['Zulagenberechtigung','Recht, für einen geförderten Altersvorsorgevertrag staatliche Zulagen zu erhalten'],
['Unmittelbare Förderberechtigung','Förderberechtigung aufgrund der eigenen persönlichen Situation'],
['Mittelbare Förderberechtigung','Förderberechtigung aufgrund eines unmittelbar förderberechtigten Ehepartners oder eingetragenen Lebenspartners'],
['Grundzulage','Staatliche Zulage für förderberechtigte Personen im Riester-System (175 Euro jährlich)'],
['Kinderzulage','Staatliche Zulage für förderberechtigte Personen mit Kindern im Riester-System (300 Euro je ab 2008 geborenem Kind)'],
['Berufseinsteigerbonus','Einmalige staatliche Zulage (200 Euro) für den ersten Riester-Vertrag, wenn die Person unter 25 Jahre alt ist'],
['Mindesteigenbetrag','Betrag, den der Sparer selbst einzahlen muss, um die volle Zulage zu erhalten: 4 % des rentenversicherungspflichtigen Vorjahreseinkommens, höchstens 2.100 Euro Gesamtbeitrag abzüglich der Zulagen, mindestens 60 Euro Sockelbetrag'],
['Sonderausgabenabzug','Möglichkeit, bestimmte private Altersvorsorgeaufwendungen vom zu versteuernden Einkommen abzuziehen'],
['Günstigerprüfung','Prüfung, ob der steuerliche Sonderausgabenabzug günstiger ist als die gewährten Zulagen'],
['ZfA','Zentrale Zulagenstelle für Altersvermögen bei der Deutschen Rentenversicherung; verwaltet die staatlichen Altersvorsorgezulagen'],
['Zertifizierung','Staatliche Prüfung und Zulassung eines Altersvorsorgeprodukts zur Förderung'],
['Nachgelagerte Besteuerung','Besteuerung erfolgt nicht in der Ansparphase, sondern in der Auszahlungsphase'],
['Altersvorsorgedepot','Neue staatlich geförderte private Altersvorsorge, die ab 1. Januar 2027 eingeführt wird; ohne Kapitalgarantie'],
['Standarddepot','Einfaches, gesetzlich geregeltes Altersvorsorgeprodukt mit vorgegebener, breit gestreuter Kapitalanlage und Kostendeckel (das staatliche Standarddepot soll voraussichtlich ab Mitte 2027 starten)'],
['Garantieprodukt','Altersvorsorgeprodukt mit Beitragsgarantie von 80 oder 100 % (ab 2027)'],
['Auszahlungsplan','Kapital wird in regelmäßigen Teilbeträgen ausgezahlt'],
['Beitragsgarantie','Zusage, dass zu einem vereinbarten Zeitpunkt mindestens ein vereinbarter Anteil der Beiträge erhalten bleibt'],
['Ertragsanteil','Teil einer privaten lebenslangen Rente, der steuerlich als Einkommen berücksichtigt wird'],
['Ertragsanteilsbesteuerung','Besteuerungsmethode für bestimmte private lebenslange Leibrenten, bei der nur der Ertragsanteil versteuert wird'],
['Halbeinkünfteverfahren','Früheres Besteuerungsverfahren: Gewinnausschüttungen waren nur zur Hälfte steuerpflichtig. Für Privatanleger seit 2009 durch die Abgeltungsteuer ersetzt.'],
['Unterschiedsbetrag','Differenz zwischen Versicherungsleistung und den eingezahlten Beiträgen'],
['Kapitalertragsteuer','Steuer auf Kapitalerträge, die direkt an der Quelle einbehalten wird'],
['Abgeltungsteuer','Pauschale Steuer von 25 % auf Kapitalerträge, zuzüglich Solidaritätszuschlag (5,5 % der Steuer) und ggf. Kirchensteuer'],
['Einkommensteuer','Steuer auf das zu versteuernde Einkommen natürlicher Personen'],
['Erbschaftsteuer','Steuer auf den Vermögenserwerb durch den Tod einer anderen Person'],
['Schenkungssteuer','Steuer auf Vermögensübertragungen unter Lebenden'],
['Freibetrag','Betrag, bis zu dem Einkünfte oder Vermögensübertragungen steuerfrei bleiben'],
['Steuerpflichtiger Ertrag','Teil eines Ertrags, der versteuert werden muss'],
['Steuerfreier Ertrag','Teil eines Ertrags, der nicht versteuert werden muss'],
['Zwölfjahresfrist','Bei Lebensversicherungen mit Vertragsabschluss nach 2004 Voraussetzung für die hälftige Besteuerung der Erträge: der Vertrag muss mindestens 12 Jahre laufen'],
['Mindestalter bei Kapitalauszahlung','Für die hälftige Besteuerung nach § 20 Abs. 1 Nr. 6 EStG: Auszahlung nach Vollendung des 62. Lebensjahres (Vertragsabschluss ab 2012)'],
['§20 EStG','Regelt die Einkünfte aus Kapitalvermögen'],
['§22 EStG','Regelt die sonstigen Einkünfte, u. a. Renten'],
['§10 EStG','Regelt bestimmte Sonderausgaben, z. B. Beiträge zur Basisrente'],
['§10a EStG','Regelt den Sonderausgabenabzug und die Zulagen für Altersvorsorgebeiträge (Riester)'],
['Biometrisches Risiko','Risiko, das mit Lebens- und Gesundheitsmerkmalen zusammenhängt (Tod, Langlebigkeit, Krankheit, Berufsunfähigkeit, Pflegebedürftigkeit)'],
['Langlebigkeitsrisiko','Risiko, länger zu leben, als das eigene Vermögen für die Versorgung reicht'],
['Todesfallrisiko','Risiko, dass die versicherte Person vorzeitig stirbt und Hinterbliebene wirtschaftlich in Schwierigkeiten geraten'],
['Sterbetafel','Statistik, die Sterbewahrscheinlichkeiten angibt'],
['Kollektivprinzip','Mehrere Versicherte bilden eine Risikogemeinschaft; die Beiträge aller dienen dazu, die Leistung an denjenigen zu zahlen, bei dem der Versicherungsfall eintritt'],
['Äquivalenzprinzip','Der Beitrag des Einzelnen muss dem individuellen Risiko entsprechen (risikogerechte Prämie)'],
['Kapitaldeckungsverfahren','Die Beiträge werden angespart; aus dem angesparten Kapital werden die späteren Leistungen finanziert'],
['Umlageverfahren','Die laufenden Beiträge finanzieren die heutigen Leistungen; Ansprüche auf spätere Leistungen entstehen aus den Beiträgen künftiger Generationen (§ 153 SGB VI)'],
['Risikoprüfung','Prüfung des individuellen Risikos der versicherten Person; der Versicherer entscheidet, ob und zu welchen Bedingungen er versichert'],
['Versorgungslücke','Differenz zwischen dem finanziellen Bedarf und den tatsächlichen Einkünften'],
['Drei-Schichten-Modell der AV','Schicht I: Basisversorgung (gesetzliche Rente, Rürup, berufsständische Versorgung); Schicht II: geförderte Altersvorsorge (Riester, bAV); Schicht III: private Kapitalanlage und Vorsorge'],
['Drei-Säulen-Modell der AV','1. Gesetzliche Altersvorsorge, 2. Betriebliche Altersvorsorge, 3. Private Altersvorsorge'],
['Inflationsrisiko','Risiko, dass Geld durch steigende Preise an Kaufkraft verliert'],
['Lebenserwartung','Statistisch erwartete durchschnittliche Lebensdauer einer Person oder Gruppe'],
['Portabilität','Möglichkeit, einen Vertrag oder das angesparte Kapital zu einem anderen Anbieter zu übertragen'],
['Verfügungsbeschränkung','Rechtliche oder vertragliche Einschränkung, die verhindert, dass der Versicherungsnehmer frei über den Vertrag verfügen kann'],
['BU-Rente','Monatliche Zahlung bei anerkannter Berufsunfähigkeit'],
['Leistungsdauer','Zeitraum, in dem die (BU-)Rente gezahlt wird'],
['Karenzzeit','Vereinbarte Wartezeit zwischen Eintritt der Berufsunfähigkeit und Beginn der Rentenzahlung; je länger, desto niedriger der Beitrag (üblich 3 bis 24 Monate, meist 6 bis 12)'],
['Prognosezeitraum','Zeitraum, für den die Berufsunfähigkeit voraussichtlich bestehen muss, damit die Leistung gezahlt wird (meist 6 Monate)'],
['Beitragsbefreiung','Bei Berufsunfähigkeit müssen keine Beiträge mehr gezahlt werden'],
['Abstrakte Verweisung','Verweis auf einen anderen Beruf, den der Berufsunfähige theoretisch noch ausüben könnte'],
['Konkrete Verweisung','Verweis auf einen anderen Beruf, den der Berufsunfähige tatsächlich ausübt'],
['Invalidität','Dauerhafte Beeinträchtigung körperlicher oder geistiger Leistungsfähigkeit'],
['Invaliditätsgrad','Prozentualer Grad der Beeinträchtigung'],
['Invaliditätsleistung','Geldbetrag, der bei Invalidität nach dem Invaliditätsgrad ausgezahlt wird'],
['Gliedertaxe','Tabelle mit Invaliditätsgraden für bestimmte Körperteile und Sinnesorgane'],
['Progression','Überproportionale Erhöhung der Leistung bei hohen Invaliditätsgraden'],
['Grundsumme','Vereinbarte Basisversicherungssumme'],
['Unfallrente','Monatliche Zahlung nach einem Unfall unter bestimmten Voraussetzungen'],
['Todesfallsumme','Vereinbarte Zahlung bei versichertem Unfalltod'],
['Krankenhaustagegeld','Zahlung pro versichertem Aufenthaltstag im Krankenhaus'],
['Übergangsleistung','Finanzielle Überbrückung bei länger anhaltender erheblicher Beeinträchtigung'],
['Eigenbewegung','Verletzung durch eigene Bewegung'],
['Kraftanstrengung','Verletzung durch besondere körperliche Anstrengung'],
['Mitwirkung','Beteiligung von Krankheiten oder Gebrechen an einem Unfall oder den Unfallfolgen'],
['Ausschluss','Ereignisse oder Umstände, für die kein Versicherungsschutz besteht'],
['Unterversicherung','Versicherungssumme liegt unter dem tatsächlichen Wert'],
['Tarifzone','Geografische Risikoeinstufung eines Versicherungsorts'],
['Versicherungsort','Ort, an dem der Hausrat versichert ist'],
['Versicherungswert','Wert, den der versicherte Hausrat haben muss, damit er ausreichend versichert ist (in der Regel der Neuwert)'],
['Neuwert','Betrag, der für die Neubeschaffung eines gleichartigen Gegenstands zu Neupreisen aufzuwenden ist'],
['Zeitwert','Neuwert abzüglich der Wertminderung durch Alter und Abnutzung'],
['Unterversicherungsverzicht','Der Versicherer verzichtet darauf, die Entschädigung wegen Unterversicherung anteilig zu kürzen'],
['Außenversicherung','Versicherungsschutz für Hausrat, der sich vorübergehend außerhalb der Wohnung befindet'],
['Obliegenheiten','Vertraglich oder gesetzlich festgelegte Verhaltenspflichten des Versicherungsnehmers vor und nach einem Versicherungsfall'],
['Schadensminderungspflicht','Pflicht, nach Eintritt eines Schadens alles Zumutbare zu tun, um den Schaden gering zu halten'],
['Selbstbeteiligung','Betrag, den der Versicherungsnehmer im Schadensfall selbst trägt'],
['Entschädigungsgrenze','Höchstbetrag der Entschädigung für einen bestimmten Schaden']
];
function vocabInit() { if (getJ('vocab2', null) === null) setJ('vocab2', VOCAB_START.map(function (x) { return { t: x[0], d: x[1], p: 1 }; })); }
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
var VC = { pot: 1, i: 0, flip: false, edit: null };
var VNAMES = ['1. Wiederholung', '2. Wiederholung', '3. Wiederholung', '4. Wiederholung', 'Abgeschlossene'];
function vocabOpen() { vocabInit(); VC = { pot: 1, i: 0, flip: false, edit: null }; vocabScreen(); }
function vItems(p) { var arr = getJ('vocab2', []), r = []; arr.forEach(function (e, k) { if (e.p === p) r.push(k); }); return r; }
function vocabScreen() {
  document.body.className = 'vocab';
  markInner();
  var arr = getJ('vocab2', []);
  var h = '<div class="userbar"><button class="ghost" onclick="home()">Startseite</button></div><section class="card"><h2>Vokabeln</h2>';
  var missing = [];
  arr.forEach(function (e, k) { if (!e.d) missing.push(k); });
  if (missing.length) {
    h += '<h3>Beschreibungen ergänzen (' + missing.length + ')</h3>';
    missing.forEach(function (k) {
      h += '<div class="vrow"><b>' + esc(arr[k].t) + '</b><textarea data-k="' + k + '" rows="2" style="width:100%"></textarea><div class="nav"><button onclick="vSaveBtn(this)">Beschreibung speichern</button><button class="ghost" onclick="vDel(' + k + ')">Verwerfen</button></div></div>';
    });
  }
  var pots = '';
  for (var p = 1; p <= 5; p++) pots += '<button class="' + (VC.pot === p ? '' : 'ghost') + '" onclick="vPot(' + p + ')">' + VNAMES[p - 1] + ' (' + vItems(p).length + ')</button>';
  h += '<div class="vgrid"><div style="min-width:0">';
  var items = vItems(VC.pot);
  if (VC.pot < 5) {
    if (!items.length) h += '<p class="meta">In diesem Topf sind keine Karten.</p>';
    else {
      if (VC.i >= items.length) VC.i = 0;
      var k = items[VC.i], e = arr[k];
      h += '<div class="vhead"><p class="meta" style="margin:0">Karte ' + (VC.i + 1) + ' von ' + items.length + '</p>' + vDelBtn(k) + '</div>';
      h += '<div id="vcard" onclick="vFlip()" style="cursor:pointer;padding:24px;border:none;background:linear-gradient(rgba(0,0,0,.44),rgba(0,0,0,.44)),url(karte.jpg) center/cover no-repeat;color:#fff;border-radius:12px;min-height:120px">' + (VC.flip ? '' : '<b style="font-size:20px;color:#fff">' + esc(e.t) + '</b>');
      h += VC.flip ? '<p>' + (e.d ? esc(e.d) : '<i>Keine Beschreibung</i>') + '</p>' : '<p class="meta">Zum Umdrehen klicken</p>';
      h += '</div>';
      if (VC.edit === k) h += '<div class="vrow"><textarea data-k="' + k + '" rows="3" style="width:100%">' + esc(e.d) + '</textarea><div class="nav"><button onclick="vSaveBtn(this)">Speichern</button><button class="ghost" onclick="vEdit(null)">Abbrechen</button></div></div>';
      h += '<div class="nav vnav"><button class="ghost" onclick="vNav(-1)">Zurück</button><button class="ghost" onclick="vEdit(' + k + ')">Beschreibung ändern</button>';
      if (VC.flip) h += '<button onclick="vAnswer(true)" style="background:#1e6b3a;border-color:#1e6b3a;color:#fff">Verstanden</button><button onclick="vAnswer(false)" style="background:#800020;border-color:#800020;color:#fff">Noch üben</button>';
      h += '<button class="ghost" onclick="vNav(1)">Weiter</button></div>';
    }
  } else {
    if (!items.length) h += '<p class="meta">Noch keine Begriffe abgeschlossen.</p>';
    items.forEach(function (k) {
      var e = arr[k];
      h += '<div class="vrow"><label><input type="checkbox" data-vk="' + k + '"> <b>' + esc(e.t) + '</b></label> <span class="meta">' + esc(e.d) + '</span> <button class="ghost" onclick="vEdit(' + k + ')">Beschreibung ändern</button> ' + vDelBtn(k) + '</div>';
      if (VC.edit === k) h += '<div class="vrow"><textarea data-k="' + k + '" rows="2" style="width:100%">' + esc(e.d) + '</textarea><div class="nav"><button onclick="vSaveBtn(this)">Speichern</button><button class="ghost" onclick="vEdit(null)">Abbrechen</button></div></div>';
    });
    if (items.length) h += '<div class="nav"><button onclick="vBack()">Ausgewählte zurück in 1. Wiederholung</button></div>';
  }
  h += '</section></div>';
  h += '<div class="vpots">' + pots + '</div></div>';
  $('#app').innerHTML = h;
}
function vPot(p) { VC = { pot: p, i: 0, flip: false, edit: null }; vocabScreen(); }
function vFlip() {
  var el = document.getElementById('vcard');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var toggle = function () {
    VC.flip = !VC.flip; VC.edit = null; vocabScreen();
    var n = document.getElementById('vcard');
    if (n && n.animate && !reduce) n.animate([{ transform: 'perspective(800px) rotateY(-90deg)' }, { transform: 'perspective(800px) rotateY(0deg)' }], { duration: 200, easing: 'ease-out' });
  };
  if (el && el.animate && !reduce) el.animate([{ transform: 'perspective(800px) rotateY(0deg)' }, { transform: 'perspective(800px) rotateY(90deg)' }], { duration: 200, easing: 'ease-in' }).onfinish = toggle;
  else toggle();
}
function vEdit(k) { VC.edit = k; vocabScreen(); }
function vDelBtn(k) {
  if (VC.del === k) return '<button onclick="vDel(' + k + ')" style="background:#8a2a2a;border-color:#8a2a2a;color:#fff">Sicher?</button>';
  return '<button class="ghost" onclick="vAskDel(' + k + ')">Löschen</button>';
}
function vAskDel(k) { VC.del = k; vocabScreen(); }
function vDel(k) {
  var arr = getJ('vocab2', []);
  arr.splice(k, 1);
  setJ('vocab2', arr);
  VC.del = null; VC.edit = null;
  vocabScreen();
}
function vNav(d) { var n = vItems(VC.pot).length; if (!n) return; VC.i = (VC.i + d + n) % n; VC.flip = false; VC.edit = null; vocabScreen(); }
function vAnswer(ok) {
  var items = vItems(VC.pot), k = items[VC.i];
  if (k === undefined) return;
  var arr = getJ('vocab2', []);
  if (ok) arr[k].p = VC.pot >= 4 ? 5 : VC.pot + 1;
  setJ('vocab2', arr);
  if (!ok) VC.i = VC.i + 1;
  VC.flip = false; VC.edit = null;
  vocabScreen();
}
function vSaveBtn(btn) {
  var ta = btn.parentNode.parentNode.querySelector('textarea');
  var k = +ta.getAttribute('data-k');
  var arr = getJ('vocab2', []);
  arr[k].d = String(ta.value || '').trim();
  setJ('vocab2', arr);
  VC.edit = null;
  vocabScreen();
}
function vBack() {
  var arr = getJ('vocab2', []);
  document.querySelectorAll('input[data-vk]:checked').forEach(function (el) { arr[+el.getAttribute('data-vk')].p = 1; });
  setJ('vocab2', arr);
  VC.edit = null;
  vocabScreen();
}
function ensureVPanel() {
  if (document.getElementById('vpanel')) return;
  var p = document.createElement('div');
  p.id = 'vpanel';
  p.innerHTML = '<b>Vokabeln</b><p class="meta">Begriff eintippen und hinzufügen. Die Beschreibung ergänzt du später im Vokabelmodul.</p><input id="vin" type="text" placeholder="Begriff" style="width:100%"><div class="nav"><button onclick="vAdd()">Hinzufügen</button></div><p id="vmsg" class="meta"></p>';
  document.body.appendChild(p);
  var plus = document.createElement('button');
  plus.id = 'vplus';
  plus.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" style="display:block"><path d="M11 2v18M2 11h18" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>';
  plus.title = 'Vokabeln';
  plus.className = 'login-btn';
  plus.onclick = function () {
    p.classList.toggle('vopen');
    if (p.classList.contains('vopen')) { var vi = document.getElementById('vin'); if (vi) vi.focus(); }
    if (plus.animate) plus.animate([{ transform: 'scale(1)' }, { transform: 'scale(.82)' }, { transform: 'scale(1)' }], { duration: 220, easing: 'ease-in-out' });
  };
  document.addEventListener('click', function (e) {
    if (!p.classList.contains('vopen')) return;
    if (p.contains(e.target) || plus.contains(e.target)) return;
    p.classList.remove('vopen');
  });
  document.body.appendChild(plus);
  document.addEventListener('keydown', function (e) {
    if (e.key !== '+' || e.repeat) return;
    if (!document.body.classList.contains('quiz')) return;
    var t = e.target || {};
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
    e.preventDefault();
    plus.click();
  });
  p.querySelector('#vin').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); vAdd(); } });
}
function vAdd() {
  var el = document.getElementById('vin');
  var t = (el.value || '').trim();
  if (!t) return;
  vocabInit();
  var arr = getJ('vocab2', []);
  arr.push({ t: t, d: '', p: 1 });
  setJ('vocab2', arr);
  el.value = '';
  document.getElementById('vpanel').classList.remove('vopen');
  document.getElementById('vmsg').textContent = '„' + t + '“ hinzugefügt (1. Wiederholung).';
}
var vStyle = document.createElement('style');
vStyle.textContent = '#vpanel{display:none;position:fixed;top:80px;right:16px;width:250px;padding:12px;border:1px solid #555;border-radius:10px;background:#111;z-index:4;box-shadow:0 4px 16px rgba(0,0,0,.5)}#vpanel.vopen{display:block}#vplus{display:none;position:fixed;top:16px;right:16px;min-width:0;width:58px;height:58px;border-radius:50%;padding:0;font-size:38px;font-weight:900;line-height:1;border:2px solid #9fd8e0;box-shadow:0 0 14px rgba(159,216,224,.55);z-index:5}body.quiz #vplus{display:flex;align-items:center;justify-content:center;padding:0;box-sizing:border-box}.vrow{margin:10px 0}.vgrid{display:grid;grid-template-columns:minmax(0,1fr) 170px;gap:16px;align-items:start}.vpots{display:flex;flex-direction:column;gap:8px;position:sticky;top:12px}@media (max-width:760px){.vgrid{grid-template-columns:1fr}}';
document.head.appendChild(vStyle);

// Zurück-Taste: bleibt in der App und führt zur Startseite (Test oder Übung wird gespeichert).
var innerMarked = false, ignorePop = false;
function markInner() {
  if (innerMarked) return;
  innerMarked = true;
  history.pushState({ inner: 1 }, "");
}
function leaveInner() {
  if (!innerMarked) return;
  innerMarked = false;
  ignorePop = true;
  history.back();
}
window.addEventListener("popstate", function () {
  if (ignorePop) { ignorePop = false; return; }
  innerMarked = false;
  var cls = document.body.className || "";
  if (cls.indexOf("vocab") >= 0) { home(); return; }
  if (cls.indexOf("result") >= 0) { home(); return; }
  if (cls.indexOf("quiz") >= 0) { pause(); }
});

function loginScreen() {
  document.body.className = "home login";
  $("#app").innerHTML =
    '<div class="login-stage"><h1 class="welcome-title">WILLKOMMEN</h1>' +
    '<div class="login-row"><button class="login-btn" onclick="login(\'Peter\')">Als <b>Peter</b> betreten</button>' +
    '<button class="login-btn" onclick="login(\'Andrii\')">Als <b>Andrii</b> betreten</button></div></div>';
}
function login(n) {
  USER = n;
  try { localStorage.setItem("solitude-user", n); } catch (e) { /* nur für diese Sitzung */ }
  screenSwap(function () { home(); });
}
function logout() {
  USER = "";
  try { localStorage.removeItem("solitude-user"); } catch (e) { /* ignorieren */ }
  screenSwap(function () { loginScreen(); });
}
function userBar() {
  return '<div class="userbar"><span>Angemeldet als <b>' + USER + "</b></span>" +
    '<button class="ghost" onclick="logout()">Abmelden</button></div>';
}

home();
(function () {
  var appEl = document.getElementById('app');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (appEl && appEl.animate && !reduce) appEl.animate([{ transform: 'scale(1.06)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], { duration: 400, easing: 'ease-out' });
})();
