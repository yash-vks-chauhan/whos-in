// The loading and opening motion of the design, as it was drawn. It is the design's own code without the canvas demos:
// wait.tsx runs it from what the site really waits for. Names are short because the design's file is built that way.
import WhosIn from './whosin.js';

const { React: Lib, h: s, live: pe, calm: de, cast: je, layout: rn, write: cn, places: At, order: Wt, shader: na, swell: Dt, colour: ln, glass: _t } = WhosIn.parts;
const ye = () => Lib();

  var He = (t, e = 0, a = 1) => Math.min(a, Math.max(e, t)), Xs = (t) => 1 - Math.pow(1 - He(t), 5), Gt = 36;
  var Qe = class {
    constructor(e, a, n = "rahul") {
      this.s = a;
      let o = this.e = document.createElement("span");
      o.className = "wt-ball", o.style.setProperty("--s", a + "px"), o.innerHTML = `<b></b><i class="gm gm-${n} is-in"></i>`, e.appendChild(o), [this.b, this.i] = o.children, this.i.style.setProperty("--s", a + "px");
    }
    set(e, a, { roll: n = 0, tone: o = 0, z: i = 1, o: c = 1 } = {}) {
      let l = (Math.round(n / (Math.PI * this.s) * Gt) % Gt + Gt) % Gt;
      this.e.style.transform = `translate(${(e - this.s / 2).toFixed(1)}px,${(a - this.s / 2).toFixed(1)}px) scale(${i.toFixed(3)})`, this.e.style.opacity = c, this.b.style.transform = `translateX(${(-l / Gt * 100).toFixed(3)}%)`, this.i.style.opacity = o;
    }
    dye(e) {
      this.who !== e && (this.who = e, this.i.className = `gm gm-${e} is-in`);
    }
  }, un = (t, e) => {
    let a = t.getBoundingClientRect(), n = e.getBoundingClientRect(), o = e.offsetWidth && n.width ? n.width / e.offsetWidth : 1;
    return { x: (a.left - n.left) / o, y: (a.top - n.top + a.height / 2) / o, w: a.width / o, h: a.height / o };
  }, nt = (t, e) => {
    let a = Xs(e);
    t.style.clipPath = e >= 1 ? "none" : `inset(-20% ${(100 * (1 - a)).toFixed(1)}% -20% -6px)`, t.style.opacity = Math.min(1, Math.max(0, e * 2.6));
  };
