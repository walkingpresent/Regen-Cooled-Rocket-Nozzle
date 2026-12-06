# Dark-Tron-Hyprland Design System — Nozzle Thermal Studio

This document locks in the visual language, color tokens, glass surfaces, typography, motion curves, and hardware-rendering style of the **Nozzle Thermal Studio** Streamlit app so every mode (**Tutorial**, **Missions**, **Sandbox**, and future views) remains visually cohesive. Layouts are free to evolve while honoring these core tokens.

---

## 1. Color & Surface Tokens

| Token | Value | Role |
| :--- | :--- | :--- |
| `--bg` | `#000000` | Pure pitch-black outer-space void canvas |
| `--glass` | `rgba(7, 11, 20, 0.78)` | Primary floating Hyprland glass cards (`backdrop-filter: blur(18px)`) |
| `--glass-strong` | `rgba(9, 14, 26, 0.88)` | High-contrast telemetry dials, bottom dock, modal cards |
| `--border` | `rgba(0, 240, 255, 0.22)` | Crisp `1px` neon Tron card border |
| `--border-soft` | `rgba(148, 163, 184, 0.18)` | Subtle structural divider / resting chip border |
| `--cyan` | `#00f0ff` | Primary Tron accent, active chips, coolant channel, Mach curve |
| `--blue` | `#3b82f6` | Secondary interactive accent, bell gap slider |
| `--violet` | `#a855f7` | Pinned baseline anchor, locked mission constraints, Inconel jacket |
| `--emerald` | `#10ffb0` | Optimal cooling (`< 950 K`), passing checks, S-rank badges |
| `--amber` | `#ffbe0b` | Thermal fatigue caution (`950–1358 K`), Narloy-Z liner accent |
| `--orange` | `#ff7a18` | Peak heat flux, gas static pressure curve, warm CH₄ plume tail |
| `--crimson` | `#ff2e63` | Melt risk (`> 1358 K`), pump overload, critical failure halos |
| `--text` | `#f1f5f9` | Primary luminous white-slate text |
| `--muted` | `#8fa2c2` | Secondary labels, axis ticks, inactive chip text |

### Hyprland Glass Panel Recipe
```css
background: rgba(7, 11, 20, 0.78);
border: 1px solid rgba(0, 240, 255, 0.22);
border-radius: 20px;
backdrop-filter: blur(18px);
box-shadow: 0 12px 44px rgba(0, 0, 0, 0.78),
            0 0 28px rgba(0, 240, 255, 0.07),
            inset 0 1px 0 rgba(255, 255, 255, 0.06);
```

---

## 2. Typography

- **UI Display & Labels (`--font-ui`):** `"Inter", "Segoe UI", "DejaVu Sans", system-ui, sans-serif`
  - Eyebrow labels: `10px`, weight `700`, `letter-spacing: 0.14–0.16em`, uppercase.
  - Section / Card titles: `11–16px`, weight `800`, `letter-spacing: 0.06–0.09em`, uppercase, `white-space: nowrap`.
- **Telemetry & Numerical Readouts (`--font-mono`):** `"JetBrains Mono", "Fira Code", "DejaVu Sans Mono", ui-monospace, monospace`
  - Hero Gauge (`WALL TEMP`): `36px` bold tabular mono with soft white text glow.
  - Secondary Gauges (`PEAK FLUX`, `COOLANT ΔP`, `COOLANT OUT`, `TURBOPUMP P_in`): `26–28px` bold tabular mono.
  - Badges & Delta Pills: `10–11px` bold mono, `white-space: nowrap`, crisp semantic pill fill.

---

## 3. Motion & State Machine Language

