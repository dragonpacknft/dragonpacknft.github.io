/* ============================================================
   DRAGON PACK — shared site config.
   DEPLOY DAY: set the five addresses below. Every page on the
   site reads from this one file — nothing else needs editing.
   ============================================================ */
const PACK_ADDRESS     = "TBD_NOT_DEPLOYED"; // PACK — the sealed-pack ERC-721
const PRIZE_ADDRESS    = "TBD_NOT_DEPLOYED"; // DRAGON PACK — the dragon ERC-721 (deployed BY the PACK contract; read it from PACK.prizeCollection() after deploy)
const TOKEN_ADDRESS    = "TBD_NOT_DEPLOYED"; // PACK — the ERC-20 token
const MARKET_ADDRESS   = "TBD_NOT_DEPLOYED"; // PACK MARKET — escrow marketplace
const STAKING_ADDRESS  = "TBD_NOT_DEPLOYED"; // PACK STAKING — dragon staking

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
