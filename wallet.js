/* ============================================================
   DRAGON PACK — shared wallet layer for the action pages.
   Plain window.ethereum (MetaMask / OKX / Trust …) + ethers v6.
   Every write on mint / open / stake / market goes through here,
   in the browser, signed by the visitor's own wallet.
   ============================================================ */
(function () {
  "use strict";

  var BSC_CHAIN_ID = "0x38"; // 56
  var BSC_RPC = "https://bsc-dataseed1.bnbchain.org";
  var BSC_PARAMS = {
    chainId: BSC_CHAIN_ID,
    chainName: "BNB Smart Chain",
    nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 },
    rpcUrls: [BSC_RPC],
    blockExplorerUrls: ["https://bscscan.com"]
  };

  var _account = null;
  var _provider = null; // BrowserProvider once connected
  var _readProvider = null;

  function hasWallet() {
    return typeof window !== "undefined" && !!window.ethereum;
  }

  function readProvider() {
    if (_provider) return _provider;
    if (!_readProvider) _readProvider = new ethers.JsonRpcProvider(BSC_RPC);
    return _readProvider;
  }

  /* Read-only contract (works before/without a wallet connection). */
  function readContract(address, abi) {
    return new ethers.Contract(address, abi, readProvider());
  }

  /* Write-capable contract bound to the connected signer. */
  async function writeContract(address, abi) {
    var signer = await signerOrThrow();
    return new ethers.Contract(address, abi, signer);
  }

  async function signerOrThrow() {
    if (!_provider) await connectWallet();
    return _provider.getSigner();
  }

  function account() { return _account; }

  async function ensureBsc() {
    var current = await window.ethereum.request({ method: "eth_chainId" });
    if (current === BSC_CHAIN_ID) return;
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: BSC_CHAIN_ID }]
      });
    } catch (e) {
      if (e && e.code === 4902) {
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [BSC_PARAMS]
        });
      } else { throw e; }
    }
  }

  function paintConnectButtons() {
    document.querySelectorAll(".connectBtn").forEach(function (b) {
      if (_account) {
        b.textContent = _account.slice(0, 6) + "…" + _account.slice(-4);
        b.classList.add("on");
      } else {
        b.textContent = "Connect Wallet";
        b.classList.remove("on");
      }
    });
  }

  async function connectWallet() {
    if (!hasWallet()) {
      throw new Error("No wallet found — install MetaMask, or open this page inside your wallet app's browser.");
    }
    await ensureBsc();
    var accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    if (!accounts || !accounts.length) throw new Error("No account selected in the wallet.");
    _provider = new ethers.BrowserProvider(window.ethereum);
    _account = ethers.getAddress(accounts[0]);
    paintConnectButtons();
    document.dispatchEvent(new CustomEvent("wallet:connected", { detail: { account: _account } }));
    return _account;
  }

  /* Bind every .connectBtn on the page; silent reconnect if the wallet
     already authorised this site. */
  function initWallet() {
    document.querySelectorAll(".connectBtn").forEach(function (b) {
      b.addEventListener("click", function () {
        connectWallet().catch(function (e) {
          var st = document.querySelector("[data-wallet-status]");
          if (st) { st.textContent = humanError(e); st.className = "status bad"; }
          else alert(humanError(e));
        });
      });
    });
    if (hasWallet()) {
      window.ethereum.request({ method: "eth_accounts" }).then(function (accs) {
        if (accs && accs.length) {
          window.ethereum.request({ method: "eth_chainId" }).then(function (cid) {
            if (cid === BSC_CHAIN_ID) {
              _provider = new ethers.BrowserProvider(window.ethereum);
              _account = ethers.getAddress(accs[0]);
              paintConnectButtons();
              document.dispatchEvent(new CustomEvent("wallet:connected", { detail: { account: _account } }));
            }
          }).catch(function () {});
        }
      }).catch(function () {});
      window.ethereum.on("accountsChanged", function () { window.location.reload(); });
      window.ethereum.on("chainChanged", function () { window.location.reload(); });
    }
  }

  /* ---------- status + errors ---------- */

  function setStatus(id, msg, kind) {
    var el = document.getElementById(id);
    if (!el) return;
    el.textContent = msg || "";
    el.className = "status" + (kind ? " " + kind : "");
  }

  var ERROR_TEXT = {
    MintClosed: "Minting is not open yet.",
    NoAgentID: "This wallet holds no Binance Agent ID — the mint gate is working. Minting needs an Agent ID wallet.",
    FreeAlreadyClaimed: "This wallet already claimed its free pack.",
    FreeNotClaimed: "Claim the free pack first — paid minting unlocks after mintFree.",
    MaxPerAgentReached: "This wallet already minted the maximum of 10 packs.",
    SupplyExhausted: "Sold out — the full supply has been minted.",
    InsufficientPayment: "Not enough BNB sent with the call.",
    OpenDisabled: "Opening is not enabled yet.",
    NotAuthorized: "You don't own that token.",
    NonexistentToken: "That token ID doesn't exist.",
    PrizeExhausted: "The dragon supply is exhausted — opening is paused.",
    AlreadyListed: "That token is already listed on the market.",
    ListingNotActive: "That listing is no longer active.",
    NotSeller: "Only the seller can cancel that listing.",
    NotTokenOwner: "You don't own that token.",
    PriceZero: "Price must be above zero.",
    AlreadyStaked: "That dragon is already staked.",
    NotStaked: "That dragon isn't staked.",
    NotStakeOwner: "That stake belongs to a different wallet.",
    TransferFailed: "A transfer inside the call failed — nothing was charged beyond gas."
  };

  function humanError(e) {
    if (!e) return "Something went wrong.";
    if (e.code === 4001 || e.code === "ACTION_REJECTED") return "Rejected in the wallet — nothing was sent.";
    var hay = [e.message, e.reason, e.shortMessage, e.info && e.info.error && e.info.error.message].filter(Boolean).join(" ");
    for (var name in ERROR_TEXT) {
      if (hay.indexOf(name) !== -1) return ERROR_TEXT[name];
    }
    if (/insufficient funds/i.test(hay)) return "Not enough BNB in the wallet for this call plus gas.";
    if (/user rejected|denied/i.test(hay)) return "Rejected in the wallet — nothing was sent.";
    if (e.reason) return e.reason;
    if (e.shortMessage) return e.shortMessage;
    return (e.message || "Transaction failed.").split("\n")[0].slice(0, 220);
  }

  /* Run a write tx with status updates; resolves to the receipt. */
  async function runTx(statusId, label, txPromise) {
    setStatus(statusId, label + " — confirm in your wallet…");
    try {
      var tx = await txPromise;
      setStatus(statusId, label + " sent — waiting for confirmation…");
      var rc = await tx.wait();
      setStatus(statusId, label + " confirmed ✓ (tx " + rc.hash.slice(0, 10) + "…)", "ok");
      return rc;
    } catch (e) {
      setStatus(statusId, humanError(e), "bad");
      throw e;
    }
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

  document.addEventListener("DOMContentLoaded", initWallet);

  window.PackWallet = {
    hasWallet: hasWallet,
    connect: connectWallet,
    account: account,
    readContract: readContract,
    writeContract: writeContract,
    setStatus: setStatus,
    humanError: humanError,
    runTx: runTx,
    fmtBNB: fmtBNB,
    fmtPACK: fmtPACK
  };
})();
