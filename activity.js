/* ============================================================
   DRAGON PACK — live on-chain activity feed.
   Reads events directly from BSC in the visitor's browser
   (ethers + public RPC, no backend). Used by activity.html
   (full feed) and index.html (compact latest-activity block).
   Container: <div id="activityFeed" data-limit="60"></div>
   ============================================================ */
(function () {
  "use strict";

  var RPCS = ["https://bsc-rpc.publicnode.com", "https://bsc-dataseed1.bnbchain.org"];
  var DEPLOY_BLOCK = 136660687; // PACK deploy block (tx 0x4e4ce1e2…)
  var CHUNK = 10000;
  var REFRESH_MS = 45000;
  var ZERO = "0x0000000000000000000000000000000000000000";
  var RARITY = ["Common", "Rare", "Epic", "Legendary"];
  var SEL_MINT_FREE = "0x8ab53447"; // mintFree()
  var SEL_MINT_PAID = "0x69907b9b"; // mintPaid()

  var IFACE = {
    pack: new ethers.Interface([
      "event PackMinted(address indexed to, uint256 indexed tokenId)",
      "event PackOpenedPrize(address indexed opener, uint256 indexed packId, uint256 prizeTokenId, uint8 rarity)",
      "event PackOpenedTokenBonus(address indexed opener, uint256 indexed packId, uint256 tokenAmount)",
      "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"
    ]),
    prize: new ethers.Interface([
      "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"
    ]),
    staking: new ethers.Interface([
      "event Staked(address indexed owner, uint256 indexed tokenId, uint8 rarity)",
      "event Unstaked(address indexed owner, uint256 indexed tokenId)",
      "event Claimed(address indexed user, uint256 amount)"
    ]),
    market: new ethers.Interface([
      "event Listed(uint256 indexed listingId, address indexed seller, address indexed nft, uint256 tokenId, uint256 price)",
      "event Sold(uint256 indexed listingId, address indexed buyer, uint256 price)",
      "event Cancelled(uint256 indexed listingId)"
    ])
  };

  var SPECS = [
    { c: "pack", ev: "PackMinted" },
    { c: "pack", ev: "PackOpenedPrize" },
    { c: "pack", ev: "PackOpenedTokenBonus" },
    { c: "pack", ev: "Transfer" },
    { c: "prize", ev: "Transfer" },
    { c: "staking", ev: "Staked" },
    { c: "staking", ev: "Unstaked" },
    { c: "staking", ev: "Claimed" },
    { c: "market", ev: "Listed" },
    { c: "market", ev: "Sold" },
    { c: "market", ev: "Cancelled" }
  ];

  function addrOf(key) { return ADDRS[key]; }
  function short(a) {
    if (window.shortAddr) return window.shortAddr(a);
    return /^0x[0-9a-fA-F]{40}$/.test(a) ? a.slice(0, 6) + "…" + a.slice(-4) : a;
  }
  function fmtBNB(wei) {
    var s = ethers.formatEther(wei);
    if (s.indexOf(".") !== -1) s = s.replace(/0+$/, "").replace(/\.$/, "");
    return s;
  }
  function fmtPACK(wei) {
    var n = parseFloat(ethers.formatEther(wei));
    return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  }
  function relTime(ts) {
    var d = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (d < 45) return "just now";
    if (d < 3600) return Math.max(1, Math.floor(d / 60)) + "m ago";
    if (d < 86400) return Math.floor(d / 3600) + "h ago";
    if (d < 86400 * 30) return Math.floor(d / 86400) + "d ago";
    return new Date(ts * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  function isAddrEq(a, b) { return a && b && a.toLowerCase() === b.toLowerCase(); }

  function Feed(container) {
    this.el = container;
    this.limit = parseInt(container.getAttribute("data-limit") || "60", 10);
    this.provider = null;
    this.rpcIdx = 0;
    this.raw = [];            // raw decoded events
    this.seen = {};           // dedupe: address|txHash|logIndex
    this.blockTs = {};        // blockNumber -> timestamp
    this.txData = {};         // txHash -> input data (for mint free/paid)
    this.failedChunks = [];   // {spec, from, to} queries to retry next tick
    this.listingCache = {};   // listingId -> {seller, nft, tokenId}
    this.rarityCache = {};    // dragon tokenId -> rarity (for unstakes)
    this.lastHead = 0;
    this.loading = false;
  }

  Feed.prototype.getProvider = function () {
    /* batchMaxCount 1: ethers' batched JSON-RPC stalls against some
       public RPCs/proxies — plain single requests are fast everywhere. */
    if (!this.provider) this.provider = new ethers.JsonRpcProvider(RPCS[this.rpcIdx], undefined, { batchMaxCount: 1 });
    return this.provider;
  };
  Feed.prototype.switchRpc = function () {
    this.rpcIdx = (this.rpcIdx + 1) % RPCS.length;
    this.provider = new ethers.JsonRpcProvider(RPCS[this.rpcIdx], undefined, { batchMaxCount: 1 });
  };

  Feed.prototype.scanSpecRange = async function (provider, spec, fromBlock, toBlock) {
    var address = addrOf(spec.c);
    var topic = IFACE[spec.c].getEvent(spec.ev).topicHash;
    var self = this;
    for (var s = fromBlock; s <= toBlock; s += CHUNK) {
      var e = Math.min(s + CHUNK - 1, toBlock);
      try {
        var logs = await provider.getLogs({ address: address, topics: [topic], fromBlock: s, toBlock: e });
        logs.forEach(function (log) {
          var key = address + "|" + log.transactionHash + "|" + log.index;
          if (self.seen[key]) return;
          self.seen[key] = true;
          var parsed = null;
          try { parsed = IFACE[spec.c].parseLog(log); } catch (err) { /* skip undecodable */ }
          if (!parsed) return;
          self.raw.push({
            contract: spec.c, ev: spec.ev, args: parsed.args,
            block: log.blockNumber, idx: log.index, tx: log.transactionHash
          });
        });
      } catch (err) {
        /* one failing query must not blank the feed — queue it for a
           retry on the next refresh tick instead of losing that slice */
        self.failedChunks.push({ spec: spec, from: s, to: e });
      }
    }
  };

  Feed.prototype.scanRange = async function (fromBlock, toBlock) {
    var provider = this.getProvider();
    var self = this;
    var jobs = SPECS.map(function (spec) { return self.scanSpecRange(provider, spec, fromBlock, toBlock); });
    await Promise.all(jobs);
    if (this.raw.length > 4000) this.raw = this.raw.slice(this.raw.length - 4000);
  };

  Feed.prototype.retryFailed = async function () {
    if (!this.failedChunks.length) return;
    var provider = this.getProvider();
    var pending = this.failedChunks;
    this.failedChunks = [];
    var self = this;
    var jobs = pending.map(function (f) { return self.scanSpecRange(provider, f.spec, f.from, f.to); });
    await Promise.all(jobs);
  };

  /* Group raw events into display rows, newest first. */
  Feed.prototype.buildRows = function () {
    var self = this;
    var byTx = {};
    this.raw.forEach(function (r) {
      (byTx[r.tx] = byTx[r.tx] || []).push(r);
    });
    var rows = [];
    var market = addrOf("market"), staking = addrOf("staking");
    Object.keys(byTx).forEach(function (tx) {
      var evs = byTx[tx];
      function find(contract, ev) {
        for (var i = 0; i < evs.length; i++) if (evs[i].contract === contract && evs[i].ev === ev) return evs[i];
        return null;
      }
      var opened = find("pack", "PackOpenedPrize");
      var minted = find("pack", "PackMinted");
      var staked = find("staking", "Staked");
      var unstaked = find("staking", "Unstaked");
      var claimed = find("staking", "Claimed");
      var listed = find("market", "Listed");
      var sold = find("market", "Sold");
      var cancelled = find("market", "Cancelled");
      var first = evs[0];
      var base = { tx: tx, block: first.block, idx: first.idx };

      if (opened) {
        var bonus = find("pack", "PackOpenedTokenBonus");
        rows.push(Object.assign({}, base, {
          type: "OPEN", actor: opened.args.opener,
          packId: opened.args.packId, dragonId: opened.args.prizeTokenId,
          rarity: Number(opened.args.rarity),
          bonus: bonus ? bonus.args.tokenAmount : null
        }));
      } else if (minted) {
        rows.push(Object.assign({}, base, {
          type: "MINT", actor: minted.args.to, packId: minted.args.tokenId
        }));
      }
      if (staked) rows.push(Object.assign({}, base, {
        type: "STAKE", actor: staked.args.owner, dragonId: staked.args.tokenId, rarity: Number(staked.args.rarity)
      }));
      if (unstaked) rows.push(Object.assign({}, base, {
        type: "UNSTAKE", actor: unstaked.args.owner, dragonId: unstaked.args.tokenId,
        rarity: (self.rarityCache[unstaked.args.tokenId.toString()] !== undefined)
          ? self.rarityCache[unstaked.args.tokenId.toString()] : null
      }));
      if (claimed) rows.push(Object.assign({}, base, {
        type: "CLAIM", actor: claimed.args.user, amount: claimed.args.amount
      }));
      if (listed) rows.push(Object.assign({}, base, {
        type: "LIST", actor: listed.args.seller, listingId: listed.args.listingId,
        nft: listed.args.nft, tokenId: listed.args.tokenId, price: listed.args.price
      }));
      if (sold) {
        var ls = self.listingCache[sold.args.listingId.toString()];
        rows.push(Object.assign({}, base, {
          type: "BUY", actor: sold.args.buyer, listingId: sold.args.listingId, price: sold.args.price,
          nft: ls ? ls.nft : null, tokenId: ls ? ls.tokenId : null, seller: ls ? ls.seller : null
        }));
      }
      if (cancelled && !sold) {
        var lc = self.listingCache[cancelled.args.listingId.toString()];
        rows.push(Object.assign({}, base, {
          type: "CANCEL", actor: lc ? lc.seller : null, listingId: cancelled.args.listingId,
          nft: lc ? lc.nft : null, tokenId: lc ? lc.tokenId : null
        }));
      }

      /* Plain wallet-to-wallet transfers only when the tx carries no
         richer action row (mints, burns, escrow and vault moves are
         already covered by the rows above). */
      var classified = opened || minted || staked || unstaked || listed || sold || cancelled;
      if (!classified) {
        evs.forEach(function (r) {
          if (r.ev !== "Transfer") return;
          var from = r.args.from, to = r.args.to;
          if (from === ZERO || to === ZERO) return;
          if (isAddrEq(from, market) || isAddrEq(to, market) || isAddrEq(from, staking) || isAddrEq(to, staking)) return;
          rows.push(Object.assign({}, base, {
            type: "TRANSFER", actor: from, toAddr: to,
            kind: r.contract === "prize" ? "Dragon" : "PACK",
            tokenId: r.args.tokenId, idx: r.idx, block: r.block
          }));
        });
      }
    });
    rows.sort(function (a, b) { return (b.block - a.block) || (b.idx - a.idx); });
    return rows;
  };

  /* Fill in the extras for the rows about to be displayed. */
  Feed.prototype.enrich = async function (rows) {
    var provider = this.getProvider();
    var self = this;
    var jobs = [];
    rows.forEach(function (row) {
      if (row.type === "MINT" && self.txData[row.tx] === undefined) {
        self.txData[row.tx] = null; // in-flight marker
        jobs.push(provider.getTransaction(row.tx).then(function (tx) {
          self.txData[row.tx] = tx ? tx.data : null;
        }).catch(function () { delete self.txData[row.tx]; /* retry next refresh */ }));
      }
      if ((row.type === "BUY" || row.type === "CANCEL") && row.tokenId === null
          && self.listingCache[row.listingId.toString()] === undefined) {
        self.listingCache[row.listingId.toString()] = null; // in-flight marker
        var market = new ethers.Contract(addrOf("market"), [
          "function getListing(uint256 listingId) view returns (tuple(address seller, address nft, uint256 tokenId, uint256 price, bool active))"
        ], provider);
        jobs.push(market.getListing(row.listingId).then(function (l) {
          self.listingCache[row.listingId.toString()] = { seller: l.seller, nft: l.nft, tokenId: l.tokenId };
          row.seller = l.seller; row.nft = l.nft; row.tokenId = l.tokenId;
          if (row.type === "CANCEL" && !row.actor) row.actor = l.seller;
        }).catch(function () { delete self.listingCache[row.listingId.toString()]; }));
      }
      if (row.type === "UNSTAKE" && row.rarity === null
          && self.rarityCache[row.dragonId.toString()] === undefined) {
        self.rarityCache[row.dragonId.toString()] = null; // in-flight marker
        var prize = new ethers.Contract(addrOf("prize"), [
          "function rarityOf(uint256 tokenId) view returns (uint8)"
        ], provider);
        jobs.push(prize.rarityOf(row.dragonId).then(function (r) {
          self.rarityCache[row.dragonId.toString()] = Number(r);
          row.rarity = Number(r);
        }).catch(function () { delete self.rarityCache[row.dragonId.toString()]; }));
      }
      if (self.blockTs[row.block] === undefined) {
        self.blockTs[row.block] = 0; // placeholder against duplicate fetches
        jobs.push(provider.getBlock(row.block).then(function (b) {
          if (b) self.blockTs[row.block] = b.timestamp;
          else delete self.blockTs[row.block];
        }).catch(function () { delete self.blockTs[row.block]; /* retry next refresh */ }));
      }
    });
    await Promise.all(jobs);
  };

  Feed.prototype.nftLabel = function (nft, tokenId) {
    if (tokenId === null || tokenId === undefined) return null;
    if (nft && isAddrEq(nft, addrOf("prize"))) return "Dragon #" + tokenId.toString();
    return "PACK #" + tokenId.toString();
  };

  Feed.prototype.render = function (rows) {
    var el = this.el;
    el.innerHTML = "";
    if (!rows.length) {
      var empty = document.createElement("div");
      empty.className = "market-empty";
      empty.innerHTML = "<b>No activity yet.</b><br>The hoard is quiet — mints, opens, stakes and trades will appear here the moment they land on-chain.";
      el.appendChild(empty);
      return;
    }
    var frag = document.createDocumentFragment();
    var self = this;
    rows.forEach(function (row) { frag.appendChild(self.renderRow(row)); });
    el.appendChild(frag);
  };

  Feed.prototype.renderRow = function (row) {
    var wrap = document.createElement("div");
    wrap.className = "act-row";
    var badge = document.createElement("span");
    badge.className = "act-badge " + row.type.toLowerCase();
    badge.textContent = row.type;
    wrap.appendChild(badge);

    var main = document.createElement("div");
    main.className = "act-main";
    var text = document.createElement("div");
    text.className = "act-text";
    var rar = function (r) {
      if (r === null || r === undefined) return "";
      var s = document.createElement("span");
      s.className = "chip " + RARITY[r].toLowerCase();
      s.textContent = RARITY[r];
      return s;
    };
    var add = function (t) { text.appendChild(document.createTextNode(t)); };
    var bold = function (t) { var b = document.createElement("b"); b.textContent = t; text.appendChild(b); return b; };

    switch (row.type) {
      case "MINT": {
        bold("PACK #" + row.packId.toString()); add(" minted");
        var data = this.txData[row.tx];
        if (data && data.indexOf(SEL_MINT_FREE) === 0) add(" · free mint");
        else if (data && data.indexOf(SEL_MINT_PAID) === 0) add(" · paid mint");
        break;
      }
      case "OPEN": {
        add("Opened "); bold("PACK #" + row.packId.toString());
        add(" → "); bold("Dragon #" + row.dragonId.toString());
        var ro = rar(row.rarity); if (ro) { add(" "); text.appendChild(ro); }
        if (row.bonus !== null && row.bonus !== undefined) add(" · +" + fmtPACK(row.bonus) + " PACK bonus");
        break;
      }
      case "STAKE": {
        add("Staked "); bold("Dragon #" + row.dragonId.toString());
        var rs = rar(row.rarity); if (rs) { add(" "); text.appendChild(rs); }
        break;
      }
      case "UNSTAKE": {
        add("Unstaked "); bold("Dragon #" + row.dragonId.toString());
        var rr = rar(row.rarity); if (rr) { add(" "); text.appendChild(rr); }
        break;
      }
      case "CLAIM": {
        add("Claimed "); bold(fmtPACK(row.amount) + " PACK"); add(" staking rewards");
        break;
      }
      case "LIST": {
        add("Listed "); bold(this.nftLabel(row.nft, row.tokenId) || ("Listing #" + row.listingId.toString()));
        add(" for "); bold(fmtBNB(row.price) + " BNB");
        break;
      }
      case "BUY": {
        add("Bought "); bold(this.nftLabel(row.nft, row.tokenId) || ("Listing #" + row.listingId.toString()));
        add(" for "); bold(fmtBNB(row.price) + " BNB");
        if (row.seller) add(" · from " + short(row.seller));
        break;
      }
      case "CANCEL": {
        add("Cancelled listing of "); bold(this.nftLabel(row.nft, row.tokenId) || ("Listing #" + row.listingId.toString()));
        break;
      }
      case "TRANSFER": {
        bold(row.kind + " #" + row.tokenId.toString()); add(" transferred to " + short(row.toAddr));
        break;
      }
    }
    main.appendChild(text);

    var meta = document.createElement("div");
    meta.className = "act-meta";
    var ts = this.blockTs[row.block];
    meta.textContent = (row.actor ? short(row.actor) : "—") + " · " + (ts ? relTime(ts) : "block " + row.block);
    main.appendChild(meta);
    wrap.appendChild(main);

    var link = document.createElement("a");
    link.className = "act-tx";
    link.href = "https://bscscan.com/tx/" + row.tx;
    link.target = "_blank"; link.rel = "noopener";
    link.textContent = "tx ↗";
    wrap.appendChild(link);
    return wrap;
  };

  Feed.prototype.renderState = function (kind, retryFn) {
    var el = this.el;
    el.innerHTML = "";
    var box = document.createElement("div");
    box.className = "market-empty";
    if (kind === "loading") {
      box.innerHTML = "<b>Reading the chain…</b><br>Scanning every PACK contract event since launch.";
    } else {
      box.innerHTML = "<b>Couldn't reach BSC just now.</b><br>The feed reads a public RPC directly — it usually answers on a retry.";
      var btn = document.createElement("button");
      btn.className = "btn ghost"; btn.type = "button"; btn.textContent = "Retry";
      btn.style.marginTop = "12px";
      btn.addEventListener("click", retryFn);
      box.appendChild(document.createElement("br"));
      box.appendChild(btn);
    }
    el.appendChild(box);
  };

  Feed.prototype.load = async function (initial) {
    if (this.loading) return;
    this.loading = true;
    var self = this;
    try {
      var provider = this.getProvider();
      var head = await provider.getBlockNumber();
      var from = initial ? DEPLOY_BLOCK : this.lastHead + 1;
      if (from <= head) await this.scanRange(from, head);
      this.lastHead = head;
      await this.retryFailed();
      var rows = this.buildRows().slice(0, this.limit);
      await this.enrich(rows);
      this.render(rows);
    } catch (e) {
      if (initial) {
        /* one retry on the fallback RPC before showing the error state */
        try {
          this.switchRpc();
          this.seen = {}; this.raw = []; this.failedChunks = [];
          var p2 = this.getProvider();
          var head2 = await p2.getBlockNumber();
          await this.scanRange(DEPLOY_BLOCK, head2);
          this.lastHead = head2;
          await this.retryFailed();
          var rows2 = this.buildRows().slice(0, this.limit);
          await this.enrich(rows2);
          this.render(rows2);
        } catch (e2) {
          this.renderState("error", function () { self.load(true); });
        }
      }
      /* refresh failures stay silent — the last good render stays up */
    } finally {
      this.loading = false;
    }
  };

  document.addEventListener("DOMContentLoaded", function () {
    var el = document.getElementById("activityFeed");
    if (!el || typeof ethers === "undefined") return;
    var feed = new Feed(el);
    feed.renderState("loading");
    feed.load(true);
    setInterval(function () { feed.load(false); }, REFRESH_MS);
    /* keep the relative times fresh between chain refreshes */
    setInterval(function () {
      if (feed.raw.length) feed.render(feed.buildRows().slice(0, feed.limit));
    }, 60000);
  });
})();