var ve = { hush: 220, leave: 220, turn: 340, brake: 220, tint: 200, fly: 80, step: 22, trip: 520, reach: 0.3, far: 320, open: 420, slow: 4e3, long: 1e4 }, he = (t, e = 0, a = 1) => Math.min(a, Math.max(e, t)), Re = (t, e, a) => t + (e - t) * a, xt = (t) => 1 - Math.pow(1 - he(t), 3), Mn = (t) => 1 - Math.pow(1 - he(t), 5), ut = (t) => (t = he(t)) < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2, Ut = 36, Ks = ".do,[data-block]", Pa = ["aman", "neha", "priya", "rahul"], jt = (t) => getComputedStyle(t).display, qr = (t) => {
    let e = t.parentElement;
    for (; e && jt(e) === "contents"; ) e = e.parentElement;
    return e;
  }, Zs = (t) => jt(t) === "inline" && !/flex|grid/.test(jt(qr(t))), $r = (t) => /^(BR|svg)$/i.test(t.tagName) || Zs(t), Br = (t) => t.textContent.trim() && !t.matches(".sr,.gm") && Zs(t), Ir = (t) => [...t.childNodes].some((e) => e.nodeType === 3 && e.nodeValue.trim());
  function eo(t, e, a) {
    let n = e.getBoundingClientRect(), o = n.width / (e.clientWidth || n.width) || 1, i = (m) => ({ x: (m.left - n.left) / o, y: (m.top - n.top) / o, w: m.width / o, h: m.height / o }), c = [], l = [], r = [], d = [], p = (m) => {
      let x = i(m.getBoundingClientRect());
      return x.w > 8 && l.push({ el: m, x: x.x + x.w / 2, y: x.y + x.h / 2, r: x.w / 2, who: Pa.find((b) => m.classList.contains("gm-" + b)) || "", fly: !/is-(out|none)/.test(m.className) }), x;
    }, h = (m) => {
      let x = document.createRange(), b = [], g = (w) => {
        if (w = i(w), w.w < 1 || w.h < 4) return;
        let f = w.y + w.h / 2, L = b.find((N) => Math.abs(N.c - f) < Math.max(N.h, w.h) * 0.45);
        if (L) {
          let N = Math.min(L.x, w.x);
          L.w = Math.max(L.x + L.w, w.x + w.w) - N, L.x = N, w.h > L.h && (L.h = w.h, L.c = f);
        } else b.push({ x: w.x, w: w.w, c: f, h: w.h });
      }, v = (w) => {
        for (let f of w.childNodes) f.nodeType === 3 ? f.nodeValue.trim() && (x.selectNodeContents(f), [...x.getClientRects()].forEach(g)) : f.nodeType === 1 && !f.classList.contains("gm") && !f.classList.contains("sr") && (f.classList.contains("wi-roll") ? g(f.getBoundingClientRect()) : v(f));
      };
      return v(m), b;
    }, u = (m) => {
      if (m === e || m.classList.contains("sr") || m.classList.contains("wt") || m.hidden || /^(SCRIPT|STYLE|svg|INPUT|TEXTAREA|LEGEND)$/.test(m.tagName) || a && m.matches(a) || (m.__stage && r.push(m), m.classList.contains("wi-flat"))) return;
      if (m.classList.contains("gm")) {
        p(m);
        return;
      }
      let x = m.getBoundingClientRect();
      if (x.height < 2 && jt(m) !== "contents") return;
      let b = m.matches(".btn"), g = [...m.children];
      if (jt(m) === "contents") {
        g.forEach(u);
        return;
      }
      if (m.classList.contains("wi-roll")) {
        let v = i(x);
        c.push({ el: m, box: v, keep: [], L: [{ x: v.x, w: v.w, c: v.y + v.h / 2, h: v.h }], th: he((parseFloat(getComputedStyle(m).fontSize) || 16) * 0.22 + 4, 7, 18), dark: !!m.closest(Ks) });
        return;
      }
      if (b || Ir(m) || g.length && m.textContent.trim() && (g.every($r) || g.some(Br))) {
        let v = i(x), w = parseFloat(getComputedStyle(m).fontSize) || 16, f = [...m.querySelectorAll(".gm")].map(p), L = b ? [{ x: v.x, w: v.w, c: v.y + v.h / 2, h: v.h }] : h(m);
        if (!L.length) return;
        c.push({ el: m, box: v, keep: f, btn: b, L, th: b ? 10 : he(w * 0.22 + 4, 7, 18), dark: !!m.closest(Ks) });
        return;
      }
      g.forEach(u);
    };
    return u(t), Or(c), t.querySelectorAll("canvas").forEach((m) => {
      !e.contains(m) && !r.some((x) => x.contains(m)) && d.push(m);
    }), { units: c, holes: l, boards: r, own3d: d, W: n.width / o, H: n.height / o, s: o };
  }
  var Or = (t) => {
    let e = [];
    t.forEach((a) => {
      a.btn || a.L.forEach((n, o) => {
        n.hide = o > 0, o || e.push(n);
      });
    }), e.forEach((a) => {
      if (a.w < 74 && a.h < 44) {
        a.hide = true;
        return;
      }
      a.hide = e.some((n) => n !== a && !n.hide && (n.h > a.h + 1 || n.h > a.h - 1 && n.c < a.c - 2) && Math.abs(n.c - a.c) < Math.max(38, n.h * 0.5 + a.h) && n.x < a.x + a.w + 44 && a.x < n.x + n.w + 44);
    });
  }, Je = 520, st = Je / 2, xn = 42e-4, Dr = (t, e, a, n, o) => {
    let i = o * o, c = i * o;
    return t * (2 * c - 3 * i + 1) + e * (c - 2 * i + o) + a * (3 * i - 2 * c) + n * (c - i);
  };
  function to(t, { way: e, view: a, R: n, slim: o, from: i }) {
    let c = t.wires.filter((R) => !R.far && R.w >= 34 && R.c < a), l = [];
    c.forEach((R) => {
      let k = l.at(-1);
      k && R.c - k[0].c < 14 ? k.push(R) : l.push([R]);
    }), l.forEach((R) => R.sort((k, H) => k.x - H.x));
    let r = e === "swing" && t.beads.length && Math.abs(i[0] - t.beads[0].x) < 170, d = Math.min(...c.map((R) => R.x)), p = l.map((R) => R[0]).filter((R) => R.x < d + 60), h = t.cells.filter((R) => R.y < a + 20), u = t.beads, m = [], x = (R) => m.push({ w: R }), b = e === "swing" ? u[0]?.y - 20 : e === "rock" ? u[0]?.y - 40 : h[0]?.y - 20, g = e === "read" || !b && e !== "arrow" ? 7 : e === "swing" ? r ? 0 : 1 : e === "rock" ? 2 : 4, v = p.filter((R) => !b || R.c < b);
    if (e === "arrow") {
      let R = l.find((k) => k.length === 2 && k[1].x - k[0].x - k[0].w < 90 && k[0].h > 26);
      if (R) {
        v.filter((k) => k.c < R[0].c - 10).slice(0, 3).forEach(x);
        for (let k = 0; k < 8; k++) x(R[k % 2]);
      } else v.slice(0, 7).forEach(x);
    } else v.slice(0, g).forEach(x);
    if (e === "hollows") {
      let R = [];
      [...h].sort((k, H) => k.y - H.y).forEach((k) => {
        let H = R.at(-1);
        H && k.y - H[0].y < 30 ? H.push(k) : R.push([k]);
      }), R.slice(0, 3).forEach((k, H) => {
        k.sort((F, Q) => H % 2 ? Q.x - F.x : F.x - Q.x).forEach((F) => m.push({ q: F }));
      });
    }
    if (e === "swing" || e === "rock") {
      let R = m.at(-1)?.w, k = R && R.x + R.w, H = u.map((Q, re) => ({ q: Q, bead: re })), F = H.length;
      e === "rock" && R && F && Math.abs(u[F - 1].x - k) < Math.abs(u[0].x - k) && H.reverse(), m.push(...H);
    }
    if (!m.length && e !== "read") return to(t, { way: "read", view: a, R: n, slim: o, from: i });
    if (!m.length) return null;
    let w = [], f = [], L = [], N = 0, S = i[0], M = i[1], P = 0, z = 0.5, B = 0, T = o ? 0.56 : 0.92, $ = (R) => he(Math.sqrt(2 * (Math.max(0, R) + 14) / xn), 190, 460), I = (R, k, H, F, Q) => {
      w.push({ t0: N, t1: R, x: S, y: M, x1: k, y1: H, v: P, v1: F, z, z1: Q }), N = R, S = k, M = H, P = F, z = Q;
    };
    return m.forEach((R, k) => {
      let H = m[k + 1];
      if (R.q) {
        let E = R.q.y - (R.bead == null ? n * 0.3 : 0), C = R.bead == null ? 1 : R.q.r / n, W = k ? st : $(E - M), K = m[k - 1]?.w ? Math.max(st, $(E - M)) : W;
        I(N + (m[k - 1]?.w ? K : W), R.q.x, E, H?.q ? (H.q.x - R.q.x) / st * 0.9 : 0, C), B = Math.ceil(N / st), f.push({ t: N, x: S, y: M, r: R.q.r, bead: R.bead }), R.bead != null && (L[R.bead] = N);
        return;
      }
      let F = R.w, Q = F.c - n, re = R.th || $(Q - M), le = 10, U = F.x + le, y = F.x + F.w - le, O = S + P * re * 0.55, A = he(k ? O : Math.max(F.x + le, Math.min(i[0], F.x + F.w * 0.3)), U, y), q = k ? Math.sign(P) || (A < (U + y) / 2 ? 1 : -1) : 1;
      (q > 0 ? y - A : A - U) < Math.min(90, F.w * 0.55) && (q = -q), e === "arrow" && H?.w && Math.abs(H.w.c - F.c) < 4 && (q = Math.sign(H.w.x - F.x)), e === "rock" && H?.q && (q = 1);
      let J = Math.sign(P) === q && Math.abs(O - A) < 30;
      I(N + re, A, Q, J ? P * 0.7 : 0, 1);
      let ce = q > 0 ? F.x + F.w : F.x, Z = Math.abs(ce - A), ue = H ? H.q ? H.q.y : H.w.c - n : Q + 200, ne = H?.w ? $(ue - Q) : H ? Math.max(st, $(ue - Q)) : 380;
      H?.w && (H.th = ne);
      let V = Math.max(1, Math.round((Z / T + ne) / st)), G = Math.max(70, V * st - ne), D = N, j = S, se = P, ee = q * Math.min(1.35 * Z / G, 1.15, o ? H ? Math.max(0.15, (q > 0 ? t.W - ce : ce) / (0.148 * ne)) : 0.1 : 9);
      R.roll = { t0: D, t1: N + G, x: j, x1: ce, v: se, v1: ee, y: Q, w: F }, w.push({ ...R.roll, roll: true, z: 1 }), F.runs.push(R.roll), N += G, S = ce, P = ee;
    }), u.length && L.length ? { seg: w, hits: f, len: 1 / 0, last: N, left0: L } : (w.push({ t0: N, t1: N + 380, x: S, y: M, x1: S + P * 190, y1: M + 210, v: P, v1: P * 0.3, z: 1, z1: 0.6, out: true }), { seg: w, hits: f, len: Math.ceil((N + 380) / st) * st, last: N, left0: L });
  }
  var _r = (t, e, a, n) => {
    let o = Math.min(n / 2, a / 2);
    return `M${(t + o).toFixed(1)} ${e.toFixed(1)}h${(a - 2 * o).toFixed(1)}a${o.toFixed(1)} ${o.toFixed(1)} 0 0 1 0 ${(2 * o).toFixed(1)}h${(2 * o - a).toFixed(1)}a${o.toFixed(1)} ${o.toFixed(1)} 0 0 1 0 ${(-2 * o).toFixed(1)}Z`;
  }, Fa = "http://www.w3.org/2000/svg", Wr = 0, Gr = (t) => {
    let e = t.closest(".app") || document.body;
    for (let a of e.querySelectorAll(".wi-top .wi-way,.wi-mark,.fr-brand svg")) {
      let n = a.getBoundingClientRect(), o = a.matches(".wi-way") && a.parentElement.querySelector("[aria-current]")?.getBoundingClientRect();
      if (!(n.width < 4 || n.top > 140 || a.matches(".wi-way") && !o)) return o ? [o.left + o.width / 2, n.top + n.height / 2] : [n.right - n.height * 0.24, n.top + n.height / 2];
    }
    return null;
  }, Xt = class {
    constructor(e, a, n = {}) {
      this.root = e, this.base = a, this.o = n, this.slim = innerWidth < 700, this.R0 = this.slim ? 13 : 16, this.build();
    }
    el(e, a = "span") {
      let n = document.createElement(a);
      return n.className = e, this.base.appendChild(n), n;
    }
    build() {
      let { root: e, base: a, o: n, R0: o } = this;
      e.classList.remove("wt-go"), e.classList.add("wt-on");
      let i = this.m = eo(e, a, n.known), c = a.getBoundingClientRect();
      this.view = n.view || innerHeight;
      let l = this.view - (this.slim ? 110 : 30);
      i.boards.forEach((M) => {
        M.__stage.hold?.();
      }), i.own3d.forEach((M) => {
        M.style.transition = "", M.style.opacity = 0;
      }), i.cells = i.boards.flatMap((M) => {
        let P = M.__stage.hollows?.() || [], z = M.getBoundingClientRect();
        return P.map((B) => ({ x: B.x + (z.left - c.left) / i.s, y: B.y + (z.top - c.top) / i.s, r: B.r, board: M }));
      }), i.beads = n.way === "swing" ? i.holes.filter((M) => M.el.closest(".wi-bead")) : n.way === "rock" ? i.holes.filter((M) => M.r > (this.slim ? 15 : 20)) : [], i.beads = i.beads.filter((M) => M.y < this.view - 20);
      let r = e.querySelectorAll(".wi-bead").length ? "swing" : "";
      i.units.forEach((M) => {
        M.el.style.clipPath = "inset(50%)";
      }), i.holes.forEach((M) => M.el.classList.add("wt-e"));
      let d = "wtl" + ++Wr, p = n.way === "swing" || n.way === "rock", h = this.el("wt-lines", "div");
      this.n = p ? 1 : 4;
      let u = (M) => Array.from({ length: this.n }, (P, z) => M(z)).join(""), m = this.B = this.slim ? 100 : 170;
      h.innerHTML = `<svg xmlns="${Fa}" width="${i.W}" height="${i.H.toFixed(0)}" viewBox="0 0 ${i.W} ${i.H.toFixed(0)}" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><defs>${u((M) => `<radialGradient id="${d + M}" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="${m}"><stop offset="0" stop-color="#ff5a2b"/><stop offset=".3" stop-color="#e35bd0"/><stop offset=".6" stop-color="#2f56ff" stop-opacity=".85"/><stop offset=".82" stop-color="#b4dc14" stop-opacity=".5"/><stop offset="1" stop-color="#b4dc14" stop-opacity="0"/></radialGradient>`)}</defs><g class="wt-lo"></g><g class="wt-do"></g>${u((M) => `<path class="wt-glow" stroke="url(#${d + M})"/>`)}</svg>`, this.svg = h.firstElementChild;
      let [, x, b, ...g] = this.svg.children, v = [...this.svg.querySelectorAll("radialGradient")], w = (M) => {
        let P = document.createElementNS(Fa, "path");
        return (M ? b : x).appendChild(P), P;
      };
      i.wires = i.units.flatMap((M) => (M.W = M.btn ? [{ u: M, btn: true, x: M.L[0].x, w: M.L[0].w, c: M.L[0].c, h: M.L[0].h }] : M.L.filter((P) => !P.hide).map((P) => ({ u: M, x: P.x, w: Math.max(6, P.w), c: P.c, h: P.h })), M.W.forEach((P) => {
        P.p = w(M.dark), P.far = P.c > this.view + 40, P.runs = [];
      }), M.W)).sort((M, P) => M.c - P.c || M.x - P.x);
      let f = i.wires, L = Gr(a), N = L ? [(L[0] - c.left) / i.s, (L[1] - c.top) / i.s] : [(i.wires[0]?.x || 60) + 30, -60];
      if (this.home = N, this.run = to({ ...i, wires: f.filter((M) => !M.btn) }, { way: n.way || "read", view: l, R: o, slim: this.slim, from: N }), n.from) {
        let M = n.from.map((B) => ({ x: (B.x - c.left) / i.s, w: B.w / i.s, c: (B.c - c.top) / i.s })), P = f.filter((B) => !B.btn && !B.far);
        P.forEach((B) => {
          B.from = M.reduce((T, $) => {
            let I = Math.abs($.c - B.c) + Math.abs($.x - B.x) * 0.8 + Math.abs($.w - B.w) * 0.15;
            return I < T.d ? { f: $, d: I } : T;
          }, { d: 1e9 }).f;
        });
        let z = new Set(P.map((B) => B.from));
        this.gone = M.filter((B) => !z.has(B)).map((B) => ({ ...B, p: w(false) }));
      }
      let S = n.was;
      S && (this.run = S.run, this.home = S.home), this.beads = i.beads.map((M) => {
        let P = new Qe(a, M.r * 2, M.who || "rahul");
        return P.set(M.x, M.y, { o: 0 }), { q: M, r: P };
      }), !S && this.run && this.run.len < 1 / 0 && (this.run.len = Math.max(this.run.len, 8 * Je)), this.balls = g.map((M, P) => {
        let z = new Qe(a, o * 2, Pa[P]);
        return z.set(0, 0, { o: 0 }), { r: z, glow: M, grad: v[P], late: P * 2 * Je };
      }), this.root.setAttribute("aria-busy", "true"), S && (this.lt = S.lt, this.balls.forEach((M, P) => {
        let z = S.balls[P];
        z && (M.lag = z.lag, M.n = z.n, M.o = z.o);
      }));
    }
    get lines() {
      let e = this.base.getBoundingClientRect(), a = this.m.s;
      return this.m.wires.filter((n) => !n.btn && !n.far && !n.off).map((n) => ({ x: n.x * a + e.left, w: n.w * a, c: n.c * a + e.top }));
    }
    where(e, a = 0) {
      e -= a * 2 * Je;
      let n = this.run;
      if (!n) return { x: this.home[0], y: this.home[1], z: 1, o: 0, u: 0, n: 0 };
      let o = e - ve.hush - 60, i = 0;
      if (o < 0) return { x: this.home[0], y: this.home[1], z: 0.5, o: 0, u: o, n: i };
      if (n.len < 1 / 0 && (i = Math.floor(o / n.len), o -= i * n.len), o > n.last && n.len === 1 / 0) {
        let u = n.hits.at(-1);
        return { x: u.x, y: u.y, z: 1, o: 0, u: o, n: i };
      }
      let c = n.seg[0];
      for (let u of n.seg) u.t0 <= o && (c = u);
      let l = c.t1 - c.t0, r = he((o - c.t0) / l), d = Dr(c.x, c.v * l, c.x1, c.v1 * l, r);
      if (c.roll) return { x: d, y: c.y + this.sag(c.w, o, d), z: 1, o: 1, u: o, n: i, wire: c.w };
      let p = r * l, h = (c.y1 - c.y) / l - xn * l / 2;
      return { x: d, y: c.y + h * p + xn * p * p / 2, z: Re(c.z, c.z1, c.t0 ? r : xt(r)), o: c.out ? 1 - r * r : c.t0 ? 1 : he(r * 5), u: o, n: i };
    }
    sag(e, a, n) {
      let o = e.runs.find((r) => a >= r.t0 && a <= r.t1);
      if (!o) return 0;
      let i = a - o.t0, c = he((n - e.x) / e.w);
      return (this.slim ? 4.5 : 6) * Math.min(1, e.w / 150) * (0.16 + 3.36 * c * (1 - c)) * (1 - Math.exp(-i / 95) * Math.cos(i / 210 * 2 * Math.PI));
    }
    ring(e, a) {
      let n = 0, o = this.run.len, i = (this.slim ? 3 : 4.4) * Math.min(1, e.w / 200);
      for (let c of e.runs) for (let l of this.balls) {
        let r = a - ve.hush - 60 - l.late - c.t1;
        r <= 0 || (o < 1 / 0 && (r %= o), r < 1500 && (n += i * Math.exp(-r / 300) * Math.sin(r / 128 * 2 * Math.PI)));
      }
      return n;
    }
    draw(e, a = -1) {
      let { m: n, B: o } = this, i = !!this.o.from, c = a < 0 ? e : e - a, l = this.lt == null ? 0 : Math.max(0, e - this.lt), r = (h) => h.toFixed(1);
      this.lt = e, a >= 0 && !this.arrived && this.arrive(c);
      let d = this.balls.map((h, u) => {
        let m = this.where(c, u), { x, y: b } = m;
        if (a >= 0) {
          let w = this.where(c + 24, u), f = he(a / ve.brake), L = ve.brake * (f - f * f + f * f * f / 3);
          w.o && m.o && w.n === m.n && (x += (w.x - x) / 24 * L, b += (w.y - b) / 24 * L);
        }
        let g = a >= 0 ? he((a - ve.fly) / 110) : 0;
        h.r.set(x, b, { roll: x, z: m.z * (1 - 0.5 * g), o: m.o * (1 - he((g - 0.5) * 2)), tone: a >= 0 ? he(a / ve.tint) : 0 });
        let v = l ? 1 - Math.exp(-l / 60) : 1;
        return h.lag = h.lag && m.n === h.n && h.o ? [Re(h.lag[0], x, v), Re(h.lag[1], b, v)] : [x, b], h.n = m.n, h.o = m.o, h.lit = [], { ...m, x, y: b };
      }), p = this.o.was;
      for (let h of n.wires) {
        if (h.off) continue;
        let u = h.x, m = h.w, x = h.c, b = 1;
        if (h.from) {
          let f = ut(p ? a / 160 : (e - Math.min(h.c, this.view) * 0.1) / ve.turn);
          u = Re(h.from.x, h.x, f), m = Re(h.from.w, h.w, f), x = Re(h.from.c, h.c, f);
        } else {
          let f = xt((e - (i ? 0 : ve.hush) - Math.min(h.c, this.view) * 0.22) / 420);
          if (f <= 0 && a < 0) {
            h.p.style.opacity = 0;
            continue;
          }
          h.btn ? b = f : m *= f;
        }
        if (a >= 0 && this.open(h, a, u, m, x)) continue;
        if (h.o !== b && (h.p.style.opacity = h.o = b), h.btn) {
          let f = _r(u + 1, x - h.h / 2 + 1, m - 2, h.h - 2);
          h.d !== f && h.p.setAttribute("d", h.d = f);
          continue;
        }
        let g = a < 0 ? d.find((f) => f.wire === h) : null, v = a < 0 && !h.far ? this.ring(h, e) : 0, w;
        if (g) {
          let f = this.sag(h, g.u, g.x), L = Math.max(0, Math.min(8, g.x - u)), N = Math.max(0, Math.min(8, u + m - g.x));
          w = `M${r(u)} ${r(x)}L${r(g.x - L)} ${r(x + f * 0.86)}Q${r(g.x)} ${r(x + f * 1.14)} ${r(g.x + N)} ${r(x + f * 0.86)}L${r(u + m)} ${r(x)}`;
        } else w = Math.abs(v) > 0.12 ? `M${r(u)} ${r(x)}Q${r(u + m / 2)} ${r(x + 2 * v)} ${r(u + m)} ${r(x)}` : `M${r(u)} ${r(x)}h${r(m)}`;
        if (h.d !== w && h.p.setAttribute("d", h.d = w), !h.far) for (let f of this.balls) f.o && Math.abs(x - f.lag[1]) < o && u < f.lag[0] + o && u + m > f.lag[0] - o && f.lit.push(w);
      }
      if (this.gone?.forEach((h) => {
        let u = ut((p ? a : e) / 200), m = h.w * (1 - u);
        h.p.style.opacity = u >= 1 ? 0 : 1, h.p.setAttribute("d", `M${r(h.x + (h.w - m) / 2)} ${r(h.c)}h${r(m)}`);
      }), this.balls.forEach((h, u) => {
        let m = d[u].o * (a < 0 ? 1 : 1 - he(a / 240));
        !m && !h.on || (h.on = m, h.glow.setAttribute("d", h.lit.join("") || "M0 0"), h.glow.style.opacity = m, h.grad.setAttribute("cx", r(h.lag[0])), h.grad.setAttribute("cy", r(h.lag[1])));
      }), a < 0) {
        let h = e - ve.hush - 60;
        return this.beads.forEach((u, m) => {
          let x = this.bead(u, m, h);
          u.r.set(x[0], x[1], { roll: x[0], o: x[2] });
        }), false;
      }
      return this.settle(a), a >= this.end;
    }
    bead(e, a, n) {
      let o = this.run?.left0[a], i = n - o, c = e.q;
      if (!(i >= 0)) return [c.x, c.y, 0];
      let l = ut(i / 700);
      if (this.o.way === "swing") return [c.x + (this.slim ? 44 : 104) * l * Math.sin(i / (4 * Je) * 2 * Math.PI), c.y, 1];
      let r = l * Math.sin(i / (2 * Je) * 2 * Math.PI);
      return [c.x - c.r * 0.34 * r, c.y + c.r * 0.3 * r * Math.sign(r || 1) * 0.55, 1];
    }
    arrive(e) {
      this.arrived = true;
      let { m: a } = this, n = e - ve.hush - 60;
      if (this.B0 = this.beads.map((r, d) => {
        let p = this.bead(r, d, n), h = this.bead(r, d, n + 16);
        return { x: p[0], y: p[1], o: p[2], vx: (h[0] - p[0]) / 16, vy: (h[1] - p[1]) / 16, who: r.q.who };
      }), this.n === 1) {
        let r = this.B0.findIndex((d) => !d.o);
        this.balls[0].who = a.beads[r < 0 ? 0 : r]?.who || "aman", this.balls[0].r.dye(this.balls[0].who);
      }
      this.src = this.balls.map((r, d) => {
        let p = this.where(e, d), h = this.where(e + 24, d), u = h.o && p.o && h.n === p.n ? ve.brake / 3 / 24 : 0;
        return { x: p.x + (h.x - p.x) * u, y: p.y + (h.y - p.y) * u, o: p.o, who: this.balls[d].who || Pa[d] };
      }).filter((r) => r.o), this.B0.some((r) => r.o) && this.src.push(...this.B0.filter((r) => r.o)), this.src.length || (this.src = [{ x: this.home[0], y: this.home[1], z: 0.5 }]);
      let o = (r, d) => this.src.reduce((p, h) => Math.min(p, Math.hypot(r - h.x, d - h.y)), 1e9), i = (r, d) => this.src.find((p) => p.who === d) || this.src.reduce((p, h) => Math.hypot(r.x - h.x, r.y - h.y) < Math.hypot(r.x - p.x, r.y - p.y) ? h : p);
      a.units.forEach((r) => {
        let d = r.L[0], p = Math.min(...this.src.map((h) => Math.hypot(he(h.x, d.x, d.x + d.w) - h.x, d.c - h.y)));
        r.wait = 40 + Math.min(ve.far, p * ve.reach);
      }), this.root.classList.add("wt-go");
      {
        let r = this.base.getBoundingClientRect();
        a.holes.forEach((d) => {
          let p = d.el.getBoundingClientRect();
          d.x = (p.left + p.width / 2 - r.left) / a.s, d.y = (p.top + p.height / 2 - r.top) / a.s;
        });
      }
      a.holes.forEach((r) => {
        r.y > this.view - 6 && r.el.classList.remove("wt-e");
      }), this.beads.forEach((r, d) => {
        r.a = this.B0[d], r.mine = !!r.a.o;
        let p = r.q.el.closest(".wi-wire");
        if (p && r.mine) {
          r.bar = p.querySelector("i"), r.was = [r.bar.style.left, r.bar.style.right], r.zero = parseFloat(p.closest(".wi-wires").style.getPropertyValue("--zero")) / 100;
          let h = p.getBoundingClientRect(), u = this.base.getBoundingClientRect();
          r.x0 = (h.left - u.left) / a.s, r.w = h.width / a.s, r.q.x = r.x0 + r.w * parseFloat(r.q.el.closest(".wi-bead").style.left) / 100;
        }
      });
      let c = new Set(this.beads.filter((r) => r.mine).map((r) => r.q)), l = a.holes.filter((r) => r.fly && !c.has(r) && r.y <= this.view - 6).sort((r, d) => o(r.x, r.y) - o(d.x, d.y));
      this.flight = l.map((r, d) => {
        let p = this.el(`gm ${r.who ? "gm-" + r.who : ""} is-in wt-f`);
        return p.style.setProperty("--s", r.r * 2 + "px"), { q: r, e: p, wait: ve.fly + Math.min(d, 16) * ve.step, P: i(r, r.who) };
      }), this.flight.forEach((r) => {
        r.d = Math.hypot(r.q.x - r.P.x, r.q.y - r.P.y), r.dur = ve.trip + Math.min(300, r.d * 0.3);
      }), a.own3d.forEach((r) => {
        r.style.transition = "opacity .46s ease-out", r.style.opacity = "";
      }), a.boards.forEach((r) => {
        let d = r.getBoundingClientRect(), p = this.base.getBoundingClientRect();
        r.__stage.burst?.(Pa.map((h) => {
          let u = i({ x: (d.left + d.width / 2 - p.left) / a.s, y: (d.top - p.top) / a.s }, h);
          return [u.x - (d.left - p.left) / a.s, u.y - (d.top - p.top) / a.s];
        }), 0, this.R0);
      }), this.end = Math.max(...a.units.map((r) => r.wait + ve.open), ...this.flight.map((r) => r.wait + r.dur), ...this.beads.map((r, d) => d * 50 + ve.trip + 160), 0) + 40;
    }
    open(e, a, n = e.x, o = e.w, i = e.c) {
      let c = (a - e.u.wait - 20) / ve.open;
      if (c <= 0) return false;
      if (c >= 1) return e.off = true, e.p.style.opacity = 0, true;
      if (e.btn) return e.p.style.opacity = 1 - he(c * 1.6), true;
      let l = Js(c), r = Math.min(n + o, n + 10 + o * l), d = (p) => p.toFixed(1);
      return e.p.style.opacity = 1 - he((c - 0.5) * 2.6), e.p.setAttribute("d", `M${d(r)} ${d(i)}h${d(Math.max(0.1, n + o - r))}`), true;
    }
    settle(e) {
      for (let a of this.m.units) {
        if (a.done) continue;
        let n = (e - a.wait - 20) / ve.open;
        if (n >= 1) {
          a.done = true, a.el.style.clipPath = a.el.style.opacity = "";
          continue;
        }
        n <= 0 || ao(a, Js(n));
      }
      for (let a of this.flight) {
        if (a.done) continue;
        let n = (e - a.wait) / a.dur;
        if (n >= 1) {
          a.done = true, a.q.el.classList.remove("wt-e"), a.e.remove();
          continue;
        }
        if (n <= 0) {
          a.e.style.opacity = 0;
          continue;
        }
        // On Costs the bead can still be on its way to its amount when the flight begins.
        let W = a.q.el.closest(".wi-bead"), B = W && W.closest(".wi-wire").getBoundingClientRect();
        W && (a.q.x = (B.left - this.base.getBoundingClientRect().left + B.width * parseFloat(W.style.left) / 100) / this.m.s);
        let o = ut(n) * 0.35 + xt(n) * 0.65, i = Re(a.P.x, a.q.x, o), c = Re(a.P.y, a.q.y, o) - Math.sin(Math.PI * he(n)) * (10 + a.d * 0.08), l = Re(Math.min(1, this.R0 / a.q.r), 1, xt(n * 1.3));
        a.e.style.opacity = he(n * 12), a.e.style.transform = `translate(${(i - a.q.r).toFixed(1)}px,${(c - a.q.r).toFixed(1)}px) scale(${l.toFixed(3)})`;
      }
      this.beads.forEach((a, n) => {
        if (a.done) return;
        if (!a.mine) {
          a.done = true, a.r.e.style.opacity = 0;
          return;
        }
        let o = ve.trip + 120, i = (e - n * 50) / o, c = a.a;
        if (i >= 1) {
          a.done = true, a.q.el.classList.remove("wt-e"), a.r.e.remove(), a.bar && Qs(a);
          return;
        }
        let l = he(i), r = i < 0 ? c.x + c.vx * e : Vs(c.x + c.vx * Math.min(e, n * 50), c.vx * o, a.q.x, l), d = Vs(c.y, c.vy * o, a.q.y, l);
        if (a.r.set(r, d, { roll: r, tone: he((e - n * 50) / ve.tint) }), a.bar) {
          let p = he((r - a.x0) / a.w), h = (a.q.x - a.x0) / a.w > a.zero ? p > a.zero : p < a.zero, u = a.bar.style;
          u.transition = "none", u.opacity = he((e - 60) / 160), u.left = (100 * (h ? Math.min(p, a.zero) : a.zero)).toFixed(2) + "%", u.right = (100 - 100 * (h ? Math.max(p, a.zero) : a.zero)).toFixed(2) + "%";
        }
      });
    }
    done(e) {
      let { m: a, root: n, base: o } = this;
      this.beads.forEach((i) => {
        i.bar && Qs(i);
      }), a.boards.forEach((i) => i.__stage?.free?.()), a.own3d.forEach((i) => {
        i.style.opacity = "";
      }), a.units.forEach((i) => {
        i.el.style.clipPath = i.el.style.opacity = "";
      }), a.holes.forEach((i) => i.el.classList.remove("wt-e")), n.classList.remove("wt-on", "wt-go"), n.removeAttribute("aria-busy"), [...o.children].forEach((i) => {
        !i.dataset.stay && !(e && i.classList.contains("wt-cap")) && i.remove();
      });
    }
  }, Qs = (t) => {
    let e = t.bar.style;
    [e.left, e.right] = t.was, e.transition = e.opacity = "", t.bar = null;
  }, Vs = (t, e, a, n) => {
    let o = 1 - Math.pow(1 - n, 4);
    return t + (a - t) * o + e * n * Math.pow(1 - n, 4);
  }, Js = (t) => (t = he(t), t * t * (3 - 2 * t) * 0.35 + (1 - Math.pow(1 - t, 2.6)) * 0.65), ao = (t, e) => {
    let a = t.el.style;
    if (e >= 1) {
      a.clipPath = a.opacity = "";
      return;
    }
    if (a.opacity = t.btn ? he(e * 1.1) : he(e * 2.4), t.btn) {
      a.clipPath = "";
      return;
    }
    let n = t.box, o = (r) => r.toFixed(1) + "px", i = Math.min(...t.L.map((r) => r.x)) - n.x, c = Math.max(...t.L.map((r) => r.x + r.w)) - n.x, l = Re(i - 4, c + 40, e);
    a.clipPath = `polygon(-40px -40px,${o(l)} -40px,${o(l - 18)} ${o(n.h + 40)},-40px ${o(n.h + 40)})`;
  }, Ra = class {
    constructor(e, a) {
      this.root = e, this.base = a;
      let n = this.m = eo(e, a, ""), o = a.getBoundingClientRect(), i = innerHeight;
      n.units.forEach((l) => {
        l.see = l.box.y * n.s + o.top < i && (l.box.y + l.box.h) * n.s + o.top > 0;
      }), this.w = n.units.filter((l) => l.see && !l.btn).flatMap((l) => l.L.filter((r) => !r.hide).map((r) => ({ x: r.x, w: r.w, c: r.c, u: l }))).filter((l) => {
        let r = l.c * n.s + o.top;
        return r > 60 && r < i;
      }).sort((l, r) => l.c - r.c || l.x - r.x), this.lines = this.w.map((l) => ({ x: l.x * n.s + o.left, w: l.w * n.s, c: l.c * n.s + o.top }));
      let c = this.e = document.createElement("div");
      c.className = "wt-lines", c.innerHTML = `<svg xmlns="${Fa}" width="${n.W}" height="${n.H.toFixed(0)}" fill="none" stroke-width="2" stroke-linecap="round"><g class="wt-lo"><path/></g></svg>`, a.appendChild(c), this.p = c.querySelector("path"), this.p.setAttribute("d", this.w.map((l) => `M${l.x.toFixed(1)} ${l.c.toFixed(1)}h${l.w.toFixed(1)}`).join("") || "M0 0"), this.kids = [...e.children].filter((l) => l !== a && !l.contains(a));
    }
    draw(e) {
      let a = he(e / ve.leave), n = 1 - Math.pow(a, 2.2);
      this.m.units.forEach((i) => {
        i.see && ao(i, n);
      }), this.p.style.opacity = he(a * 3), this.p.setAttribute("d", this.w.map((i) => {
        let c = i.x + i.w * n;
        return `M${c.toFixed(1)} ${i.c.toFixed(1)}h${Math.max(0.1, i.x + i.w - c).toFixed(1)}`;
      }).join("") || "M0 0");
      let o = 1 - he((a - 0.5) / 0.5);
      return this.kids.forEach((i) => {
        i.style.opacity = o;
      }), a >= 1;
    }
    done() {
      this.m.units.forEach((e) => {
        e.el.style.clipPath = e.el.style.opacity = "";
      }), this.kids.forEach((e) => {
        e.style.opacity = "";
      }), this.e.remove();
    }
  }, vn = class {
    constructor(e) {
      let a = this.e = document.createElement("div");
      a.className = "wt-cap", a.innerHTML = '<span class="wt-lane"><span class="wt-ball"><b></b><i class="gm gm-rahul is-in"></i></span></span><p></p><button type="button" class="quiet"></button>', e.appendChild(a), this.p = a.querySelector("p"), this.b = a.querySelector("button"), this.ball = a.querySelector(".wt-ball"), this.strip = a.querySelector("b"), this.tone = a.querySelector("i");
    }
    draw(e, a, n, o = 0, i = 0) {
      this.text !== e && (this.text = e, this.p.textContent = e, this.b.textContent = a, this.b.hidden = !a);
      let c = Mn(n);
      this.e.style.opacity = n > 0 ? 1 : 0, this.e.style.clipPath = n >= 1 ? "none" : `inset(${(46 * (1 - c)).toFixed(1)}% ${(34 * (1 - c)).toFixed(1)}% ${(46 * (1 - c)).toFixed(1)}% ${(34 * (1 - c)).toFixed(1)}%)`;
      let l = (Math.round(o / (Math.PI * 24) * Ut) % Ut + Ut) % Ut;
      this.strip.style.transform = `translateX(${(-l / Ut * 100).toFixed(3)}%)`, this.tone.style.opacity = i;
    }
  }, gn = class {
    constructor(e, a, l) {
      let n = this.e = document.createElement("div");
      this.w = e, n.className = "wt-fail", n.setAttribute("role", "alert"), n.innerHTML = `<span class="wt-rest"></span><h2 class="h2"></h2><p class="sub1"></p><button type="button" class="btn">Try again</button>`, n.children[1].textContent = `${a} did not load.`, n.children[2].textContent = l, e.base.appendChild(n);
      let o = (e.slim, 236);
      n.style.top = o + "px", this.at = [e.m.W / 2, o + 48];
    }
    draw(e) {
      let a = this.w;
      if (!a.run) return;
      let n = ut(e / 760), o = this.at, i = Re(1, 84 / (a.R0 * 2), n);
      if (!this.from) {
        let r = a.where(a.t0), d = a.beads.length && !r.o ? a.bead(a.beads[0], 0, r.u) : [r.x, r.y];
        this.from = d;
      }
      let c = Re(this.from[0], o[0], n), l = Re(this.from[1], o[1], n) - Math.sin(Math.PI * he(e / 760)) * 46;
      a.balls.forEach((r, d) => {
        d && (r.r.e.style.opacity = 0);
      }), a.balls[0].r.set(c, l, { roll: c, z: i }), a.beads.forEach((r) => {
        r.r.e.style.opacity = 0;
      }), a.svg.style.opacity = 1 - he(e / 220), [...a.root.children].forEach((r) => {
        !r.contains(a.base) && r !== a.base && (r.style.opacity = 1 - he(e / 220));
      }), [...this.e.children].forEach((r, d) => {
        let p = Mn((e - 420 - d * 70) / ve.open);
        d && (r.style.clipPath = p >= 1 ? "none" : `inset(${(46 * (1 - p)).toFixed(1)}% -20px)`), r.style.opacity = e > 420 + d * 70 ? 1 : 0;
      });
    }
    end() {
      [...this.w.root.children].forEach((e) => {
        e.style.opacity = "";
      });
    }
  }, bn = class {
    constructor(e) {
      this.base = e;
      let a = this.app = e.closest(".app") || document.body, n = this.e = document.createElement("div");
      n.className = "wt-open", n.setAttribute("aria-hidden", "true");
      let o = this.W = a.clientWidth || innerWidth, i = innerHeight, c = this.u = o < 700 ? 2.3 : 4;
      this.c = [o / 2, i * 0.46], n.innerHTML = `<div class="wt-cover"></div><div class="wt-logo">${["aman", "neha", "priya"].map((l, r) => `<span class="gm gm-${l} is-in"></span>`).join("")}<span class="wt-ring"></span><span class="wt-name">Who\u2019s In?</span></div>`, a.appendChild(n), [this.cover, this.logo] = n.children, this.logo.style.setProperty("--u", c + "px"), this.g = [...this.logo.querySelectorAll(".gm")], this.g.forEach((l, r) => {
        l.style.setProperty("--s", 11 * c + "px"), l.style.left = (0.5 + r * 11.8) * c + "px";
      }), this.ring = this.logo.querySelector(".wt-ring"), this.name = this.logo.querySelector(".wt-name"), this.r = new Qe(this.logo, 11 * c);
    }
    hide(e) {
      e = e.filter(Boolean), (this.hid || []).forEach((a) => {
        e.includes(a) || (a.style.visibility = "");
      }), e.forEach((a) => {
        a.style.visibility = "hidden";
      }), this.hid = e;
    }
    draw(e) {
      let { u: a, W: n } = this, o = (N) => (6 + N * 11.8) * a, i = 13 * a, c = xt((e - 160) / 1080), l = o(0) - (n < 700 ? 130 : 330), r = Re(l, o(3), c), d = Mn((e - 1240) / 620), p = n < 700 ? 98 * a : 92 * a, h = 47.4 * a + 11 * a + p;
      this.g.forEach((N, S) => {
        let M = (o(S) + 5 * a - l) / (o(3) - l), P = 160 + 1080 * (1 - Math.cbrt(1 - he(M))), z = he((e - P) / 460);
        N.style.opacity = z > 0 ? 1 : 0, N.style.transform = `scale(${(z ? 1 - Math.pow(1 - z, 3) * Math.cos(z * 5) : 0).toFixed(3)})`;
      });
      let u = he((e - 1250) / 240);
      this.r.set(r, i, { roll: r, o: he((e - 160) / 140) * (1 - u), z: 1 - 0.06 * u }), this.ring.style.opacity = u, this.name.style.clipPath = d >= 1 ? "none" : `inset(-10% ${(100 * (1 - d)).toFixed(1)}% -10% 0)`, this.name.style.transform = `translateX(${(-18 * (1 - d)).toFixed(1)}px)`, this.name.style.opacity = e > 1240 ? 1 : 0;
      let m = [...this.app.querySelectorAll(".wi-mark")].find((N) => N.getBoundingClientRect().width > 4 && !this.e.contains(N)), x = ut((e - 1980) / 620), b = this.c[0] - (o(1.5) + (h / 2 - o(1.5)) * d), g = this.c[1] - 13 * a, v = b, w = g, f = 1;
      if (m && x > 0) {
        let N = m.getBoundingClientRect(), S = this.app.getBoundingClientRect(), M = S.width / n || 1;
        v = (N.left - S.left) / M, w = (N.top - S.top) / M, f = N.width / M / (47.4 * a);
      }
      this.logo.style.transform = `translate(${Re(b, v, x).toFixed(1)}px,${Re(g, w, x).toFixed(1)}px) scale(${Re(1, f, x).toFixed(4)})`, this.cover.style.opacity = 1 - he((e - 2420) / 260), this.logo.style.opacity = 1 - he((e - 2620) / 160);
      let L = m && [...m.closest("header").querySelectorAll(".wi-brand .wi-word,.wi-flip>span,.fr-brand b,.wi-brand>span")].find((N) => N.getBoundingClientRect().width > 4 && !N.querySelector("svg"));
      if (L && x > 0) {
        let N = L.getBoundingClientRect(), S = m.getBoundingClientRect(), M = N.width > 4 ? (N.left - S.left) / S.width * 47.4 * a - 58.4 * a : 0, P = parseFloat(getComputedStyle(L).fontSize), z = S.width / (this.app.getBoundingClientRect().width / n || 1), B = P ? Re(1, P * 47.4 / (z * 20), x) : 1;
        this.name.style.transform = `translateX(${(M * x).toFixed(1)}px) scale(${B.toFixed(4)})`;
      }
      this.hide(e < 2610 ? [m, L] : []), this.e.style.display = e >= 2790 ? "none" : "";
    }
    end() {
      this.hide([]), this.e.remove();
    }
  };
  var Rt = (t, e = 0, a = 1) => Math.min(a, Math.max(e, t)), Ce = (t, e, a) => t + (e - t) * a, Ze = (t) => t * t * (3 - 2 * t), Ve = (t) => t * t * t * (t * (t * 6 - 15) + 10), za = (t) => 1 - Math.pow(1 - t, 3.4), oo = (t, e, a) => Math.exp(Ce(Math.log(Math.max(t, 0.5)), Math.log(Math.max(e, 0.5)), a)), be = (t, e, a) => Rt((t - e) / (a - e)), Hr = 0.3, En = 0.122, Xr = { write: 60, step: 42, rise: 560, gate: 1080, back: [1080, 2080], fly: [1800, 1930, 2060, 2190], air: 570, reel: 260, open: 2470, end: 3080 }, Ur = { write: 40, step: 40, rise: 520, fall: 430, land: [1760, 740, 1240, 990], gate: 1320, reel: 240, grow: [1930, 2660], turn: [1960, 2640], know: 2460, open: 1e9, end: 3060 }, jr = "M168 196 165 373 230 377Q287 379 324 409.500Q361 440 361 496Q361 546 326.500 578Q292 610 237 610Q198 610 169 591Q140 572 129 544L26 574Q46 636 101.500 674Q157 712 237 712Q305 712 357.500 684.500Q410 657 440 608.500Q470 560 470 496Q470 442 446 399Q422 356 378.500 330Q335 304 278 298L276 196Z", Kr = "M66 520 Q112 661 237 661 Q415 661 415 496 Q415 340 222 336 L222 180", Nn = 1130, ro = (t) => {
    let e = [], a = 0, n = 0;
    for (let [, o, i] of t.matchAll(/([MLHVQZ])([^MLHVQZ]*)/g)) {
      let c = (i.match(/-?[\d.]+/g) || []).map(Number);
      if (o === "Z") e.push(["closePath"]);
      else if (o === "Q") for (let l = 0; l < c.length; l += 4) e.push(["quadraticCurveTo", ...c.slice(l, l + 4)]), [a, n] = c.slice(l + 2, l + 4);
      else if (o === "H" || o === "V") o === "H" ? a = c[0] : n = c[0], e.push(["lineTo", a, n]);
      else for (let l = 0; l < c.length; l += 2) [a, n] = c.slice(l, l + 2), e.push([o === "M" && !l ? "moveTo" : "lineTo", a, n]);
    }
    return e;
  }, Qr = ro(jr), Vr = ro(Kr), so = (t, e) => {
    t.beginPath();
    for (let [a, ...n] of e) t[a](...n);
  };
  function io(t, e, a, n, o, i) {
    i - o < 2e-3 || (t.save(), t.translate(e - 0.222 * n, a), t.scale(n / 1e3, -n / 1e3), t.beginPath(), t.rect(-100, 276, 800, 600), t.clip(), so(t, Qr), t.clip(), t.strokeStyle = t.fillStyle, o <= 0 && i >= 1 ? t.fillRect(-100, 100, 800, 800) : (t.lineWidth = 210, t.setLineDash([Nn * (i - o), Nn * 4]), t.lineDashOffset = -Nn * o, so(t, Vr), t.stroke()), t.restore());
  }
  var Kt = (t, e, a, n = 2) => {
    let o = Math.min(n, window.devicePixelRatio || 1, 4096 / e), i = Math.round(e * o), c = Math.round(a * o);
    (t.width !== i || t.height !== c) && (t.width = i, t.height = c);
    let l = t.getContext("2d");
    return l.setTransform(1, 0, 0, 1, 0, 0), l.clearRect(0, 0, i, c), l.setTransform(o, 0, 0, o, 0, 0), l;
  }, Qt = (t, e, a) => {
    let n = 0;
    for (let [o, i, c, l] of e) {
      let r = t - o;
      r > 0 && r < 620 && (n += c * Math.exp(-r / 105) * Math.sin(r / 46) * Math.exp(-Math.abs(a - i) / l));
    }
    return n;
  }, Jr = [3, 1, 0, 2], Tn = class {
    constructor(e) {
      this.o = e, this.T = Xr;
    }
    size(e, a) {
      this.W = e, this.H = a;
      let n = e > 860 && a > 540, o = n ? a : Rt(e * 0.625, 640, 900), i = this.g = rn(e, o), c = this.G = { ...i, H: a };
      this.gap = i.fs * 0.062, this.base = document.createElement("canvas"), cn(this.base, c, "hero", "#000", Math.min(2, window.devicePixelRatio || 1)), this.face = document.createElement("canvas");
      let l = Kt(this.face, e, a);
      l.fillStyle = "#fff", this.ask(l, this.T.back[0], true), this.v = (this.v || 0) + 1, this.was = "", [0, 1, 2, 3].forEach((r) => {
        let d = i.hero[r], p = this.o.hole[r].style;
        p.left = d.x - d.r + "px", p.top = d.y - d.r + "px", p.width = p.height = d.r * 2 + "px";
      });
    }
    shift(e) {
      let a = this.T.fly[3] + this.T.air;
      return this.gap * (1 - Ze(be(e, a - 30, a + this.T.reel)));
    }
    ask(e, a, n, o = []) {
      let { g: i, T: c } = this, l = i.fs, r = i.y2;
      e.textBaseline = "alphabetic", e.font = `600 ${l}px Figtree, system-ui, sans-serif`;
      let d = 0, p = c.fly[3] + c.air, h = this.shift(a);
      for (let b of i.lt[1].out) {
        let g = za(be(a, c.write + d * c.step, c.write + d * c.step + c.rise));
        if (d++, g <= 0) continue;
        let v = i.hx + b.x * l;
        if (e.save(), e.beginPath(), e.rect(0, r - l * 0.86, i.W, l * 0.905), e.clip(), e.translate(0, (1 - g) * l * 0.92), b.g) e.fillText(b.g, v, r + Qt(a, o, v));
        else if (n) {
          let w = b.r * l, f = v + (b.m === 3 ? h : 0), L = r + b.y * l, N = Math.max(2, l * 75e-4);
          e.globalAlpha = 0.22, e.beginPath(), e.arc(f, L, w, 0, 7), e.fill(), e.globalAlpha = 0.95, e.lineWidth = N, e.strokeStyle = e.fillStyle, e.beginPath(), e.arc(f, L, w - N / 2, 0, 7), e.stroke();
        }
        e.restore();
      }
      let u = c.write + d * c.step, m = Ze(be(a, u, u + 420)), x = Ve(be(a, p - 20, p + c.reel - 20));
      io(e, i.hero[3].x + h, r, l, x, m);
    }
    draw(e, a, n) {
      let { g: o, G: i, T: c, o: l, W: r, H: d } = this, p = c.fly, h = p.map((k) => k + c.air), u = 1 - Ve(be(e, ...c.back)), m = Ze(u), x = this.film, b = this.shift(e), g = o.hero, v = [0, 1, 2, 3].map((k) => [h[k] - 30, g[k].x, o.fs * (k < 2 ? 0.026 : 0.014), o.fs * 0.34]), w = e > h[0] - 40 && e < h[3] + 640, f = w ? e : e > h[3] ? "end" : u < 0.999 ? "on" : "no";
      if (f !== this.was) {
        this.was = f;
        let k = Kt(l.ink, r, d);
        f !== "no" && (k.fillStyle = this.ink, k.textBaseline = "alphabetic", k.font = `600 ${o.fs}px Figtree, system-ui, sans-serif`, o.lt[0].out.forEach((H) => {
          if (H.g) {
            let F = o.hx + H.x * o.fs;
            k.fillText(H.g, F, o.y1 + Qt(e, v.slice(0, 1), F));
          }
        }), this.ask(k, e, false, v.slice(1)));
      }
      l.hole[3].style.transform = `translateX(${b.toFixed(2)}px)`, l.holes.style.visibility = u < 0.999 ? "" : "hidden";
      let L = e < c.back[0];
      if (L || this.up !== false) {
        let k = Kt(l.top, r, d);
        this.up = L, L && (k.fillStyle = "#fff", this.ask(k, e, true));
      }
      if (!x) return;
      let N = Math.max(1, Math.min(n ? 1.6 : 1.5, window.devicePixelRatio || 1) * (u > 0.02 && !n ? 0.76 : 1)) * (this.scale || 1), S = Math.round(r * N), M = Math.round(d * N), P = 1 - Ze(be(e, p[0] + 60, p[3] + 150)), z = At(i, u, a), B = 1.1 * Math.pow(1 - be(e, 0, 2700), 2), T = this.dark ? 1 : 0;
      x.start(S, M);
      let $ = [0, 1, 2, 3].map((k) => {
        let H = je[k], F = z[Jr[k]], Q = g[k], re = be(e, p[k], h[k]), le = Ve(re), U = Math.sin(Math.PI * Rt(re * 1.02)), y = be(e, h[k] - 30, h[k] + 260), O = oo(F.r, Q.r, le) * (1 + 0.1 * U - 0.055 * Math.sin(Math.PI * y) * (1 - y)), A = Ce(F.x, Q.x + (k === 3 ? b : 0), le), q = Ce(F.y, Q.y, Math.pow(le, 0.86)) - U * d * 0.05;
        return { x: A * N, y: q * N, r: O * N, t: H.t + B, turn: H.turn, roll: H.roll - (1 - le) * 1.7 * (k % 2 ? 1 : -1), deep: m * 0.72, c: [H.c[0], H.c[1], H.c[2].map((J, ce) => Ce(J, H.c[1][ce], m * 0.5)), H.c[3].map((J, ce) => Ce(J, H.c[1][ce], m * 0.4))], up: U * 0.55, see: Ze(be(e, h[k] - 190, h[k] + 60)), shade: 1 };
      }), I = 1 - Ze(be(e, p[0] + 60, p[0] + 260)), R = { dark: T, ink: this.inkL, paper: this.paper, tx: this.tx || 0, ty: this.ty || 0 };
      u < 0.9 && $.forEach((k) => x.shadow({ ...k, shade: 1 - P * 0.4 }, T > 0.5)), P > 1e-3 ? x.glass(Wt.map((k) => $[k]), { ...R, t: a * 0.05, k: Math.pow(At(i, 0, 0)[0].r * N * Math.exp(Math.log(z[0].r / At(i, 0, 0)[0].r)) * 0.92, 2) * Math.pow(P, 1.6) + 8, swim: Ce(1.25, 0.8, m), ball: 1 - m, see: 0, A: null, face: L ? 0 : I, B: { key: "face", cv: this.face, v: this.v } }) : $.forEach((k) => x.glass([k], { ...R, t: a * 0.05, k: 6 * N * N, see: k.see, A: { key: "hero", cv: this.base, v: this.v }, B: null }));
    }
  }, Zr = [[["w", 0.03], ["h", -0.012], [1, 0.01], [3, -0.075, 0.088, -0.64], ["s", 0]], [["\u0131", 0.062, 2], ["n", 0.058], [0, 0]]], Sn = class {
    constructor(e) {
      this.o = e, this.T = Ur;
    }
    size(e, a) {
      this.W = e, this.H = a;
      let n = document.createElement("canvas").getContext("2d"), o = (z) => `650 ${z}px Figtree, system-ui, sans-serif`;
      n.font = o(1e3), this.F = o;
      let i = this.items = [], c = Zr.map((z, B) => {
        let T = 0;
        for (let [$, I, R, k] of z) if (typeof $ == "number") {
          let H = $ === 1 ? Hr : R || En;
          i.push({ m: $, l: B, x: T + H, y: k ?? ($ === 1 ? -0.262 : -En + 8e-3), r: H }), T += H * 2 + I;
        } else {
          let H = n.measureText($), F = -(H.actualBoundingBoxLeft || 0) / 1e3, Q = (H.actualBoundingBoxRight || H.width) / 1e3;
          i.push({ g: $, l: B, x: T - F }), R != null && i.push({ m: R, l: B, x: T + (Q - F) / 2, y: -0.69, r: En }), T += Q - F + I;
        }
        return T;
      }), l = Rt(e * 0.056, 18, 34), r = this.G = Math.min((e - l * 2) / Math.max(...c), a * 0.27);
      this.pad = (e - Math.max(...c) * r) / 2 > l * 1.5 ? (e - Math.max(...c) * r) / 2 : l, this.y = [a * 0.47 - r * 0.1, a * 0.47 + r * 0.84];
      let d = document.querySelector(".ph-act.is-hero .ph-know"), p = d && d.getBoundingClientRect(), h = p && p.width > 40 && p.height > 60, u = h ? p.height / 1.72 : Rt(e * (a <= 700 ? 0.18 : 0.206), 58, 92), m = u * 0.86, x = h ? p : { left: 20, top: a - (a <= 700 ? 340 : 390) };
      n.font = o(u);
      let b = n.measureText("H"), g = b.fontBoundingBoxAscent ?? u * 0.95, v = b.fontBoundingBoxDescent ?? u * 0.25, w = x.top + (m - g - v) / 2 + g, f = -0.066 * u;
      this.fs = u;
      let L = (z, B) => [...z].map((T, $) => ({ ch: T, x: x.left + n.measureText(z.slice(0, $ + 1)).width - n.measureText(T).width + f * $, y: w + B * m }));
      this.know = L("Know", 0), this.to = L("who\u2019s in.", 1);
      let N = (z) => this.to.find((B) => B.ch === z);
      i.forEach((z) => {
        z.to = z.g ? N(z.g === "\u0131" ? "i" : z.g) : N({ 1: "o", 3: "\u2019", 2: "i", 0: "." }[z.m]);
      }), n.font = o(1e3);
      let S = n.measureText("i"), M = n.measureText("\u0131");
      this.dot = { x: ((S.actualBoundingBoxRight || 180) - (S.actualBoundingBoxLeft || -60)) / 2e3, y: -((S.actualBoundingBoxAscent || 720) - 0.075 * 1e3) / 1e3, r: 0.075 }, this.adv = M;
      let P = (z, B, T) => {
        let $ = document.querySelectorAll(z)[B], I = $ && $.getBoundingClientRect();
        return I && I.width > 1 && I.width < 80 ? { x: I.left + I.width / 2, y: I.top + I.height / 2, r: I.width / 2 } : T;
      };
      this.home = { 2: P(".wi-orb .gm", 0, { x: e - 41, y: 36, r: 21 }), 1: P(".wi-mark circle", 1, { x: 41, y: 36, r: 5.5 }), 3: P(".wi-mark circle", 3, { x: 65, y: 36, r: 5.5 }) }, i.filter((z) => z.m != null).forEach((z) => {
        let B = this.o.hole[z.m].style, T = this.seat(z.m);
        B.left = T.x - T.r + "px", B.top = T.y - T.r + "px", B.width = B.height = T.r * 2 + "px";
      }), this.swirl = null;
    }
    seat(e) {
      let a = this.items.find((n) => n.m === e);
      return { x: this.pad + a.x * this.G + (e === 0 ? this.G * 0.05 : 0), y: this.y[a.l] + a.y * this.G, r: a.r * this.G };
    }
    go(e, a, n) {
      let [o, i] = this.T.turn, c = i - o;
      return e.l ? [Ve(be(n, o, i - 90)), Ve(be(n, o, i - c * 0.3)), Ve(be(n, o + 60, i))] : [Ve(be(n, o + a * 7, i - 40)), Ve(be(n, o + a * 7, i - 20)), Ve(be(n, o + c * 0.16 + a * 5, i))];
    }
    words(e, a, n, o) {
      let { T: i, G: c, F: l, fs: r } = this;
      e.textBaseline = "alphabetic", e.font = l(200);
      let d = 0, p = this.items.length;
      this.items.forEach((x, b) => {
        let g = za(be(a, i.write + b * i.step, i.write + b * i.step + i.rise)), [v, w, f] = this.go(x, b, a), L = Ce(c, r, v), N = this.pad + x.x * c, S = this.y[x.l];
        if (g <= 0) return;
        let M = (P, z, B, T, $ = 1) => {
          $ <= 3e-3 || (e.save(), $ < 1 && (e.globalAlpha = $), e.translate(z, B), e.scale(T / 200, T / 200), e.fillText(P, 0, 0), e.restore());
        };
        if (x.g) {
          e.save(), g < 1 && (e.beginPath(), e.rect(0, S - c * 0.86, this.W, c * 0.905), e.clip());
          let P = Ce(S, x.to.y, f) + (1 - g) * c * 0.92 + Qt(a, n, N) * (1 - v);
          M(x.g === "\u0131" && v >= 1 ? "i" : x.g, Ce(N, x.to.x, w), P, L), e.restore();
        } else if (o || x.m) {
          let P = Ze(be(v, 0.02, 0.3));
          if (P <= 0) return;
          if (x.m === 2) {
            if (v < 1) {
              let $ = this.dot, I = this.items.find((le) => le.g === "\u0131"), [R, k, H] = this.go(I, b - 1, a), F = Ce(this.pad + I.x * c, I.to.x, k), Q = Ce(this.y[1], I.to.y, H), re = Ce(c, r, R);
              e.beginPath(), e.arc(F + $.x * re, Q + $.y * re, $.r * re * P, 0, 7), e.fill();
            }
            return;
          }
          let z = { 1: "o", 3: "\u2019", 0: "." }[x.m], B = this.adv && e.measureText(z).width / 200, T = N - B * c / 2;
          M(z, Ce(T, x.to.x, w), Ce(S, x.to.y, f), L, P);
        }
      });
      let h = Ze(be(a, i.write + p * i.step, i.write + p * i.step + 400)), u = Ve(be(a, i.land[0] - 10, i.land[0] + i.reel)), m = this.seat(0);
      io(e, m.x, this.y[1], c, u, h), o && this.know.forEach((x, b) => {
        let g = za(be(a, i.know + b * 36, i.know + b * 36 + 440));
        g <= 0 || (e.save(), e.beginPath(), e.rect(0, x.y - r * 0.82, this.W, r * 0.84), e.clip(), e.translate(x.x, x.y + (1 - g) * r * 0.9), e.scale(r / 200, r / 200), e.fillText(x.ch, 0, 0), e.restore());
      });
    }
    draw(e, a, n) {
      e >= this.T.turn[0] - 60 && !this.sure && (this.size(this.W, this.H), this.sure = true);
      let { W: o, H: i, T: c, o: l, G: r } = this, d = this.film, p = c.land, h = 1 - Math.pow(be(e, ...c.grow), 1.12), u = this.seat(0), m = this.dark ? 1 : 0, x = [0, 1, 2, 3].map((T) => [p[T], this.seat(T).x, r * (T === 1 ? 0.06 : 0.036), r * 0.5]), b = Dt({ clock: a, light: { x: 0, y: 0 } }, o, i, 1, { g: h, who: "aman", t: 9, shade: 1, x: u.x, y: u.y, r: u.r }), g = b.only && e > c.grow[0];
      this.over = g;
      let v = Kt(l.ink, o, i);
      g || (v.fillStyle = this.ink, this.words(v, e, x, false)), l.holes.style.visibility = g ? "hidden" : "", l.holes.style.opacity = 1 - be(e, c.turn[0], c.turn[0] + 160), [0, 1, 2, 3].forEach((T) => {
        let $ = this.items.findIndex((R) => R.m === T), I = za(be(e, c.write + $ * c.step + 60, c.write + $ * c.step + 60 + c.rise));
        l.hole[T].style.transform = `translateY(${(Qt(e, x, this.seat(T).x) * 0.6).toFixed(2)}px) scale(${I.toFixed(3)})`;
      });
      let w = Kt(l.top, o, i);
      if (e > c.grow[0]) {
        if (w.save(), !g) {
          w.beginPath(), w.arc(b.x, b.y, b.r, 0, 7), w.clip();
          let T = Ze(be(h, 0.5, 0)), $ = w.createLinearGradient(0, 0, 0, i);
          $.addColorStop(0.34, "rgba(52,6,0,0)"), $.addColorStop(0.74, `rgba(52,6,0,${0.44 * T})`), $.addColorStop(1, `rgba(52,6,0,${0.44 * T})`), w.fillStyle = $, w.fillRect(0, 0, o, i);
        }
        w.fillStyle = "#fff", this.words(w, e, [], true), w.restore();
      }
      if (!d) return;
      let f = Math.min(2, window.devicePixelRatio || 1) * (h < 0.6 && !n ? 0.75 : 1) * (this.scale || 1), L = Math.round(o * f), N = Math.round(i * f);
      d.start(L, N);
      let S = (T) => {
        let $ = this.seat(T), I = (e - (p[T] - c.fall)) / c.fall;
        if (I <= 0) return null;
        let R = $.y, k = 0;
        if (I < 1) R = Ce(-$.r * 1.4, $.y, I * I), k = 1 - I * I;
        else {
          let H = (e - p[T]) / 250, F = (e - p[T] - 250) / 150;
          H < 1 ? R -= 4 * H * (1 - H) * r * 0.13 : F < 1 && (R -= 4 * F * (1 - F) * r * 0.03);
        }
        return { x: $.x, y: R + Qt(e, x, $.x) * 0.6, r: $.r, up: k * 0.6, roll: I < 1 ? (1 - I) * 2.2 : 0 };
      }, M = [0, 1, 2, 3].map((T) => {
        let $ = S(T);
        if (!$) return null;
        if (T && e > c.turn[0]) {
          let I = be(e, c.turn[0] + T * 40, c.turn[0] + 560 + T * 40), R = Ve(I), k = this.home[T], H = Math.pow(R, 0.8);
          return { x: Ce($.x, k.x, T === 2 ? H : Math.pow(R, 1.15)), y: Ce($.y, k.y, T === 2 ? Math.pow(R, 1.1) : H), r: oo($.r, k.r, R), up: Math.sin(Math.PI * I) * 0.5, roll: $.roll + R * 3, a: 1 - Ze(be(e, c.turn[0] + 520 + T * 40, c.turn[0] + 700 + T * 40)), fly: 1 };
        }
        return $;
      }), P = (T, $) => {
        let I = je[$];
        return { x: T.x * f, y: T.y * f, r: T.r * f, a: T.a, up: T.up, t: I.t, turn: I.turn, roll: I.roll + T.roll, c: I.c, deep: 0, shade: (T.fly ? 0.7 : 1) * (T.a ?? 1) };
      }, z = { dark: m, ink: this.inkL, paper: this.paper, t: a * 0.05, k: 6 * f * f, see: 0, A: null, B: null }, B = (T, $) => {
        let I = P(T, $);
        d.shadow(I, m > 0.5), d.glass([I], { ...z, small: I.r < 24 * f ? 0.7 : 0 });
      };
      if ([1, 3, 2].forEach((T) => {
        M[T] && !M[T].fly && B(M[T], T);
      }), M[0] && !g) if (b.a > 3e-3 && e > c.grow[0]) {
        b.a < 0.997 ? B({ ...M[0], r: b.r }, 0) : d.shadow({ x: b.x * f, y: b.y * f, r: b.r * f, c: je[0].c, shade: Rt(h * 1.4) }, m > 0.5), this.swirl || (this.swirl = na(d.gl));
        let T = Dt({ clock: a, light: { x: 0, y: 0 } }, L, N, f, { g: h, who: "aman", t: 9, shade: 1, x: u.x * f, y: u.y * f, r: u.r * f });
        d.gl.viewport(0, 0, L, N), this.swirl(T);
      } else B(M[0], 0);
      [1, 3, 2].forEach((T) => {
        M[T] && M[T].fly && M[T].a > 3e-3 && B(M[T], T);
      });
    }
  };
  function lo({ at: t, ready: e = true, again: a, once: n, onOpen: o, onDone: i }) {
    let { useRef: c, useLayoutEffect: l, useState: r } = ye(), d = c(null), p = c({ hole: [] }), h = c({}), u = t != null && t !== "", [m, x] = r(0), [b, g] = r(false);
    h.current.ready = e !== false && e !== "false", h.current.onDone = i, h.current.onOpen = o;
    let v = () => {
      let w = false;
      try {
        w = !!n && !m && !!sessionStorage.getItem(n);
      } catch {
      }
      return !u && (w || de() || !pe() || !m && window.scrollY > 80 || window.innerWidth > 760 && window.innerHeight < 560);
    };
    return l(() => {
      if (v()) {
        g(true), h.current.onDone?.();
        return;
      }
      let w = d.current, f = p.current, L = document.documentElement, N = w.closest("[data-theme]") || L, S = matchMedia("(max-width: 760px)").matches, M = 0, P = 0, z = 0, B = u ? +t : 0, T = u ? +t / 1e3 : 0, $ = false, I = 1, R = 0, k = "", H = { ink: f.ink, top: f.top, holes: f.holes, hole: f.hole }, F = new (S ? Sn : Tn)(H), Q = F.T;
      if (w.dataset.way = S ? "in" : "out", w.dataset.on = "no", f.glass.used) {
        let V = f.glass.cloneNode();
        f.glass.replaceWith(V), f.glass = V;
      }
      f.glass.used = true;
      let re = () => {
        let V = F.ink, G = getComputedStyle(w), D = N.getAttribute?.("data-theme") || "light";
        F.dark = D === "dark" || D === "deep", F.ink = /var|^$/.test(G.color) ? F.dark ? "#f3f4f6" : "#0d0f12" : G.color, V !== F.ink && (F.was = ""), F.inkL = F.dark ? [0.9, 0.9, 0.92] : ln(F.ink), F.paper = { light: [0.905, 0.913, 0.93], dark: [48e-4, 56e-4, 75e-4], sea: [0.737, 0.856, 0.823], deep: [3e-3, 0.043, 0.034] }[D] || [1, 1, 1];
      }, le = () => {
        let V = window.innerWidth, G = window.innerHeight;
        F.size(document.documentElement.clientWidth || V, G);
      }, U = (V) => {
        V !== k && (k = V, L.classList.toggle("sp-on", V !== "end"), V !== "end" ? (L.classList.toggle("sp-open", V === "open" || V === "orb"), L.classList.toggle("sp-orb", V === "orb")) : setTimeout(() => {
          $ && L.classList.remove("sp-open", "sp-orb"), L.classList.add("sp-done");
        }, 900), w.dataset.on = V, V === "open" && h.current.onOpen?.());
      }, y = () => {
        if (!$) {
          try {
            n && sessionStorage.setItem(n, "1");
          } catch {
          }
          U("end"), $ = true, cancelAnimationFrame(M), F.film?.end(), g(true), h.current.onDone?.();
        }
      }, O = 0, A = () => {
        ++O < 24 && re(), F.draw(B, T, u), U(B >= Q.end ? "end" : S ? F.over ? B >= Q.turn[0] + 610 ? "orb" : "open" : "on" : B >= Q.open ? "open" : "on"), S && w.classList.toggle("is-over", !!F.over);
      }, q = (V) => {
        if (M = 0, $) return;
        let G = P ? V - P : 16, D = Math.min(G, 50);
        P = V, document.hidden && (P = 0), T += D / 1e3;
        let j = B + D * I;
        if (!h.current.ready && B <= Q.gate && (j = Math.min(j, Q.gate)), B = j, G > 26 ? ++R > 7 && (F.scale || 1) > 0.55 && (F.scale = (F.scale || 1) * 0.84, R = 0) : R > 0 && (R -= 0.5), B >= Q.end) return y();
        A(), M = requestAnimationFrame(q);
      }, J = () => {
        if (!$) {
          if (re(), le(), F.film = _t(f.glass), !F.film) return y();
          A(), w.classList.add("is-lit"), u ? z = setTimeout(() => {
            $ || A();
          }, 260) : M = requestAnimationFrame(q);
        }
      }, ce = document.fonts?.load ? Promise.race([Promise.all([document.fonts.load("600 100px Figtree", "Know who\u2019s in?"), document.fonts.load("650 100px Figtree", "Know who\u2019s in?")]), new Promise((V) => setTimeout(V, 400))]).catch(() => 0) : null;
      U("on"), u || !ce ? J() : ce.then(J);
      let Z = (V) => {
        // A key must not scroll the page behind the opening either.
        (V.type === "wheel" || V.type === "touchmove" || V.type === "keydown" && /^( |Page|Arrow|Home|End)/.test(V.key) && !V.metaKey && !V.ctrlKey && !V.altKey) && V.cancelable && V.preventDefault(), I = 2.6;
      }, ue = () => {
        (!$ && F.g || !$ && F.items) && (le(), A());
      }, ne = (V) => {
        F.tx = (V.clientX / innerWidth - 0.5) * 0.8, F.ty = (V.clientY / innerHeight - 0.5) * 0.6;
      };
      return u || (w.addEventListener("wheel", Z, { passive: false }), w.addEventListener("touchmove", Z, { passive: false }), w.addEventListener("pointerdown", Z), window.addEventListener("keydown", Z), w.addEventListener("pointermove", ne)), window.addEventListener("resize", ue), () => {
        $ = true, clearTimeout(z), cancelAnimationFrame(M), F.film?.end(), window.removeEventListener("keydown", Z), window.removeEventListener("resize", ue), L.classList.remove("sp-on", "sp-open", "sp-orb", "sp-done");
      };
    }, [m]), s(ye().Fragment, null, b ? null : s("div", { key: m, ref: d, className: "spl" + (u ? " is-still" : ""), "aria-hidden": true }, s("i", { className: "spl-first" }), s("div", { className: "spl-paper" }), s("div", { ref: (w) => {
      p.current.holes = w;
    }, className: "spl-holes" }, [0, 1, 2, 3].map((w) => s("i", { key: w, ref: (f) => {
      p.current.hole[w] = f;
    } }))), ["ink", "glass", "top"].map((w) => s("canvas", { key: w, ref: (f) => {
      p.current[w] = f;
    }, className: "spl-" + w }))), b && a && !v() ? s("button", { type: "button", className: "spl-again", onClick: () => {
      window.scrollTo(0, 0), g(false), x((w) => w + 1);
    } }, "Play again") : null);
  }

/** Every time and size of the waiting, in milliseconds and pixels. */
export { ve as times };
export { Qe as Roller, Xt as Waiter, Ra as Leaver, vn as Cap, gn as Failed, bn as Opening, lo as SiteSplash, nt as write, un as boxIn, xt as out, ut as inOut, he as clamp, Re as mix };
