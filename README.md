<div align="center">

# KhaboKi — Explainable Restaurant Review Sentiment Web App

**Powered by BFRS-DR** *(Bangla Food Review Sentiment, Distilled + Refit)*

[![Model](https://img.shields.io/badge/Model-BFRS--DR%20(XLM--RoBERTa)-ff6b4a?style=flat-square)](#model-overview-bfrs-dr)
[![Test Accuracy](https://img.shields.io/badge/Test%20Accuracy-91.54%25-22c55e?style=flat-square)](#model-overview-bfrs-dr)
[![Macro F1](https://img.shields.io/badge/Macro%20F1-0.9040-3b82f6?style=flat-square)](#model-overview-bfrs-dr)
[![Classes](https://img.shields.io/badge/Sentiment-5--Class%20Ordinal-a855f7?style=flat-square)](#model-overview-bfrs-dr)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776ab?style=flat-square&logo=python&logoColor=white)](#requirements)
[![Languages](https://img.shields.io/badge/Languages-Bangla%20%C2%B7%20Banglish%20%C2%B7%20English-f59e0b?style=flat-square)](#key-features)

*A map-first restaurant discovery and explainable five-class sentiment analysis web application for Bangladeshi food-delivery reviews in Bangla, Romanized Banglish, and English.*

<br />

<img src="screenshots/01_home_map.png" alt="KhaboKi Map-First Home Interface" width="95%" />

</div>

---

## About KhaboKi

**KhaboKi** lets users explore nearby restaurants on an interactive map, inspect live customer reviews from local delivery platforms (**Foodi** and **foodpanda**), and understand what diners actually think—beyond star ratings alone.

Every written comment is classified in memory into five fine-grained sentiment levels (**Very Bad**, **Bad**, **Neutral**, **Good**, **Very Good**) using **BFRS-DR**, accompanied by word-level leave-one-out explanations that highlight the exact words driving each prediction. Reviews are also synthesized into dual **For customers** and **For restaurant owners** insight panels, alongside a standalone **Review mood detector** for analyzing custom single or batch reviews offline.

> [!NOTE]
> **Code-Only Repository Package:** To stay within GitHub's file-size limits, the trained `BFRS-DR` model weights (~530 MB) are excluded from this repository. See [Adding the Model Package](#adding-the-bfrs-dr-model-package) below to plug in the weights before running inference locally.

---

## Screenshots & Feature Walkthrough

### 1. Map-First Discovery & Filtering

Drop a pin anywhere on the map or use **Locate me** to fetch nearby restaurants from Foodi and foodpanda, then narrow results by provider, cuisine, minimum rating, review count, distance, and delivery estimate.

<div align="center">
<table>
  <tr>
    <td align="center" width="62%">
      <img src="screenshots/01_home_map.png" alt="Nearby Restaurants Map View" width="100%" /><br />
      <sub><b>Interactive Map &amp; Live Restaurant Listings</b></sub>
    </td>
    <td align="center" width="38%">
      <img src="screenshots/02_restaurant_filters.png" alt="Restaurant Filters Panel" width="100%" /><br />
      <sub><b>Provider, Rating, Distance &amp; Delivery Filters</b></sub>
    </td>
  </tr>
</table>
</div>

### 2. Customer & Restaurant Owner Insights

Selecting a restaurant analyzes up to 10 recent written reviews and organizes the findings into two dedicated views—**For customers** (text-based 5-point score, mood distribution, what people liked vs. what to watch for) and **For restaurant owners** (unhappy review share, prioritized operational issues with suggested checks, and strengths to maintain).

<div align="center">
<table>
  <tr>
    <td align="center" width="33%">
      <img src="screenshots/03_customer_insights.png" alt="For Customers Summary Tab" width="100%" /><br />
      <sub><b>For Customers Summary</b></sub>
    </td>
    <td align="center" width="33%">
      <img src="screenshots/04_owner_insights.png" alt="For Restaurant Owners Summary Tab" width="100%" /><br />
      <sub><b>For Restaurant Owners Insights</b></sub>
    </td>
    <td align="center" width="33%">
      <img src="screenshots/05_review_explanations.png" alt="Per-Review Confidence and Word Attribution" width="100%" /><br />
      <sub><b>Per-Review Scores &amp; Word Highlights</b></sub>
    </td>
  </tr>
</table>
</div>

### 3. Standalone Review Mood Detector (Single & Batch)

Paste any Bangla, Banglish, English, or code-mixed review into **Detect review mood** to inspect full 5-class probability distributions and word-level attributions—or switch to **Multiple reviews** to score an entire batch at once with an aggregate mood summary.

<div align="center">
<table>
  <tr>
    <td align="center" width="50%">
      <img src="screenshots/06_detector_single.png" alt="Single Review Mood Detector" width="90%" /><br />
      <sub><b>Single Review Detector with Word Attribution</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="screenshots/07_detector_multi.png" alt="Multiple Reviews Batch Detector" width="90%" /><br />
      <sub><b>Batch Detector &amp; Overall Mood Summary</b></sub>
    </td>
  </tr>
</table>
</div>

---

## Key Features

- **Map-First Restaurant Discovery** — Interactive Leaflet/OpenStreetMap interface with GPS location, pin dropping, area search (optional Nominatim opt-in), and multi-provider restaurant listings.
- **Explainable 5-Class Sentiment Analysis** — Classifies code-mixed Bangla, Romanized Banglish, and English reviews into *Very Bad*, *Bad*, *Neutral*, *Good*, and *Very Good*, with word-level leave-one-out explanations computed directly against **BFRS-DR**.
- **Dual Stakeholder Summaries** — Automatic *For customers* and *For restaurant owners* dashboards surfacing sentiment balance, recurring themes, star-vs-text mismatches, and actionable operational checks.
- **Offline Review Mood Detector** — Built-in single-review and multi-line batch analyzer with ready-to-try Bangla, Banglish, and English examples.
- **Privacy-Preserving by Design** — No login required; review text is processed strictly in memory and is never stored, and no reviewer identities are exposed.
- **CPU & GPU Support** — Automatically uses CUDA when an NVIDIA GPU is available and falls back smoothly to quantized 8-bit CPU inference.

---

## Model Overview: BFRS-DR

| Specification | Details |
|---|---|
| **Official Model Name** | **BFRS-DR** (*Bangla Food Review Sentiment, Distilled + Refit*) |
| **Backbone Architecture** | XLM-RoBERTa Base (`FacebookAI/xlm-roberta-base`, 278M parameters) |
| **Training Strategy** | Ordinal Wasserstein Consistency (OWC) with surface views + out-of-fold knowledge distillation + refit |
| **Sentiment Classes** | `Very Bad` · `Bad` · `Neutral` · `Good` · `Very Good` (text-derived labels) |
| **Held-Out Test Accuracy** | **91.54%** (evaluated on 50,118 reviews) |
| **Held-Out Macro F1** | **0.9040** |
| **Explainability Method** | Per-review word-level leave-one-out occlusion against the deployed model |
| **Typical Inference Latency** | ~2.2 ms/review on GPU (T4, batch 64) · ~80–100 ms/review on CPU |

---

## Quick Start

### 1. Adding the BFRS-DR Model Package

Because the trained weights (~530 MB) are not stored in Git, place the `BFRS-DR` model package into `model/BFRS-DR/` before launching (or point `RUCHI_MODEL_DIR` to its location):

```text
model/BFRS-DR/
├── model.safetensors       # Fine-tuned encoder & classification-head weights (~530 MB)
├── config.json             # Encoder configuration
├── tokenizer.json          # XLM-RoBERTa tokenizer vocabulary
├── tokenizer_config.json   # Tokenizer settings
├── package_spec.json       # Head settings and class order
└── manifest.json           # File integrity hashes
```

### 2. Run Locally

#### Windows (One-Click)
1. Install **Python 3.10+** from [python.org](https://www.python.org/downloads/) (tick **"Add python.exe to PATH"**).
2. Double-click **`run_webapp.bat`** in the project root.
   - The first run creates a environment / installs dependencies from `requirements.txt` (PyTorch is ~1–3 GB and may take a few minutes; subsequent launches take seconds).
   - Your browser will open **`http://localhost:4173`**.
   - Wait ~10–30 seconds until the detector displays **"BFRS-DR ready"**.
3. Close the terminal window to stop the server.

#### macOS / Linux
```bash
sh run_webapp.sh
# Then open http://localhost:4173
```

#### Manual Launch (Any OS)
```bash
pip install -r requirements.txt

# Windows (cmd)
set RUCHI_MODEL_DIR=%CD%\model\BFRS-DR
python webapp/server.py

# macOS / Linux
export RUCHI_MODEL_DIR="$(pwd)/model/BFRS-DR"
python webapp/server.py
```

---

## Configuration (Environment Variables)

Optional environment variables can be set before starting the server:

| Variable | Default | Description |
|---|---|---|
| `RUCHI_MODEL_DIR` | `model/BFRS-DR` (via launchers) | Path to the `BFRS-DR` model package directory |
| `RUCHI_PORT` | `4173` | Local HTTP server port |
| `RUCHI_LIVE_PROVIDERS` | `1` | Set to `0` to disable live Foodi/foodpanda calls and run only the offline Review Detector |
| `RUCHI_CPU_INT8` | `1` | Enables dynamic 8-bit quantization for faster CPU inference (`0` to disable) |
| `RUCHI_CACHE_SIZE` | Built-in | Maximum number of recent predictions cached in memory |
| `NOMINATIM_CONTACT` | *(empty)* | Real, monitored email address to opt in to OpenStreetMap Nominatim area search |

---

## Project Structure

```text
KhaboKi_WebApp_BFRS-DR/
├── README.md                              # Project documentation & visual guide
├── START_HERE.txt                         # Quick-start checklist
├── requirements.txt                       # Python dependencies
├── run_webapp.bat                         # One-click Windows launcher
├── run_webapp.sh                          # macOS / Linux launcher
├── screenshots/                           # Application UI screenshots
│   ├── 01_home_map.png
│   ├── 02_restaurant_filters.png
│   ├── 03_customer_insights.png
│   ├── 04_owner_insights.png
│   ├── 05_review_explanations.png
│   ├── 06_detector_single.png
│   └── 07_detector_multi.png
├── analysis/
│   └── phase4_build/
│       └── lib/
│           └── capstone_c_lib.py          # Core BFRS-DR model loading & inference library
└── webapp/
    ├── server.py                          # Local HTTP backend & live provider adapters
    ├── inference.py                       # BFRS-DR inference & word-occlusion explainability
    ├── index.html                         # Main map-first frontend
    ├── app.js                             # Frontend application logic
    ├── restaurant-insights.js             # Customer & owner insight aggregation
    ├── review-topics.js                   # Review theme extraction
    ├── ui-motion.js                       # UI animations & interactions
    ├── app.css / map-first.css / ui-*.css # Styling & responsive layout
    ├── start.ps1                          # PowerShell startup helper
    ├── legacy_frontend/                   # Previous frontend prototype
    ├── INTEGRATION_RESEARCH.md            # Provider API research notes
    └── README.md                          # Developer & method notes
```

---

## Requirements & Troubleshooting

| Requirement | Recommended |
|---|---|
| **Python** | 3.10 or newer (tested on 3.12.9) |
| **RAM** | 4 GB+ free memory |
| **Disk** | ~0.6 GB for app + model weights, plus 1–3 GB for PyTorch |
| **GPU** | Optional (NVIDIA CUDA used automatically if available; CPU fallback built in) |

<details>
<summary><b>Common Troubleshooting Tips</b></summary>

- **"Python was not found"** — Reinstall Python 3.10+ with *"Add python.exe to PATH"* checked, then open a new terminal.
- **"Model unavailable on this server"** — Verify that `model/BFRS-DR/model.safetensors` exists (or that `RUCHI_MODEL_DIR` points to the folder containing the model files).
- **"Address already in use"** — Another instance is running on port `4173`. Close it or set `RUCHI_PORT=4180`.
- **No restaurants appear** — Live provider listings require internet access and depend on upstream provider availability; the standalone **Review mood detector** continues working offline.
- **Old UI after code changes** — Hard-refresh the browser with `Ctrl+F5`.

</details>

---

## Team

Developed at the **Department of Computer Science and Engineering, East West University**:

- **Sumaiya Binte Naser**
- **Samiha Sultana**
- **Akib Hossain Daiyan**
- **Saima Sultana**
- **Supervised by:** Farhana Huq
