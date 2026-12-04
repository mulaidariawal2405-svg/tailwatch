# TailWatch — Long-Tail Solana Token Screener

Find the long tail before the crowd. TailWatch screens Solana's newest and trending onchain pools, scores each token's risk from real data, and lets you paper-trade it with a decision log — so every position has a reason you can audit later.

Built for the **Long Tail: CoinGecko API Hackathon on Solana** (1–15 Dec 2026), track **Trading & Financial Markets**. The project was built from scratch during the hackathon (5 Dec 2026 onwards).

- **Live demo:** https://mulaidariawal2405-svg.github.io/tailwatch/
- **Demo video (3 min):** _link to be added after the video is approved and uploaded_
- **Track:** Trading & Financial Markets

## Screenshots

![Screener — long-tail pools with risk scores](screenshots/screener.png)
![Token detail — momentum profile, risk breakdown and onchain holders](screenshots/detail.png)
![Paper portfolio and decision log](screenshots/portfolio.png)

## What it does

1. **Long-Tail Screener.** Live trending and newly-created Solana pools from CoinGecko onchain data — the micro-caps (often $30K–$1M FDV) that never appear in top-100 market lists. Filter by market cap / FDV, sort by size, volume, 24h change or risk, and search by symbol.
2. **Risk score (0–100).** Every token gets a visible risk score with the exact factors behind it: FDV, liquidity (pool reserve), volume vs market cap, 24h volatility, pool age, and top-10 holder concentration. Low / Medium / High at a glance. The track's lens is "are the numbers right, and is the risk handled?" — so the risk is shown before any trade, not hidden.
3. **Token detail.** Price, 24h change, a momentum profile (price change across 5m / 15m / 30m / 1h / 6h / 24h), pool stats (DEX, trades, unique traders, reserve), and Solana onchain data (token supply and top-10 holder share via Solana RPC).
4. **Paper trading with a decision log.** A virtual $10,000 account. Buy and sell at live CoinGecko prices. Every trade is logged with the price, risk score, 24h change and the reason you picked — so the decision can be audited later. No real funds, ever.
5. **Established tab.** The top 100 Solana ecosystem tokens from CoinGecko markets, with 7-day price charts, for comparison against the long tail.
6. **Phantom wallet connect.** Connect a Solana wallet to see its SOL balance and address onchain. Paper trading stays simulated; connecting a wallet never moves funds.

## Setup

No build step. The app is static HTML/CSS/JS.

```bash
git clone https://github.com/mulaidariawal2405-svg/tailwatch.git
cd tailwatch
# serve the folder, e.g.:
python3 -m http.server 8000
# open http://localhost:8000
```

Or open `index.html` directly in a browser (some browsers block `fetch` from `file://`; serving over HTTP is recommended).

### CoinGecko API key (optional)

The demo works without a key on the public CoinGecko API. For heavier use, paste an Analyst key in the app (Settings → API Key). It is stored only in your browser (localStorage) and never leaves it.

For local development, copy the example env file and fill it in (never commit the real key):

```bash
cp .env.example .env
# edit .env and set COINGECKO_API_KEY
```

The `.env` file is git-ignored. **Never commit an API key.** A leaked key disqualifies the entry.

## How CoinGecko API is used

CoinGecko API is the core data source. Every number in the screener, the detail panel and the paper-trading prices comes from it:

| Feature | Endpoint |
|---|---|
| Long-tail pools (trending) | `GET /onchain/networks/solana/trending_pools` |
| Long-tail pools (new) | `GET /onchain/networks/solana/new_pools` |
| Pool price, FDV, volume, liquidity, price changes, transactions | attributes of the pool objects above |
| Established tokens (top 100 Solana ecosystem) | `GET /coins/markets?category=solana-ecosystem` |
| SOL price (market bar) | `GET /coins/markets?ids=solana` |
| 7-day price chart (established tokens) | `GET /coins/{id}/market_chart?vs_currency=usd&days=7` |
| Token contract address (established tokens) | `GET /coins/{id}` (platforms.solana) |
| Global market cap (market bar) | `GET /global` |

Notes:
- The public API is enough for the demo. The onchain `trending_pools` and `new_pools` lists, and the markets list, are all available without a key. Pool OHLCV and single-token onchain lookups need an Analyst key, so the app deliberately avoids them and instead shows the pool's own momentum profile (price change across 5m–24h) and Solana RPC holder data.
- All displayed CoinGecko data is attributed ("Data by CoinGecko") wherever it appears, per the attribution guide.

## How Solana is used

Solana is used in three meaningful ways:

1. **Onchain data via Solana RPC (mainnet).** For any selected token, the app reads the token's mint address (from the CoinGecko pool relationship, or from the coin's published Solana contract) and queries the public Solana RPC: `getTokenSupply` for total supply and `getTokenLargestAccounts` for top-10 holder concentration. Holder concentration feeds directly into the risk score. The holder call is rate-limited on public RPCs, so the app degrades gracefully (supply still shows, and the risk score falls back to market data only).
2. **Wallet connect (Phantom).** The header has a Connect Phantom button. Connecting shows the wallet address and its SOL balance (via `getBalance` on Solana RPC). This is read-only; the app never requests a signature or a transaction.
3. **Paper trading is explicitly simulated.** Trades use live CoinGecko prices but settle in a virtual $10,000 account stored locally. No real SOL or tokens move, which keeps the tool safe to try with any wallet.

## Project structure

```
tailwatch/
├── index.html      # layout: screener, detail panel, portfolio, decision log
├── styles.css      # dark trading-dashboard theme
├── app.js          # CoinGecko client, Solana RPC, risk score, paper trading
├── README.md
├── .env.example    # COINGECKO_API_KEY placeholder (no real key)
├── .gitignore
└── screenshots/    # README screenshots
```

## Attribution

Market and onchain data by [CoinGecko](https://www.coingecko.com/). Solana data via the public Solana RPC. Built for the Long Tail CoinGecko API Hackathon on Solana.
