/****************************************************
 * Metabase Server Caller - App (shared by local + Vercel)
 * Node.js 18+ / 24 compatible
 ****************************************************/

require("dotenv").config();
const express = require("express");

const app = express();

/* ================= CONFIG ================= */
const METABASE_URL = process.env.METABASE_URL;
const MB_API_KEY   = process.env.MB_API_KEY;
const PROXY_KEY    = process.env.PROXY_KEY;
const DB_ID        = Number(process.env.DB_ID || 2);

/* =============== VALIDATION =============== */
if (!METABASE_URL || !MB_API_KEY) {
  console.error("Missing METABASE_URL or MB_API_KEY in .env");
  process.exit(1);
}

/* =============== SECURITY ================= */
function requireProxyKey(req, res, next) {
  if (!PROXY_KEY) return next();
  if (req.headers["x-efb-key"] !== PROXY_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}

/* =========== METABASE CALLER ============== */
async function runMetabaseQuery(sql) {
  const payload = {
    database: DB_ID,
    type: "native",
    native: { query: sql }
  };

  const body = new URLSearchParams({
    query: JSON.stringify(payload)
  });

  const response = await fetch(`${METABASE_URL}/api/dataset/json`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Accept": "application/json",
      "x-api-key": MB_API_KEY,
      "User-Agent": "Mozilla/5.0"
    },
    body
  });

  const text = await response.text();

  if (text.trim().startsWith("<!DOCTYPE html")) {
    throw new Error("Cloudflare blocked the Metabase request");
  }

  return JSON.parse(text);
}

/* ============ RESULT PARSER ================ */
function toNumberSafe(v) {
  if (v === null || v === undefined) return 0;

  // If Metabase returns formatted strings like "211,351" or "7,440"
  if (typeof v === "string") {
    const cleaned = v.replace(/,/g, "").replace(/\s/g, "");
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function extractMetrics(data) {
  // Common Metabase shape: [{ success_count, total_egp, total_usd }]
  if (Array.isArray(data) && data[0] && typeof data[0] === "object") {
    return {
      success_count: toNumberSafe(data[0].success_count),
      total_egp: toNumberSafe(data[0].total_egp),
      total_usd: toNumberSafe(data[0].total_usd)
    };
  }

  // Fallback: rows array
  const row = data?.data?.rows?.[0];
  if (Array.isArray(row)) {
    return {
      success_count: toNumberSafe(row[0]),
      total_egp: toNumberSafe(row[1]),
      total_usd: toNumberSafe(row[2])
    };
  }

  return { success_count: 0, total_egp: 0, total_usd: 0 };
}

/* ================= SQL (EGP priority) =================
   Rule:
   - If EGP > 0 -> add to total_egp, ignore USD
   - Else if USD > 0 -> add to total_usd
   - Remove commas before casting in SQL (handles "5,222" etc.)
======================================================== */
function sqlForRange(dateFilterSql) {
  return `
    WITH t AS (
      SELECT
        COALESCE(NULLIF(REPLACE(amount_egp::text, ',', ''), ''), '0')::numeric AS egp_val,
        COALESCE(NULLIF(REPLACE(amount_usd::text, ',', ''), ''), '0')::numeric AS usd_val
      FROM public.payment_donation
      WHERE status = 'S'
        AND ${dateFilterSql}
    )
    SELECT
      COUNT(*) AS success_count,
      SUM(CASE WHEN egp_val > 0 THEN egp_val ELSE 0 END) AS total_egp,
      SUM(
        CASE
          WHEN egp_val > 0 THEN 0
          WHEN usd_val > 0 THEN usd_val
          ELSE 0
        END
      ) AS total_usd
    FROM t;
  `;
}

/* ================= ROUTES ================== */

app.get("/donations/success/today", requireProxyKey, async (req, res) => {
  try {
    const sql = sqlForRange(`"date"::date = CURRENT_DATE`);
    const result = await runMetabaseQuery(sql);
    res.json(extractMetrics(result));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/donations/success/yesterday", requireProxyKey, async (req, res) => {
  try {
    const sql = sqlForRange(`"date"::date = (CURRENT_DATE - INTERVAL '1 day')`);
    const result = await runMetabaseQuery(sql);
    res.json(extractMetrics(result));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

module.exports = app;
