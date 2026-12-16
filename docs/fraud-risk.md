# Fraud risk scoring

Every genuine scan gets a risk score from 0 to 100, with plain-English reasons.
Brands see it on alerts, on the dashboard ("Fraud risk") and per batch. Shoppers
never see the score; a high score just turns their result into "This code may be
copied".

## Signals (rules-v1)

| Signal | Fires when | Weight |
|---|---|---|
| `post_claim` | A different phone scans after the pack was claimed | 0.70 |
| `impossible_travel` | ≥150 km from the previous scan at >500 km/h | 0.60 |
| `multi_city` | Distinct cities reach the brand's threshold (+0.1 per extra city, max 0.7) | 0.35+ |
| `scan_burst` | 3+ phones in 24 h (5+: 0.5) | 0.30 |
| `outside_market` | Scanned outside the batch's "Sold in" markets | 0.30 |
| `forged_nearby` | Forged codes scanned from the same network in 24 h | 0.2–0.5 |
| `device_sweep` | One phone scans 15+ packs in 10 minutes | 0.25 |
| `fast_travel` | ≥150 km at 120–500 km/h | 0.20 |

Weights combine as independent evidence: `score = 100 × (1 − Π(1 − weight))`.
Low < 30 ≤ medium < 60 ≤ high. A high score raises a "High risk" alert if no
other alert covers it.

## Plugging in an AI model

The scoring is behind a `RiskModel` interface (`server/src/modules/risk/model.ts`).
Each scan stores its feature vector, so you can train on real traffic:

1. **Label data.** On the Alerts page, brands mark alerts "Confirm fake" or
   "False alarm". Those verdicts are the training labels.
2. **Export.** Owners download `GET /api/brands/:id/risk/training.csv`: one row
   per scan with the 12 features, the rule score, the signals and the label
   (1 fake, 0 genuine, blank unknown). No phone, device or IP data.
3. **Train.** A gradient-boosted tree model (XGBoost or LightGBM) suits this size
   and kind of tabular data and stays explainable. A few hundred labelled alerts
   are enough to start; keep the rules until the model beats them on held-out data.
4. **Serve.** Run the model behind any HTTP endpoint that takes
   `{"features": {...}}` and returns `{"score": 0.0–1.0, "reasons": ["..."]}`,
   and set `RISK_MODEL_URL`. If the model is slow (800 ms), down, or answers
   badly, the rules score the scan instead. Rule reasons are always kept, so
   alerts stay explainable.
