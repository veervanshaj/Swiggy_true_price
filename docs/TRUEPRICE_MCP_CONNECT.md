# TruePrice Math Engine MCP Server (Option 2)

Stateless, **zero-login** MCP server exposing Swiggy TruePrice's billing, coupon optimization, multi-store split-cart pairing, Bayesian ranking, Dineout comparison, and ₹1,000 safety-cap guard tools.

Users pair **two connectors side-by-side** inside already-whitelisted AI clients (**Claude**, **ChatGPT**, **VS Code**):
1. **Swiggy's Official MCP** (Food: `https://mcp.swiggy.com/food`, Dineout: `https://mcp.swiggy.com/dineout`) — handles user sign-in (already whitelisted on Claude, ChatGPT, and VS Code).
2. **TruePrice Math Engine MCP** (`/mcp` or local `stdio`) — pure deterministic math, **zero Swiggy tokens, zero cookies, zero rate-limit sharing**.

---

## Endpoints & Transports

- **Remote Streamable HTTP (stateless `POST /mcp`):**
  - Local dev: `http://localhost:3001/mcp`
  - Cloud Run (once deployed): `https://swiggy-trueprice-373849876251.us-central1.run.app/mcp`
  - Health check field: `GET /api/health` → `truePriceMcpEnabled` and `truePriceMcpEndpoint`
- **Local `stdio` (for Claude Desktop / Cursor / local VS Code):**
  - Command: `node apps/api/dist/mcp/truePriceMcpStdio.js` (after `npm run build`)

---

## Exposed Tools (All `readOnlyHint: true`)

| Tool | Purpose |
|---|---|
| `parse_budget_intent` | Parses natural-language requests (e.g. `"roll and pizza under ₹250"`) into dish intents, quantities, budget cap, dietary filter, and fulfillment preference. |
| `calculate_trueprice_bill` | Exact GST (5% food+packaging, 18% platform+delivery), Eco Saver, Swiggy One (₹149+ MOV), platform fee, best coupon (`UPI_ONLY` / student rewards / MOV), and ₹1,000 safety cap flag. |
| `rank_trueprice_options` | Evaluates 1-store + bounded 2–3 store split carts (`CartLeg[]`) from real Swiggy MCP bundles. Returns `CHEAP_TO_MAX` (or `SMART_RANK` / `MAX_NEAR_CAP`), store filter (`ALL` / `SINGLE_STORE` / `MULTI_STORE`), Best Pick score, and Swiggy One near-miss rescues. |
| `score_cart_option` | Explains the 50/30/20 Smart Quality Rank breakdown (Bayesian rating `C=4.0, m=100`, Quality, Budget Fit, Discount Efficiency). |
| `compare_dineout_alternatives` | Compares nearby walk-in venues (`DISH_MATCH` with exact dish prices & free slots, or honest `LIVE_OFFER_ESTIMATE` without inventing prices/discounts). Hidden during `RAINY` / `LATE_NIGHT`. |
| `check_order_safety_cap` | Validates each `CartLeg` strictly per leg against the ₹1,000 Builders Club safety cap and enforces explicit human confirmation per leg with zero retries on `place_food_order`. |

**Prompt:** `trueprice_budget_finder` (argument: `query`) — step-by-step instructions for combining Swiggy Official MCP + TruePrice MCP safely.

---

## Client Setup Snippets

### 1. VS Code (`.vscode/mcp.json`)
```json
{
  "servers": {
    "swiggy-food": {
      "type": "http",
      "url": "https://mcp.swiggy.com/food"
    },
    "swiggy-dineout": {
      "type": "http",
      "url": "https://mcp.swiggy.com/dineout"
    },
    "swiggy-trueprice-engine": {
      "type": "http",
      "url": "http://localhost:3001/mcp"
    }
  }
}
```
*(Swap `http://localhost:3001/mcp` for `https://swiggy-trueprice-373849876251.us-central1.run.app/mcp` once deployed.)*

### 2. Claude Desktop / Cursor (`stdio`)
```json
{
  "mcpServers": {
    "swiggy-trueprice-engine": {
      "command": "node",
      "args": ["c:/Users/veerv/OneDrive/Desktop/gemi_swiggy/apps/api/dist/mcp/truePriceMcpStdio.js"]
    }
  }
}
```

### 3. Claude.ai / ChatGPT.com (Remote Connectors)
Add your deployed `/mcp` URL (`https://swiggy-trueprice-373849876251.us-central1.run.app/mcp`) as an **unauthenticated** custom MCP connector alongside Swiggy's official MCP connector (`https://mcp.swiggy.com/food`).

---

## How to Reverse Option 2 (3 Instant Ways)

### Way A — Disable at Runtime (Zero Code Change, Instant)
- **Local `.env`:** set `ENABLE_TRUEPRICE_MCP=false` and restart the API.
  - `POST /mcp` and `GET /mcp` immediately return `404`.
  - `GET /api/health` reports `"truePriceMcpEnabled": false`.
- **Cloud Run:**
  ```powershell
  gcloud run services update swiggy-trueprice --region=us-central1 --update-env-vars ENABLE_TRUEPRICE_MCP=false
  ```

### Way B — Revert the Git Commit Cleanly
```powershell
git revert <option2-commit-hash>
git push origin main
```

### Way C — Full Rollback to Safety Tag `pre-option2-mcp`
A baseline tag was created before adding any Option 2 code (`c968e5f`):
```powershell
git checkout pre-option2-mcp
# Or to reset main completely back to pre-option2-mcp (destructive):
# git reset --hard pre-option2-mcp
```

Existing web UI, Sandbox Mode, Encrypted HttpOnly Cookie Swiggy OAuth, and all `/api/*` routes are unchanged whether `/mcp` is enabled or disabled.
