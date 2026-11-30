/* ============================================================
   DRAGON PACK — shared site config.
   DEPLOY DAY: set the five addresses below. Every page on the
   site reads from this one file — nothing else needs editing.
   ============================================================ */
const PACK_ADDRESS     = "0x293FAfc4d08CcE6Bf5b31366A7eB575DebF2C2A5"; // PACK — the sealed-pack ERC-721
const PRIZE_ADDRESS    = "0x041409250FF6886C2a3eC36710fC0d3F52FB8abF"; // DRAGON PACK — the dragon ERC-721 (deployed BY the PACK contract; read it from PACK.prizeCollection() after deploy)
const TOKEN_ADDRESS    = "0xc911C79b90b088202D524BA37Ff6DD25bBabeF48"; // PACK — the ERC-20 token
const MARKET_ADDRESS   = "0xdb8a9E7F78b3BaAEa75d0C56Ac54984fc9ceda4e"; // PACK MARKET — escrow marketplace
const STAKING_ADDRESS  = "0xefd5A0f9cE0960142De84e7aC85d46F416Bd1Ad1"; // PACK STAKING — dragon staking

const ADDRS = {
  pack: PACK_ADDRESS,
  prize: PRIZE_ADDRESS,
  token: TOKEN_ADDRESS,
  market: MARKET_ADDRESS,
  staking: STAKING_ADDRESS,
};

function isAddr(a) { return /^0x[0-9a-fA-F]{40}$/.test(a); }
function bscWrite(a) { return "https://bscscan.com/address/" + a + "#writeContract"; }
function bscRead(a) { return "https://bscscan.com/address/" + a; }
function shortAddr(a) { return isAddr(a) ? a.slice(0, 6) + "…" + a.slice(-4) : "not deployed yet"; }

/* Fill every [data-addr] / [data-addr-short] / [data-read] slot on the
   page, and reveal .prelaunch notes until PACK is deployed. */
document.addEventListener("DOMContentLoaded", function () {
  document.querySelectorAll("[data-addr]").forEach(function (el) {
    var a = ADDRS[el.getAttribute("data-addr")];
    el.textContent = isAddr(a) ? a : "TBD — set at launch";
  });
  document.querySelectorAll("[data-addr-short]").forEach(function (el) {
    el.textContent = shortAddr(ADDRS[el.getAttribute("data-addr-short")]);
  });
  document.querySelectorAll("[data-read]").forEach(function (el) {
    el.href = bscRead(ADDRS[el.getAttribute("data-read")]);
  });
  if (!isAddr(PACK_ADDRESS)) {
    document.querySelectorAll(".prelaunch").forEach(function (el) { el.style.display = "block"; });
  }
});

/* Console pages call this to point their action buttons at the right
   contract's BscScan write page, and to park a status line while the
   contract isn't deployed yet. */
function wireConsole(buttons, statusId, address, statusText) {
  buttons.forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.href = bscWrite(address);
  });
  if (!isAddr(address) && statusId) {
    var st = document.getElementById(statusId);
    if (st) st.textContent = statusText;
  }
}

/* ============================================================
   Living layer — floating embers, count-up stats, card tilt.
   Pure decoration: no page depends on it, and it stands down
   for prefers-reduced-motion and hidden tabs.
   ============================================================ */
(function () {
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---- floating embers (tiny fixed canvas) ---- */
  if (!reduced) {
    var cv = document.createElement("canvas");
    cv.id = "embers";
    cv.setAttribute("aria-hidden", "true");
    document.body.appendChild(cv);
    var ctx = cv.getContext("2d");
    var W = 0, H = 0, parts = [], raf = null;
    var COLORS = ["255,179,71", "255,106,42", "255,215,106", "255,140,66"];
    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = window.innerWidth; H = window.innerHeight;
      cv.width = W * dpr; cv.height = H * dpr;
      cv.style.width = W + "px"; cv.style.height = H + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var n = Math.min(36, Math.max(14, Math.round(W / 38)));
      parts = [];
      for (var i = 0; i < n; i++) parts.push(spawn(true));
    }
    function spawn(anywhere) {
      return {
        x: Math.random() * W,
        y: anywhere ? Math.random() * H : H + 6,
        r: 0.8 + Math.random() * 1.7,
        s: 0.18 + Math.random() * 0.42,
        sway: Math.random() * Math.PI * 2,
        swaySpd: 0.004 + Math.random() * 0.01,
        c: COLORS[(Math.random() * COLORS.length) | 0],
        a: 0.25 + Math.random() * 0.5,
        fl: 0.5 + Math.random() * 1.5
      };
    }
    var t = 0;
    function tick() {
      t++;
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i];
        p.y -= p.s;
        p.sway += p.swaySpd;
        p.x += Math.sin(p.sway) * 0.35;
        if (p.y < -8) parts[i] = p = spawn(false);
        var flick = 0.72 + 0.28 * Math.sin(t * 0.05 * p.fl + p.sway * 3);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 3.1, 0, 6.2832);
        ctx.fillStyle = "rgba(" + p.c + "," + (p.a * 0.10 * flick).toFixed(3) + ")";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, 6.2832);
        ctx.fillStyle = "rgba(" + p.c + "," + (p.a * flick).toFixed(3) + ")";
        ctx.fill();
      }
      raf = requestAnimationFrame(tick);
    }
    resize();
    window.addEventListener("resize", resize);
    raf = requestAnimationFrame(tick);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = null; }
      else if (!raf) raf = requestAnimationFrame(tick);
    });
  }

  /* ---- count-up stats ([data-count]) ---- */
  var counters = document.querySelectorAll("[data-count]");
  function fmt(n) { return Math.round(n).toLocaleString("en-US"); }
  function runCount(el) {
    var target = parseFloat(el.getAttribute("data-count"));
    if (isNaN(target)) return;
    if (reduced || !("requestAnimationFrame" in window)) { el.textContent = fmt(target); return; }
    var start = null, dur = 1500;
    function step(ts) {
      if (!start) start = ts;
      var k = Math.min((ts - start) / dur, 1);
      var eased = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(target * eased);
      if (k < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }
  if (counters.length) {
    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting) { runCount(e.target); io.unobserve(e.target); }
        });
      }, { threshold: 0.4 });
      counters.forEach(function (el) { io.observe(el); });
    } else {
      counters.forEach(runCount);
    }
  }

  /* ---- gentle card tilt (fine pointers only) ---- */
  if (!reduced && window.matchMedia && window.matchMedia("(pointer: fine)").matches) {
    document.querySelectorAll(".card, .linkcard").forEach(function (el) {
      el.addEventListener("mousemove", function (ev) {
        var r = el.getBoundingClientRect();
        var rx = ((ev.clientY - r.top) / r.height - 0.5) * -5;
        var ry = ((ev.clientX - r.left) / r.width - 0.5) * 5;
        el.style.transform = "translateY(-5px) perspective(800px) rotateX(" + rx.toFixed(2) + "deg) rotateY(" + ry.toFixed(2) + "deg)";
      });
      el.addEventListener("mouseleave", function () { el.style.transform = ""; });
    });
  }
})();
