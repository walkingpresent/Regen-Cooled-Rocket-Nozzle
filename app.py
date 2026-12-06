"""Dark-Tron-Hyprland Rocket Nozzle Thermal Studio — Single Self-Contained Streamlit App.

Launch with:
    streamlit run streamlit_app/app.py
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import streamlit as st
import streamlit.components.v1 as components

# Ensure sibling imports work regardless of current working directory
APP_DIR = Path(__file__).resolve().parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from solver_engine import DEFAULT_UI_PARAMS, solve_nozzle, solve_throttle_gauntlet  # noqa: E402

st.set_page_config(
    page_title="NOZZLE THERMAL STUDIO // TRON",
    page_icon="🚀",
    layout="wide",
    initial_sidebar_state="collapsed",
)

# Full-bleed pitch-black #000000 shell hiding Streamlit chrome so the Tron cockpit fills 100vw x 100vh
st.markdown(
    """
    <style>
      html, body, .stApp, [data-testid="stAppViewContainer"], [data-testid="stMain"] {
        background: #000000 !important;
        margin: 0 !important;
        padding: 0 !important;
        overflow: hidden !important;
      }
      header[data-testid="stHeader"],
      footer,
      #MainMenu,
      [data-testid="stToolbar"],
      [data-testid="stDecoration"],
      [data-testid="stStatusWidget"],
      [data-testid="stSidebar"] {
        display: none !important;
      }
      .block-container,
      [data-testid="stMainBlockContainer"] {
        padding: 0 !important;
        margin: 0 !important;
        max-width: 100vw !important;
        width: 100vw !important;
        height: 100vh !important;
        overflow: hidden !important;
      }
      [data-testid="stVerticalBlock"],
      [data-testid="stElementContainer"],
      [data-testid="stCustomComponentV1"] {
        gap: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
      }
      iframe[title*="tron_nozzle_cockpit"],
      [data-testid="stCustomComponentV1"] iframe {
        position: fixed !important;
        inset: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        border: none !important;
        background: #000000 !important;
        display: block !important;
      }
    </style>
    """,
    unsafe_allow_html=True,
)

FRONTEND_DIR = APP_DIR / "frontend"
_tron_cockpit = components.declare_component("tron_nozzle_cockpit", path=str(FRONTEND_DIR))


@st.cache_data(show_spinner=False, max_entries=256)
def _cached_solve(
    fuel: str,
    pc_bar: float,
    liner_mm: float,
    gap_mode: str,
    uniform_gap_mm: float,
    throat_gap_mm: float,
    bell_gap_mm: float,
    manual_pin_bar: float | None = None,
) -> dict[str, Any]:
    return solve_nozzle(
        {
            "fuel": fuel,
            "pc_bar": pc_bar,
            "liner_mm": liner_mm,
            "gap_mode": gap_mode,
            "uniform_gap_mm": uniform_gap_mm,
            "throat_gap_mm": throat_gap_mm,
            "bell_gap_mm": bell_gap_mm,
            "manual_pin_bar": manual_pin_bar,
        }
    )


@st.cache_data(show_spinner=False, max_entries=64)
def _cached_gauntlet(
    fuel: str,
    liner_mm: float,
    gap_mode: str,
    uniform_gap_mm: float,
    throat_gap_mm: float,
    bell_gap_mm: float,
    stages: tuple[float, ...] = (50.0, 110.0, 160.0, 200.0),
) -> list[dict[str, Any]]:
    return solve_throttle_gauntlet(
        {
            "fuel": fuel,
            "liner_mm": liner_mm,
            "gap_mode": gap_mode,
            "uniform_gap_mm": uniform_gap_mm,
            "throat_gap_mm": throat_gap_mm,
            "bell_gap_mm": bell_gap_mm,
        },
        stages=stages,
    )


def main() -> None:
    params = dict(DEFAULT_UI_PARAMS)
    latest = st.session_state.get("tron_nozzle_cockpit_main")
    gauntlet_payload = None
    gauntlet_id = None
    preview_payload = None

    manual_pin = None
    if isinstance(latest, dict) and "fuel" in latest:
        for k in params:
            if k in latest:
                params[k] = latest[k]
        if latest.get("manual_pin_bar") is not None:
            manual_pin = float(latest["manual_pin_bar"])
        if latest.get("gauntlet_req"):
            gauntlet_id = latest.get("gauntlet_req")
            raw_stages = latest.get("gauntlet_stages") or [50.0, 110.0, 160.0, 200.0]
            stages_tuple = tuple(float(s) for s in raw_stages)
            gauntlet_payload = _cached_gauntlet(
                str(params["fuel"]),
                float(params["liner_mm"]),
                str(params["gap_mode"]),
                float(params["uniform_gap_mm"]),
                float(params["throat_gap_mm"]),
                float(params["bell_gap_mm"]),
                stages=stages_tuple,
            )
        elif latest.get("gauntlet_preview_stages"):
            raw_p = latest.get("gauntlet_preview_stages")
            p_stages = tuple(float(s) for s in raw_p)
            full_p = _cached_gauntlet(
                str(params["fuel"]),
                float(params["liner_mm"]),
                str(params["gap_mode"]),
                float(params["uniform_gap_mm"]),
                float(params["throat_gap_mm"]),
                float(params["bell_gap_mm"]),
                stages=p_stages,
            )
            # Lightweight ghost envelope payload for Pre-Flight Gauntlet charts & stage risk dots
            preview_payload = [
                {
                    "pc_bar": r["params"]["pc_bar"],
                    "Tw_gas_K": r["Tw_gas_K"],
                    "cool_P_bar": r["cool_P_bar"],
                    "gas_P_bar": r["gas_P_bar"],
                    "summary": r["summary"],
                }
                for r in full_p
            ]

    result = _cached_solve(
        str(params["fuel"]),
        float(params["pc_bar"]),
        float(params["liner_mm"]),
        str(params["gap_mode"]),
        float(params["uniform_gap_mm"]),
        float(params["throat_gap_mm"]),
        float(params["bell_gap_mm"]),
        manual_pin_bar=manual_pin,
    )

    _tron_cockpit(
        data=result,
        gauntlet=gauntlet_payload,
        gauntlet_id=gauntlet_id,
        gauntlet_preview=preview_payload,
        key="tron_nozzle_cockpit_main",
        default=None,
    )


if __name__ == "__main__":
    main()
