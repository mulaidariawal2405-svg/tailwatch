/* TailWatch — Long-tail Solana screener + paper trading.
   Data: CoinGecko API (public by default; optional Analyst key in Settings).
   - "Long Tail" tab: onchain trending + new Solana pools (true micro-caps).
   - "Established" tab: Solana ecosystem markets (larger caps, full charts).
   Solana: public mainnet RPC + Phantom wallet connect. Paper trading only. */
(function () {
  "use strict";
  var CG_PUBLIC = "https://api.coingecko.com/api/v3";
  var CG_PRO = "https://pro-api.coingecko.com/api/v3";
  var SOL_RPC = "https://api.mainnet-beta.solana.com";
  var PAPER_START = 10000;
  var LS_KEY = "tailwatch_api_key";
  var LS_PAPER = "tailwatch_paper_v1";

  var $ = function (id) { return document.getElementById(id); };
  var fmtUSD = function (n, d) {
    if (n == null || isNaN(n)) return "—";
    var a = Math.abs(n), digits;
    if (d != null) digits = d;
    else if (a >= 100) digits = 0;
    else if (a >= 1) digits = 2;
    else if (a >= 0.0001) digits = 4;
    else if (a >= 0.000001) digits = 6;
    else digits = 8;
    return "$" + n.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
  };
  var fmtNum = function (n) {
    if (n == null || isNaN(n)) return "—";
    if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
    return String(Math.round(n));
  };
  var fmtPct = function (n) {
    if (n == null || isNaN(n)) return "—";
    return (n >= 0 ? "+" : "") + n.toFixed(2) + "%";
  };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var num = function (v) { var n = Number(v); return isNaN(n) ? null : n; };

  function apiKey() { try { return localStorage.getItem(LS_KEY) || ""; } catch (e) { return ""; } }
  function cgBase() { return apiKey() ? CG_PRO : CG_PUBLIC; }
  async function cg(path) {
    var url = cgBase() + path;
    var r = await fetch(url, { headers: apiKey() ? { "x-cg-pro-api-key": apiKey() } : {} });
    if (!r.ok) throw new Error("CoinGecko HTTP " + r.status);
    return r.json();
  }
  async function solRpc(method, params) {
    var r = await fetch(SOL_RPC, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: method, params: params }) });
    var j = await r.json();
    if (j.error) throw new Error(j.error.message || "Solana RPC error");
    return j.result;
  }

  /* ---------- risk score (0-100, higher = riskier) ---------- */
  function riskScore(t, holders) {
    var s = 50, f = [];
    var mcap = t.marketCap || 0, vol = t.volume24h || 0, chg = t.change24h || 0;
    if (mcap > 0) {
      if (mcap < 1e5) { s += 20; f.push("FDV/market cap under $100K (+20)"); }
      else if (mcap < 1e6) { s += 16; f.push("FDV/market cap under $1M (+16)"); }
      else if (mcap < 1e7) { s += 10; f.push("FDV/market cap under $10M (+10)"); }
      else if (mcap < 1e8) { s += 4; f.push("FDV/market cap under $100M (+4)"); }
      else { s -= 8; f.push("Market cap over $100M (-8)"); }
    }
    if (t.liquidity != null) {
      if (t.liquidity < 1e4) { s += 12; f.push("Liquidity under $10K, very thin (+12)"); }
      else if (t.liquidity < 1e5) { s += 6; f.push("Liquidity under $100K (+6)"); }
      else { s -= 6; f.push("Liquidity over $100K (-6)"); }
    }
    if (mcap > 0 && vol > 0) {
      var ratio = vol / mcap;
      if (ratio > 0.5) { s -= 8; f.push("24h volume over 50% of market cap, liquid (-8)"); }
      else if (ratio < 0.05) { s += 10; f.push("24h volume under 5% of market cap, thin (+10)"); }
    }
    var v = Math.abs(chg);
    if (v > 50) { s += 12; f.push("24h move over 50%, very volatile (+12)"); }
    else if (v > 20) { s += 6; f.push("24h move over 20% (+6)"); }
    else if (v < 5) { s -= 4; f.push("24h move under 5%, calmer (-4)"); }
    if (t.poolAge) {
      var ageH = (Date.now() - new Date(t.poolAge).getTime()) / 36e5;
      if (ageH < 24) { s += 8; f.push("Pool created under 24h ago (+8)"); }
      else if (ageH < 168) { s += 4; f.push("Pool created under 7 days ago (+4)"); }
      else { s -= 4; f.push("Pool older than 7 days (-4)"); }
    }
    if (holders && holders.top10Pct != null) {
      if (holders.top10Pct > 50) { s += 14; f.push("Top 10 holders own over 50% (+14)"); }
      else if (holders.top10Pct > 30) { s += 7; f.push("Top 10 holders own over 30% (+7)"); }
      else { s -= 6; f.push("Top 10 holders under 30%, spread out (-6)"); }
    }
    s = Math.max(0, Math.min(100, Math.round(s)));
    var label = s < 35 ? "Low" : s < 65 ? "Medium" : "High";
    return { score: s, label: label, factors: f };
  }
  function riskClass(s) { return s < 35 ? "risk-low" : s < 65 ? "risk-mid" : "risk-high"; }

  /* ---------- state ---------- */
  var pools = [], coins = [], selected = null, selectedHolders = null, wallet = null, source = "pools";
  var paper = loadPaper();
  function loadPaper() {
    try { var p = JSON.parse(localStorage.getItem(LS_PAPER) || "null"); if (p && p.cash != null) return p; } catch (e) {}
    return { cash: PAPER_START, positions: {}, log: [] };
  }
  function savePaper() { try { localStorage.setItem(LS_PAPER, JSON.stringify(paper)); } catch (e) {} }
  function currentList() { return source === "pools" ? pools : coins; }

  /* ---------- data loading ---------- */
  function poolToToken(p) {
    var a = p.attributes || {};
    var rel = (p.relationships && p.relationships.base_token && p.relationships.base_token.data) || {};
    var mint = (rel.id || "").replace(/^solana_/, "");
    var name = a.name || "";
    var sym = name.split(" / ")[0] || name;
    var dex = (p.relationships && p.relationships.dex && p.relationships.dex.data && p.relationships.dex.data.id) || "";
    return {
      kind: "pool", id: "pool:" + (a.address || p.id), symbol: sym, name: name,
      price: num(a.base_token_price_usd), change24h: num(a.price_change_percentage && a.price_change_percentage.h24),
      marketCap: num(a.market_cap_usd) || num(a.fdv_usd), volume24h: num(a.volume_usd && a.volume_usd.h24),
      liquidity: num(a.reserve_in_usd), poolAge: a.pool_created_at || null, dex: dex, mint: mint || null,
      momentum: a.price_change_percentage || null,
      txns: a.transactions && a.transactions.h24 ? { buys: a.transactions.h24.buys, sells: a.transactions.h24.sells, unique: a.transactions.h24.unique_traders } : null,
      image: null
    };
  }
  async function loadPools() {
    var seen = {};
    var out = [];
    var lists = await Promise.all([
      cg("/onchain/networks/solana/trending_pools").catch(function () { return { data: [] }; }),
      cg("/onchain/networks/solana/new_pools").catch(function () { return { data: [] }; })
    ]);
    lists.forEach(function (l) {
      (l.data || []).forEach(function (p) {
        var t = poolToToken(p);
        if (!t.price || !t.marketCap) return;
        if (seen[t.id]) return;
        seen[t.id] = true; out.push(t);
      });
    });
    pools = out;
  }
  async function loadCoins() {
    var data = await cg("/coins/markets?vs_currency=usd&category=solana-ecosystem&order=market_cap_desc&per_page=100&page=1&price_change_percentage=24h");
    coins = data.filter(function (t) { return t.market_cap > 0 && t.current_price != null; }).map(function (t) {
      return { kind: "coin", id: "coin:" + t.id, coinId: t.id, symbol: (t.symbol || "").toUpperCase(), name: t.name,
        price: t.current_price, change24h: t.price_change_percentage_24h, marketCap: t.market_cap,
        volume24h: t.total_volume, liquidity: null, poolAge: null, dex: null, mint: null,
        momentum: null, txns: null, image: t.image || null,
        high24h: t.high_24h, low24h: t.low_24h, ath: t.ath, athChange: t.ath_change_percentage,
        circulating: t.circulating_supply };
    });
  }
  async function loadScreener() {
    $("screenerStatus").textContent = "Loading tokens from CoinGecko…";
    try {
      await Promise.all([loadPools(), loadCoins()]);
      $("tokenCount").textContent = pools.length + " pools · " + coins.length + " coins";
      renderScreener();
      $("screenerStatus").textContent = "Updated " + new Date().toLocaleTimeString() + " · Data by CoinGecko";
    } catch (e) {
      $("screenerStatus").textContent = "CoinGecko request failed (" + e.message + "). Public API is rate-limited; try Refresh in a minute, or add an Analyst key in Settings.";
    }
  }

  /* ---------- screener render ---------- */
  function filteredTokens() {
    var q = ($("searchInput").value || "").toLowerCase();
    var mf = $("mcapFilter").value, sort = $("sortSelect").value;
    var list = currentList().filter(function (t) {
      if (q && (t.name + " " + t.symbol).toLowerCase().indexOf(q) < 0) return false;
      var m = t.marketCap || 0;
      if (mf === "lt1" && m >= 1e6) return false;
      if (mf === "1-10" && (m < 1e6 || m >= 1e7)) return false;
      if (mf === "10-100" && (m < 1e7 || m >= 1e8)) return false;
      if (mf === "gt100" && m < 1e8) return false;
      return true;
    });
    list.sort(function (a, b) {
      if (sort === "mcap_asc") return (a.marketCap || 0) - (b.marketCap || 0);
      if (sort === "mcap_desc") return (b.marketCap || 0) - (a.marketCap || 0);
      if (sort === "vol_desc") return (b.volume24h || 0) - (a.volume24h || 0);
      if (sort === "chg_desc") return (b.change24h || 0) - (a.change24h || 0);
      if (sort === "chg_asc") return (a.change24h || 0) - (b.change24h || 0);
      if (sort === "risk_asc") return riskScore(a).score - riskScore(b).score;
      return 0;
    });
    return list;
  }
  function renderScreener() {
    var list = filteredTokens();
    var isPools = source === "pools";
    $("screenerTitle").innerHTML = isPools
      ? "Long-Tail Screener <span class='sub'>trending + new Solana pools · CoinGecko onchain</span>"
      : "Established Tokens <span class='sub'>Solana ecosystem · CoinGecko markets</span>";
    var html = list.map(function (t) {
      var r = riskScore(t);
      var chg = t.change24h || 0;
      var extra = isPools
        ? "<td>" + fmtUSD(t.liquidity, 0) + "</td>"
        : "<td>" + fmtUSD(t.volume24h, 0) + "</td>";
      return "<tr data-id='" + esc(t.id) + "' class='" + (selected && selected.id === t.id ? "selected" : "") + "'>" +
        "<td><span class='token-cell'>" + (t.image ? "<img src='" + esc(t.image) + "' alt='' onerror=\"this.style.display='none'\">" : "") +
        "<span><strong>" + esc(t.symbol) + "</strong> <span class='sym'>" + esc(t.name) + "</span></span></span></td>" +
        "<td>" + fmtUSD(t.price) + "</td>" +
        "<td class='" + (chg >= 0 ? "up" : "down") + "'>" + fmtPct(chg) + "</td>" +
        "<td>" + fmtUSD(t.marketCap, 0) + "</td>" +
        "<td>" + fmtUSD(t.volume24h, 0) + "</td>" + extra +
        "<td><span class='risk-badge " + riskClass(r.score) + "'>" + r.score + " · " + r.label + "</span></td>" +
        "<td><button class='btn ghost small' data-view='" + esc(t.id) + "'>Inspect</button></td></tr>";
    }).join("");
    $("screenerBody").innerHTML = html || "<tr><td colspan='8'>No tokens match the current filters.</td></tr>";
    $("liqHead").textContent = isPools ? "Liquidity" : "24h volume";
    Array.prototype.forEach.call(document.querySelectorAll("#screenerBody tr[data-id]"), function (tr) {
      tr.addEventListener("click", function () { selectToken(tr.getAttribute("data-id")); });
    });
    Array.prototype.forEach.call(document.querySelectorAll("#screenerBody [data-view]"), function (b) {
      b.addEventListener("click", function (ev) { ev.stopPropagation(); selectToken(b.getAttribute("data-view")); });
    });
  }

  /* ---------- token detail ---------- */
  function findToken(id) {
    return pools.concat(coins).find(function (x) { return x.id === id; });
  }
  async function selectToken(id) {
    var t = findToken(id);
    if (!t) return;
    selected = t; selectedHolders = null;
    renderScreener();
    $("detailEmpty").hidden = true; $("detailBody").hidden = false;
    $("detailTitle").textContent = t.symbol + " — " + t.name;
    $("detailPrice").textContent = fmtUSD(t.price);
    var chg = t.change24h || 0;
    var chgEl = $("detailChg");
    chgEl.textContent = fmtPct(chg) + " (24h)";
    chgEl.className = "chg " + (chg >= 0 ? "up" : "down");
    var r = riskScore(t);
    setRisk(r);
    var stats = "<dt>Market cap / FDV</dt><dd>" + fmtUSD(t.marketCap, 0) + "</dd>" +
      "<dt>24h volume</dt><dd>" + fmtUSD(t.volume24h, 0) + "</dd>";
    if (t.kind === "pool") {
      stats += "<dt>Liquidity (reserve)</dt><dd>" + fmtUSD(t.liquidity, 0) + "</dd>" +
        "<dt>DEX</dt><dd>" + esc(t.dex || "—") + "</dd>" +
        "<dt>Pool created</dt><dd>" + (t.poolAge ? new Date(t.poolAge).toLocaleString() : "—") + "</dd>" +
        (t.txns ? "<dt>24h trades</dt><dd>" + t.txns.buys + " buys / " + t.txns.sells + " sells · " + t.txns.unique + " traders</dd>" : "") +
        "<dt>Data source</dt><dd>CoinGecko onchain</dd>";
    } else {
      stats += "<dt>24h high / low</dt><dd>" + fmtUSD(t.high24h) + " / " + fmtUSD(t.low24h) + "</dd>" +
        "<dt>All-time high</dt><dd>" + fmtUSD(t.ath) + " (" + fmtPct(t.athChange) + ")</dd>" +
        "<dt>Circulating supply</dt><dd>" + fmtNum(t.circulating) + "</dd>" +
        "<dt>Data source</dt><dd>CoinGecko markets</dd>";
    }
    $("detailStats").innerHTML = stats;
    drawChartLoading();
    if (t.kind === "pool") drawMomentum(t);
    else loadChart(t.coinId);
    loadOnchain(t);
    renderPortfolio();
  }
  function setRisk(r) {
    $("riskScore").textContent = r.score + " / 100 · " + r.label;
    $("riskFill").style.width = r.score + "%";
    $("riskFill").style.background = r.score < 35 ? "var(--green)" : r.score < 65 ? "var(--amber)" : "var(--red)";
    $("riskFactors").innerHTML = r.factors.map(function (f) { return "<li>" + esc(f) + "</li>"; }).join("");
  }
  function drawChartLoading() {
    var c = $("chartCanvas"), ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#8b9bb4"; ctx.font = "14px sans-serif";
    ctx.fillText("Loading chart from CoinGecko…", 16, 30);
  }
  function drawMomentum(t) {
    var c = $("chartCanvas"), ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    var m = t.momentum || {};
    var keys = ["m5", "m15", "m30", "h1", "h6", "h24"];
    var labels = ["5m", "15m", "30m", "1h", "6h", "24h"];
    var vals = keys.map(function (k) { return num(m[k]); });
    var maxV = Math.max.apply(null, vals.map(function (v) { return Math.abs(v || 0); }).concat([10]));
    var bw = (c.width - 40) / keys.length;
    ctx.font = "12px sans-serif";
    vals.forEach(function (v, i) {
      var x = 20 + i * bw + bw * 0.15, w = bw * 0.7;
      var h = Math.abs(v || 0) / maxV * (c.height / 2 - 30);
      var midY = c.height / 2;
      ctx.fillStyle = (v || 0) >= 0 ? "#34d399" : "#f87171";
      if ((v || 0) >= 0) ctx.fillRect(x, midY - h, w, h);
      else ctx.fillRect(x, midY, w, h);
      ctx.fillStyle = "#e6edf3";
      ctx.fillText(fmtPct(v), x, (v || 0) >= 0 ? midY - h - 6 : midY + h + 14);
      ctx.fillStyle = "#8b9bb4";
      ctx.fillText(labels[i], x, c.height - 8);
    });
    ctx.strokeStyle = "#1f2a3a"; ctx.beginPath(); ctx.moveTo(10, c.height / 2); ctx.lineTo(c.width - 10, c.height / 2); ctx.stroke();
    ctx.fillStyle = "#8b9bb4"; ctx.font = "12px sans-serif";
    ctx.fillText("Price change by window · Data by CoinGecko", 12, 16);
  }
  async function loadChart(coinId) {
    try {
      var d = await cg("/coins/" + encodeURIComponent(coinId) + "/market_chart?vs_currency=usd&days=7");
      var pts = (d.prices || []).map(function (p) { return p[1]; });
      drawLineChart(pts);
    } catch (e) {
      var c = $("chartCanvas"), ctx = c.getContext("2d");
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.fillStyle = "#8b9bb4"; ctx.font = "14px sans-serif";
      ctx.fillText("Chart unavailable (" + e.message + ").", 16, 30);
    }
  }
  function drawLineChart(pts) {
    var c = $("chartCanvas"), ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    if (!pts.length) { ctx.fillStyle = "#8b9bb4"; ctx.fillText("No chart data.", 16, 30); return; }
    var min = Math.min.apply(null, pts), max = Math.max.apply(null, pts);
    var span = (max - min) || 1, pad = 12;
    ctx.strokeStyle = "#1f2a3a"; ctx.beginPath();
    for (var g = 1; g < 4; g++) { var y = pad + (c.height - 2 * pad) * g / 4; ctx.moveTo(pad, y); ctx.lineTo(c.width - pad, y); }
    ctx.stroke();
    var up = pts[pts.length - 1] >= pts[0];
    ctx.strokeStyle = up ? "#34d399" : "#f87171"; ctx.lineWidth = 2; ctx.beginPath();
    pts.forEach(function (p, i) {
      var x = pad + (c.width - 2 * pad) * i / (pts.length - 1);
      var y = pad + (c.height - 2 * pad) * (1 - (p - min) / span);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.fillStyle = "#8b9bb4"; ctx.font = "12px sans-serif";
    ctx.fillText(fmtUSD(max), pad + 4, pad + 12);
    ctx.fillText(fmtUSD(min), pad + 4, c.height - pad - 4);
    ctx.fillText("7-day price · Data by CoinGecko", pad + 4, c.height - 4);
  }
  async function loadOnchain(t) {
    $("onchainStatus").textContent = "Looking up the Solana contract for this token…";
    $("onchainStats").innerHTML = "";
    try {
      var mint = t.mint;
      if (!mint && t.kind === "coin") {
        var info = await cg("/coins/" + encodeURIComponent(t.coinId) + "?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false");
        mint = info && info.platforms && info.platforms.solana;
        if (mint) t.mint = mint;
      }
      if (!mint) { $("onchainStatus").textContent = "No Solana contract address published for this token on CoinGecko."; return; }
      $("onchainStatus").textContent = "Mint " + mint.slice(0, 6) + "…" + mint.slice(-4) + " · querying Solana RPC…";
      var total = null, top10Pct = null, holderNote = "";
      try {
        var supply = await solRpc("getTokenSupply", [mint]);
        total = supply && supply.value ? Number(supply.value.amount) / Math.pow(10, supply.value.decimals) : null;
      } catch (e) { holderNote = "Supply lookup failed (" + e.message + "). "; }
      try {
        var largest = await solRpc("getTokenLargestAccounts", [mint]);
        var accs = (largest && largest.value) || [];
        var top10 = 0;
        accs.slice(0, 10).forEach(function (a) { top10 += Number(a.uiAmount || 0); });
        if (total) top10Pct = (top10 / total) * 100;
        holderNote += "Top 10 holders from " + accs.length + " accounts shown by RPC.";
      } catch (e) {
        holderNote += "Holder concentration temporarily unavailable (public RPC rate-limits this call); risk score uses market data only.";
      }
      selectedHolders = { top10Pct: top10Pct };
      $("onchainStats").innerHTML =
        "<dt>Token supply</dt><dd>" + fmtNum(total) + "</dd>" +
        "<dt>Top 10 holders</dt><dd>" + (top10Pct == null ? "—" : top10Pct.toFixed(1) + "% of supply") + "</dd>";
      $("onchainStatus").textContent = "Onchain data via Solana RPC (mainnet). " + holderNote;
      setRisk(riskScore(t, selectedHolders));
    } catch (e) {
      $("onchainStatus").textContent = "Onchain lookup failed (" + e.message + "). Market data above is unaffected.";
    }
  }

  /* ---------- wallet (Phantom) ---------- */
  async function connectWallet() {
    var btn = $("walletBtn");
    try {
      if (!window.solana || !window.solana.isPhantom) {
        $("walletInfo").textContent = "Phantom not found";
        alert("Phantom wallet was not found in this browser. Install Phantom, then connect again. Paper trading still works without a wallet.");
        return;
      }
      var resp = await window.solana.connect();
      wallet = resp.publicKey.toString();
      btn.textContent = wallet.slice(0, 4) + "…" + wallet.slice(-4);
      var bal = await solRpc("getBalance", [wallet]);
      var sol = bal ? bal.value / 1e9 : null;
      $("walletInfo").textContent = (sol == null ? "—" : sol.toFixed(4) + " SOL") + " · " + wallet.slice(0, 4) + "…" + wallet.slice(-4);
    } catch (e) {
      $("walletInfo").textContent = "Connect failed";
    }
  }

  /* ---------- paper trading + decision log ---------- */
  function portfolioValue() {
    var v = paper.cash;
    Object.keys(paper.positions).forEach(function (id) {
      var pos = paper.positions[id];
      var t = findToken(id);
      if (t && t.price) v += pos.qty * t.price;
    });
    return v;
  }
  function renderPortfolio() {
    var total = portfolioValue();
    $("paperBalance").textContent = fmtUSD(total) + " (" + fmtPct(((total - PAPER_START) / PAPER_START) * 100) + ")";
    var ids = Object.keys(paper.positions);
    if (!ids.length) {
      $("portfolioStatus").textContent = "No paper positions yet. Buy a token from the detail panel to start.";
      $("portfolioBody").innerHTML = "";
    } else {
      $("portfolioStatus").textContent = "Cash " + fmtUSD(paper.cash) + " · positions marked at live CoinGecko prices.";
      $("portfolioBody").innerHTML = ids.map(function (id) {
        var pos = paper.positions[id];
        var t = findToken(id);
        var price = t ? t.price : pos.avgEntry;
        var value = pos.qty * price, pnl = value - pos.qty * pos.avgEntry;
        return "<tr><td><strong>" + esc(pos.name) + "</strong></td><td>" + pos.qty.toFixed(4) + "</td><td>" + fmtUSD(pos.avgEntry) + "</td><td>" + fmtUSD(price) + "</td><td>" + fmtUSD(value) + "</td><td class='" + (pnl >= 0 ? "up" : "down") + "'>" + fmtUSD(pnl) + "</td><td><button class='btn ghost small' data-close='" + esc(id) + "'>Close</button></td></tr>";
      }).join("");
      Array.prototype.forEach.call(document.querySelectorAll("#portfolioBody [data-close]"), function (b) {
        b.addEventListener("click", function () { closePosition(b.getAttribute("data-close")); });
      });
    }
    $("logBody").innerHTML = paper.log.slice().reverse().map(function (e) {
      return "<tr><td>" + esc(e.time) + "</td><td>" + esc(e.name) + "</td><td>" + esc(e.side) + "</td><td>" + fmtUSD(e.price) + "</td><td>" + fmtUSD(e.amount) + "</td><td>" + e.risk + "</td><td>" + esc(e.chg) + "</td><td>" + esc(e.reason) + "</td></tr>";
    }).join("");
    if (!paper.log.length) $("logStatus").textContent = "Every paper trade is logged here with the price, risk score and 24h change at the moment of the trade, so the decision can be audited later.";
    else $("logStatus").textContent = paper.log.length + " paper trade(s) logged.";
  }
  function logTrade(side, t, amount) {
    var r = riskScore(t, selectedHolders);
    paper.log.push({ time: new Date().toLocaleString(), name: t.symbol + " — " + t.name,
      side: side, price: t.price, amount: amount, risk: r.score + " · " + r.label,
      chg: fmtPct(t.change24h || 0), reason: $("tradeReason").value });
    savePaper();
  }
  function paperBuy() {
    if (!selected) return;
    var amount = Number($("tradeAmount").value);
    if (!amount || amount <= 0) { $("tradeMsg").textContent = "Enter an amount above 0."; return; }
    if (amount > paper.cash) { $("tradeMsg").textContent = "Not enough paper cash (" + fmtUSD(paper.cash) + " available)."; return; }
    var qty = amount / selected.price;
    var pos = paper.positions[selected.id] || { name: selected.symbol, qty: 0, avgEntry: 0 };
    pos.avgEntry = (pos.avgEntry * pos.qty + amount) / (pos.qty + qty);
    pos.qty += qty; pos.name = selected.symbol;
    paper.positions[selected.id] = pos;
    paper.cash -= amount;
    logTrade("BUY", selected, amount);
    $("tradeMsg").textContent = "Paper-bought " + qty.toFixed(4) + " " + selected.symbol + " for " + fmtUSD(amount) + " at " + fmtUSD(selected.price) + ". Logged.";
    renderPortfolio();
  }
  function paperSell() {
    if (!selected) return;
    var pos = paper.positions[selected.id];
    if (!pos || pos.qty <= 0) { $("tradeMsg").textContent = "No paper position in this token to sell."; return; }
    var amount = Number($("tradeAmount").value);
    var maxUsd = pos.qty * selected.price;
    if (!amount || amount <= 0) amount = maxUsd;
    if (amount > maxUsd) amount = maxUsd;
    var qty = amount / selected.price;
    pos.qty -= qty;
    if (pos.qty < 1e-9) delete paper.positions[selected.id];
    paper.cash += amount;
    logTrade("SELL", selected, amount);
    $("tradeMsg").textContent = "Paper-sold " + qty.toFixed(4) + " " + selected.symbol + " for " + fmtUSD(amount) + ". Logged.";
    renderPortfolio();
  }
  function closePosition(id) {
    var pos = paper.positions[id];
    if (!pos) return;
    var t = findToken(id);
    var price = t ? t.price : pos.avgEntry;
    var amount = pos.qty * price;
    paper.cash += amount;
    if (t) logTrade("SELL", t, amount);
    delete paper.positions[id];
    $("tradeMsg").textContent = "Closed paper position in " + pos.name + " for " + fmtUSD(amount) + ".";
    renderPortfolio();
  }

  /* ---------- market bar ---------- */
  async function loadMarketBar() {
    try {
      var d = await cg("/coins/markets?vs_currency=usd&ids=solana&price_change_percentage=24h");
      if (d && d[0]) $("solPrice").textContent = fmtUSD(d[0].current_price) + " (" + fmtPct(d[0].price_change_percentage_24h || 0) + ")";
    } catch (e) {}
    try {
      var g = await cg("/global");
      var m = g && g.data && g.data.total_market_cap && g.data.total_market_cap.usd;
      if (m) $("ecoMcap").textContent = "Global " + fmtUSD(m, 0);
    } catch (e) {}
  }

  /* ---------- API key modal ---------- */
  function refreshKeyUI() {
    $("apiStatus").textContent = apiKey() ? "CoinGecko: Pro API (key set)" : "CoinGecko: public API";
    $("apiKeyInput").value = apiKey();
  }
  function setSource(s) {
    source = s;
    $("tabPools").classList.toggle("active", s === "pools");
    $("tabCoins").classList.toggle("active", s === "coins");
    renderScreener();
  }
  function bind() {
    $("refreshBtn").addEventListener("click", loadScreener);
    $("mcapFilter").addEventListener("change", renderScreener);
    $("sortSelect").addEventListener("change", renderScreener);
    $("searchInput").addEventListener("input", renderScreener);
    $("tabPools").addEventListener("click", function () { setSource("pools"); });
    $("tabCoins").addEventListener("click", function () { setSource("coins"); });
    $("walletBtn").addEventListener("click", connectWallet);
    $("buyBtn").addEventListener("click", paperBuy);
    $("sellBtn").addEventListener("click", paperSell);
    $("resetPaperBtn").addEventListener("click", function () {
      if (!confirm("Reset the paper account to $10,000 and clear all positions and the decision log?")) return;
      paper = { cash: PAPER_START, positions: {}, log: [] };
      savePaper(); renderPortfolio();
      $("tradeMsg").textContent = "Paper account reset.";
    });
    $("apiKeyBtn").addEventListener("click", function () { $("apiModal").hidden = false; refreshKeyUI(); });
    $("closeModalBtn").addEventListener("click", function () { $("apiModal").hidden = true; });
    $("saveKeyBtn").addEventListener("click", function () {
      var k = $("apiKeyInput").value.trim();
      try { localStorage.setItem(LS_KEY, k); } catch (e) {}
      $("keyMsg").textContent = k ? "Key saved in this browser only. Reloading data…" : "No key entered.";
      refreshKeyUI(); loadScreener();
    });
    $("clearKeyBtn").addEventListener("click", function () {
      try { localStorage.removeItem(LS_KEY); } catch (e) {}
      $("keyMsg").textContent = "Key removed. Using the public API.";
      refreshKeyUI(); loadScreener();
    });
    $("apiModal").addEventListener("click", function (e) { if (e.target === $("apiModal")) $("apiModal").hidden = true; });
  }

  bind();
  refreshKeyUI();
  renderPortfolio();
  loadMarketBar();
  loadScreener();
})();