- **Primary Easing Curve:** `--ease: cubic-bezier(0.22, 1, 0.36, 1)` (fast crisp launch, silky spring-free deceleration).
- **Chips & Interactive Buttons:** `transform: translateY(-1px to -2px)` + neon outer glow on hover; `scale(0.97)` tactile press; `outline: none` on focus so outlines never linger.
- **Two-Mode Thruster Choreography (60–120 FPS):**
  1. **Inspection Mode (Vertical Downward):**
     - Left input dashboard at `opacity: 1.0`; thruster centered pointing downward (`angle = +π/2`).
     - Automatically displays the **4-Layer Thermal Cutaway** (`Hot Gas`, `Narloy-Z Liner`, `Supercritical Coolant`, `Inconel Jacket`) with fixed generous wall scale (`15.5×`), 4-band colormap legend, counter-flow coolant streamlines, pulsing peak-$T_w$ ring, and interactive hover probe.
     - Right-hand telemetry displays live **delta pills** (`▲`/`▼`) whenever tweaks are made.
  2. **Evaluation Mode (Horizontal Flight — explicit bottom-right toggle in Sandbox/Tutorial, or single-shot Final Evaluation in Games):**
     - Left input dashboard smoothly dims (`opacity: 0.14`, `translateX(-18px)` over `0.85 s`).
     - Thruster smoothly rotates $-90^\circ$ (`angle = 0`) and **dissolves from Thermal Cutaway into the Semi-Realistic Metallic Flight Thruster** with elongated luminous plume.
     - Right-hand **delta arrows fade out cleanly (`opacity: 0`)** while gauges display crisp status halos and the **Evaluation Verdict Banner** (or **Animated Final Score Screen** in Games) presents the result.
  3. **Power-Up / Power-Down Meter-Bar Feedback & Thermal InstabilityFX:**
     - Every metric card includes a glowing neon **meter-bar** with animated rising (`▲ ▲ ▲`) / falling (`▼ ▼ ▼`) chevrons and bright card flare on recalculations.
     - Above `1100 K` (intensifying above `1358 K` melt risk), a **pulsing crimson screen-edge vignette**, **flashing `⚠` hazard banner**, and **mechanical micro-vibrations** on the thruster signal thermal instability.

---

## 4. Thruster & Plume Rendering Standard

- **Outer Space Backdrop:** Pure `#000000` with 135 deterministic subtly twinkling cyan/white stars and soft radial ambient plume bounce-light.
- **Semi-Realistic Hardware (Evaluation Mode):**
  - Cylindrical brushed titanium/inconel combustion chamber (`#1c2333 → #b4c4dc → #141926`) with recessed glowing blue plasma viewport window.
  - Machined throat flange collar + locally bounded bell stiffening bands.
  - **Heat-Oxidized Iridescent Rainbow Annealing Sheen** across the supersonic Rao bell (warm bronze `#eb9840` → magenta-violet `#ba44a8` → cobalt `#307cf5` → incandescent exit lip).
- **Perfectly-Expanded Volumetric Plume:**
  - Additive (`globalCompositeOperation = "lighter"`) multi-envelope curved jet with soft `shadowBlur` edge feathering and continuous supersonic expansion filaments (zero chunky polygons or discrete dots).
  - `CH₄`: luminous sapphire-ice exit core transitioning smoothly into warm incandescent peach-amber tail.
  - `H₂`: luminous ice-white exit core transitioning smoothly into electric sapphire and cryo-violet tail.

---

## 5. High-Pop Gauge Semantic Thresholds

| Metric | Optimal (Emerald `#10ffb0`) | Caution (Amber `#ffbe0b`) | Critical (Crimson `#ff2e63`) |
| :--- | :--- | :--- | :--- |
| **Wall Temp (Hero)** | `< 950 K` (`SAFE MARGIN`) | `950–1358 K` (`FATIGUE >950K`) | `> 1358 K` (`MELT RISK!`) |
| **Coolant ΔP** | Margin `≥ 25 bar` & `ΔP ≤ 85 bar` | Margin `0–25 bar` or `ΔP > 85 bar` | Margin `< 0 bar` |
| **Turbopump P_in** | `≤ 360 bar` (`NOMINAL PUMP`) | `360–600 bar` (`HIGH LOAD`) | `> 600 bar` (`PUMP OVERLOAD`) |
