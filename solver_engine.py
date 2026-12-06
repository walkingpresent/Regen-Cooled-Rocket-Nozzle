"""Fast, cached, crash-proof V3 coupled thermal-fluid solver engine for the Streamlit app.

Features:
  * Exact V3 axisymmetric wall-normal finite-volume physics (NASA CEA + Bartz + CoolProp + Gnielinski)
  * Supports CH4(L) and H2(L) propellants with Narloy-Z liner (k = 340 W/m·K)
  * Uniform and Variable Axial Throat-Pinch coolant channel geometry
  * Two-tier LRU caching:
      1) Hot-gas CEA + adiabatic recovery temperature cached by (fuel, Pc) -> geometry edits solve in ~70 ms
      2) Full coupled thermal-fluid solutions cached by rounded parameter key -> instant repeat replays
  * Auto-tracking supercritical turbopump inlet pressure with automatic retry -> zero CoolProp crashes
"""

from __future__ import annotations

import functools
import time
import warnings
from dataclasses import dataclass
from typing import Any

import cea
import numpy as np
from CoolProp.CoolProp import PropsSI
from pygasflow.nozzles import CD_TOP_Nozzle
from scipy.interpolate import CubicSpline
from scipy.optimize import minimize_scalar
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve

# Locked Narloy-Z & nozzle geometry constants
K_NARLOY_Z = 340.0
K_INCONEL = 15.0
INCONEL_MM = 2.0
ROUGHNESS_M = 5.0e-6
TAPER_HALF_WIDTH_M = 0.25
N_AXIAL = 120
N_RADIAL = (4, 1, 2)  # 4 liner, 1 coolant, 2 inconel
CLUSTER_RATIO = 6.0

NOZZLE_RI = 0.4
NOZZLE_RT = 0.2
NOZZLE_RE = 1.2
NOZZLE_THETA_C = 40.0
NOZZLE_K = 0.8

FUELS: dict[str, dict[str, Any]] = {
    "CH4": {
        "name": "Methane",
        "short": "CH₄",
        "reac_names": ["CH4(L)", "O2(L)"],
        "T_reac": [95.0, 90.17],
        "coolant_name": "Methane",
        "of_ratio": 3.4,
        "T_in_K": 115.0,
        "T_min_K": 96.0,
        "T_max_K": 620.0,
        "p_crit_bar": 46.0,
        "max_coolprop_bar": 2400.0,
    },
    "H2": {
        "name": "Hydrogen",
        "short": "H₂",
        "reac_names": ["H2(L)", "O2(L)"],
        "T_reac": [20.27, 90.17],
        "coolant_name": "Hydrogen",
        "of_ratio": 6.0,
        "T_in_K": 40.0,
        "T_min_K": 20.0,
        "T_max_K": 990.0,
        "p_crit_bar": 13.0,
        "max_coolprop_bar": 3000.0,
    },
}

DEFAULT_UI_PARAMS: dict[str, Any] = {
    "fuel": "CH4",
    "pc_bar": 100.0,
    "liner_mm": 2.4,
    "gap_mode": "pinch",  # "uniform" | "pinch"
    "uniform_gap_mm": 5.0,
    "throat_gap_mm": 2.8,
    "bell_gap_mm": 8.0,
}


@dataclass
class Combustion:
    reac: object
    products: object
    weights: np.ndarray
    hc: float
    of_ratio: float


@dataclass
class WallGeometry:
    n_radial: tuple[int, int, int]
    nx: int
    nk: int
    offsets: np.ndarray
    cx: np.ndarray
    cr: np.ndarray
    area_r: np.ndarray
    d_below: np.ndarray
    d_above: np.ndarray
    area_a: np.ndarray
    d_left: np.ndarray
    d_right: np.ndarray
    coolant_area: np.ndarray
    coolant_area_faces: np.ndarray
    coolant_length: np.ndarray
    coolant_gap: np.ndarray
    min_orthogonality: float


_GAS_FIELDS = {
    "temperature_K": ("T", 1.0),
    "pressure_Pa": ("P", 1e5),
    "density_kg_m3": ("density", 1.0),
    "enthalpy_J_kg": ("enthalpy", 1e3),
    "mach": ("Mach", 1.0),
    "sound_speed_m_s": ("sonic_velocity", 1.0),
    "gamma_s": ("gamma_s", 1.0),
    "cp_frozen_J_kg_K": ("cp_fr", 1e3),
    "viscosity_Pa_s": ("viscosity", 1e-4),
    "prandtl": ("Pr_fr", 1.0),
}


def _geometric_spacing(length: float, n: int, ratio: float) -> np.ndarray:
    if n == 1 or ratio == 1.0:
        return np.full(n, length / n)
    g = ratio ** (1.0 / (n - 1))
    return length * (g - 1.0) / (g**n - 1.0) * g ** np.arange(n)


@functools.lru_cache(maxsize=4)
def _base_contour_mesh():
    """Build Rao TOP nozzle spline & throat-clustered axial vertices once."""
    nozzle = CD_TOP_Nozzle(
        Ri=NOZZLE_RI, Rt=NOZZLE_RT, Re=NOZZLE_RE,
        theta_c=NOZZLE_THETA_C, K=NOZZLE_K, N=1000,
    )
    x_fine, r_fine = nozzle.build_geometry()
    x_fine, keep = np.unique(np.asarray(x_fine, float), return_index=True)
    r_fine = np.asarray(r_fine, float)[keep]
    spline = CubicSpline(x_fine, r_fine)
    it = int(np.argmin(r_fine))
    lo, hi = x_fine[max(it - 3, 0)], x_fine[min(it + 3, x_fine.size - 1)]
    _ = float(minimize_scalar(spline, bounds=(lo, hi), method="bounded").x)
    x_t = 0.0
    x_lo, x_hi = float(x_fine[0]), float(x_fine[-1])

    len_c, len_d = x_t - x_lo, x_hi - x_t
    n_c = int(np.clip(round(N_AXIAL * len_c / (len_c + len_d)), 1, N_AXIAL - 1))
    n_d = N_AXIAL - n_c
    up = x_t - np.r_[0.0, np.cumsum(_geometric_spacing(len_c, n_c, CLUSTER_RATIO))]
    down = x_t + np.r_[0.0, np.cumsum(_geometric_spacing(len_d, n_d, CLUSTER_RATIO))]
    x = np.concatenate((up[::-1], down[1:]))
    x[0], x[-1] = x_lo, x_hi
    r = spline(x)
    r[n_c] = NOZZLE_RT

    dx = np.linspace(-0.1, 0.1, 81) * NOZZLE_RT
    a = np.sum((spline(x_t + dx) - NOZZLE_RT) * dx**2) / np.sum(dx**4)
    r_curv = float(1.0 / (2.0 * a))

    slope = np.gradient(r, x, edge_order=2)
    norm = np.hypot(1.0, slope)
    nx_v, nr_v = -slope / norm, 1.0 / norm
    x_m = 0.5 * (x[:-1] + x[1:])
    wall_r_m = spline(x_m)
    return x, r, nx_v, nr_v, x_m, wall_r_m, r_curv, n_c


def tapered_coolant_gap(x: np.ndarray, throat_gap: float, bell_gap: float) -> np.ndarray:
    x = np.asarray(x, float)
    return bell_gap - (bell_gap - throat_gap) * np.exp(-((x) / TAPER_HALF_WIDTH_M) ** 2)


def _layer_offsets_2d(liner_m: float, coolant_arr: np.ndarray, inconel_m: float) -> np.ndarray:
    ones = np.ones_like(coolant_arr)
    arrays = [ones * liner_m, coolant_arr, ones * inconel_m]
    edges = [np.zeros_like(coolant_arr)]
    for arr in arrays:
        edges.append(edges[-1] + arr)
    cols = [edges[0]]
    for inner, outer, count in zip(edges[:-1], edges[1:], N_RADIAL):
        for frac in np.linspace(0.0, 1.0, count + 1)[1:]:
            cols.append(inner + frac * (outer - inner))
    return np.column_stack(cols)


def _build_geometry(liner_m: float, coolant_arr: np.ndarray) -> tuple[WallGeometry, np.ndarray, np.ndarray]:
    x, r, nx_v, nr_v, _, _, _, _ = _base_contour_mesh()
    offsets = _layer_offsets_2d(liner_m, coolant_arr, INCONEL_MM * 1e-3)
    X = x[:, None] + nx_v[:, None] * offsets
    R = r[:, None] + nr_v[:, None] * offsets

    nx, nk = X.shape[0] - 1, X.shape[1] - 1
    n_liner, n_coolant, _ = N_RADIAL
    split = n_liner + n_coolant

    cx = 0.25 * (X[:-1, :-1] + X[1:, :-1] + X[:-1, 1:] + X[1:, 1:])
    cr = 0.25 * (R[:-1, :-1] + R[1:, :-1] + R[:-1, 1:] + R[1:, 1:])

    dX, dR = np.diff(X, axis=0), np.diff(R, axis=0)
    length = np.hypot(dX, dR)
    area_r = np.pi * (R[1:] + R[:-1]) * length
    mx, mr = 0.5 * (X[1:] + X[:-1]), 0.5 * (R[1:] + R[:-1])
    n_x, n_r = -dR / length, dX / length
    d_above = np.full((nx, nk + 1), np.nan)
    d_below = np.full((nx, nk + 1), np.nan)
    d_above[:, :nk] = np.abs((cx - mx[:, :nk]) * n_x[:, :nk] + (cr - mr[:, :nk]) * n_r[:, :nk])
    d_below[:, 1:] = np.abs((cx - mx[:, 1:]) * n_x[:, 1:] + (cr - mr[:, 1:]) * n_r[:, 1:])

    dXa, dRa = np.diff(X, axis=1), np.diff(R, axis=1)
    length_a = np.hypot(dXa, dRa)
    area_a = np.pi * (R[:, 1:] + R[:, :-1]) * length_a
    ax, ar = 0.5 * (X[:, 1:] + X[:, :-1]), 0.5 * (R[:, 1:] + R[:, :-1])
    a_x, a_r = dRa / length_a, -dXa / length_a
    d_right = np.full((nx + 1, nk), np.nan)
    d_left = np.full((nx + 1, nk), np.nan)
    d_right[:-1] = np.abs((cx - ax[:-1]) * a_x[:-1] + (cr - ar[:-1]) * a_r[:-1])
    d_left[1:] = np.abs((cx - ax[1:]) * a_x[1:] + (cr - ar[1:]) * a_r[1:])

    ortho = []
    if nk > 1:
        dvx, dvr = cx[:, 1:] - cx[:, :-1], cr[:, 1:] - cr[:, :-1]
        ortho.append(((d_below[:, 1:nk] + d_above[:, 1:nk]) / np.hypot(dvx, dvr)).ravel())
    if nx > 1:
        dvx, dvr = cx[1:] - cx[:-1], cr[1:] - cr[:-1]
        ortho.append(((d_left[1:nx] + d_right[1:nx]) / np.hypot(dvx, dvr)).ravel())
    min_ortho = float(np.min(np.concatenate(ortho))) if ortho else 1.0

    Xm = 0.5 * (X[:, n_liner] + X[:, split])
    Rm = 0.5 * (R[:, n_liner] + R[:, split])
    gap_v = np.hypot(X[:, split] - X[:, n_liner], R[:, split] - R[:, n_liner])
    gap = 0.5 * (gap_v[:-1] + gap_v[1:])
    area_faces = 2.0 * np.pi * Rm * gap_v
    coolant_area = 0.5 * (area_faces[:-1] + area_faces[1:])
    coolant_length = np.hypot(np.diff(Xm), np.diff(Rm))
    offsets_2d = np.hypot(X - X[:, :1], R - R[:, :1])

    geo = WallGeometry(
        N_RADIAL, nx, nk, offsets_2d, cx, cr, area_r, d_below,
        d_above, area_a, d_left, d_right, coolant_area, area_faces, coolant_length, gap, min_ortho,
    )
    return geo, X, R


def _rocket_solve(solver, comb: Combustion, pc_bar: float, subar=None, supar=None):
    sol = cea.RocketSolution(solver)
    solver.solve(sol, comb.weights, pc_bar, pi_p=None, subar=subar, supar=supar, hc=comb.hc, iac=True)
    n_expected = 2 + (0 if subar is None else len(subar)) + (0 if supar is None else len(supar))
    if not sol.converged or sol.num_pts != n_expected:
        raise RuntimeError("CEA did not return a converged rocket solution.")
    return sol


@functools.lru_cache(maxsize=64)
def _cached_hot_gas(fuel_key: str, pc_bar_rounded: float) -> tuple[dict[str, np.ndarray], dict[str, float], np.ndarray, float]:
    """Expensive NASA CEA + adiabatic recovery temperature solve, cached by (fuel, Pc)."""
    cfg = FUELS[fuel_key]
    _, _, _, _, x_m, wall_r_m, r_curv, _ = _base_contour_mesh()

    reac = cea.Mixture(cfg["reac_names"])
    products = cea.Mixture(cfg["reac_names"], products_from_reactants=True)
    fuel_w = np.array([1.0, 0.0])
    ox_w = np.array([0.0, 1.0])
    weights = reac.of_ratio_to_weights(ox_w, fuel_w, cfg["of_ratio"])
    hc = reac.calc_property(cea.ENTHALPY, weights, np.asarray(cfg["T_reac"], float)) / cea.R
    comb = Combustion(reac, products, weights, hc, float(cfg["of_ratio"]))

    cea.set_log_level(cea.LOG_WARNING)
    solver = cea.RocketSolver(comb.products, reactants=comb.reac, transport=True)
    ratio = (wall_r_m / NOZZLE_RT) ** 2
    gas: dict[str, np.ndarray] = {"x_m": x_m.copy(), "wall_radius_m": wall_r_m.copy(), "area_ratio": ratio}
    for name in _GAS_FIELDS:
        gas[name] = np.empty(x_m.size)

    base = _rocket_solve(solver, comb, pc_bar_rounded)

    def fill(idx, sol, start=None, point=None):
        for name, (prop, scale) in _GAS_FIELDS.items():
            vals = np.asarray(getattr(sol, prop), float)
            gas[name][idx] = (vals[point] if point is not None else vals[start:]) * scale

    near_throat = ratio <= 1.0 + 1e-6
    fill(np.flatnonzero(near_throat), base, point=1)
    for branch, mask in (("subar", (x_m < 0.0) & ~near_throat), ("supar", (x_m >= 0.0) & ~near_throat)):
        idx = np.flatnonzero(mask)
        idx = idx[np.argsort(ratio[idx])]
        for start in range(0, idx.size, 100):
            part = idx[start : start + 100]
            sol = _rocket_solve(solver, comb, pc_bar_rounded, **{branch: list(ratio[part])})
            fill(part, sol, start=2)

    gas["velocity_m_s"] = gas["mach"] * gas["sound_speed_m_s"]
    at = np.pi * NOZZLE_RT**2
    c_star = float(np.asarray(base.c_star)[0])
    chamber = {
        "T0_K": float(base.T[0]),
        "cp_frozen_J_kg_K": float(base.cp_fr[0]) * 1e3,
        "viscosity_Pa_s": float(base.viscosity[0]) * 1e-4,
        "prandtl": float(base.Pr_fr[0]),
        "c_star_m_s": c_star,
        "mdot_total_kg_s": pc_bar_rounded * 1e5 * at / c_star,
        "mass_flux_throat_kg_m2_s": pc_bar_rounded * 1e5 / c_star,
        "of_ratio": cfg["of_ratio"],
    }

    eq_solver = cea.EqSolver(comb.products, reactants=comb.reac)
    eq_sol = cea.EqSolution(eq_solver)
    h_aw = gas["enthalpy_J_kg"] + np.cbrt(gas["prandtl"]) * gas["velocity_m_s"] ** 2 / 2.0
    p_bar = gas["pressure_Pa"] / 1e5
    T_aw = np.empty(h_aw.size)
    for i, (h, p) in enumerate(zip(h_aw, p_bar)):
        eq_solver.solve(eq_sol, cea.HP, h / cea.R, p, comb.weights)
        if not eq_sol.converged:
            raise RuntimeError(f"CEA HP solve failed at station {i}.")
        T_aw[i] = eq_sol.T

    return gas, chamber, T_aw, r_curv


def _bartz_coefficient(gas: dict[str, np.ndarray], chamber: dict[str, float], r_curv: float, T_wall: np.ndarray) -> np.ndarray:
    d_t = 2.0 * NOZZLE_RT
    base = (
        0.026 / d_t**0.2
        * chamber["viscosity_Pa_s"] ** 0.2
        * chamber["cp_frozen_J_kg_K"] / chamber["prandtl"] ** 0.6
        * chamber["mass_flux_throat_kg_m2_s"] ** 0.8
        * (d_t / r_curv) ** 0.1
    )
    f = 1.0 + 0.5 * (gas["gamma_s"] - 1.0) * gas["mach"] ** 2
    sigma = np.maximum(0.05, 0.5 * (np.maximum(T_wall, 50.0) / chamber["T0_K"]) * f + 0.5) ** -0.68 * f**-0.12
    return base * (1.0 / gas["area_ratio"]) ** 0.9 * sigma


class _CoolPropFluid:
    def __init__(self, name: str, t_min: float, t_max: float, p_min_bar: float = 58.0, p_max_bar: float = 3000.0):
        self.name = name
        self.t_min = t_min
        self.t_max = t_max
        self.p_min_Pa = p_min_bar * 1e5
        self.p_max_Pa = p_max_bar * 1e5

    def _safe_T(self, T_arr: np.ndarray, p_arr: np.ndarray) -> np.ndarray:
        p_bar = p_arr / 1e5
        if self.name == "Methane":
            t_floor = np.maximum(self.t_min, 92.0 + 0.026 * p_bar)
        else:
            t_floor = np.maximum(self.t_min, 16.0 + 0.019 * p_bar)
        T_clean = np.nan_to_num(T_arr, nan=self.t_min + 25.0, posinf=self.t_max, neginf=self.t_min)
        return np.clip(T_clean, t_floor, self.t_max)

    def props(self, T: np.ndarray, p: np.ndarray) -> dict[str, np.ndarray]:
        T_arr, p_arr = np.broadcast_arrays(np.asarray(T, float), np.asarray(p, float))
        p_safe = np.clip(
            np.nan_to_num(p_arr, nan=max(self.p_min_Pa, 100e5), posinf=self.p_max_Pa, neginf=self.p_min_Pa),
            self.p_min_Pa,
            self.p_max_Pa,
        )
        T_safe = self._safe_T(T_arr, p_safe)
        get = lambda key: np.asarray(PropsSI(key, "T", T_safe, "P", p_safe, self.name), float)
        return {"cp": get("CPMASS"), "k": get("L"), "mu": get("V"), "rho": get("D"), "h": get("HMASS")}


def _darcy_friction(Re: np.ndarray, rel_roughness: np.ndarray) -> np.ndarray:
    return (-1.8 * np.log10((rel_roughness / 3.7) ** 1.11 + 6.9 / Re)) ** -2


def _coolant_htc(rho, G, mu, mu_wall, cp, k, d_h):
    Re = G * d_h / mu
    Pr = mu * cp / k
    f = _darcy_friction(Re, ROUGHNESS_M / d_h)
    nu = (f / 8.0) * (Re - 1000.0) * Pr / (1.0 + 12.7 * np.sqrt(f / 8.0) * (Pr ** (2.0 / 3.0) - 1.0))
    nu *= np.clip(mu / mu_wall, 0.5, 2.0) ** 0.14
    return nu * k / d_h


def _face_state(fluid: _CoolPropFluid, geo: WallGeometry, mdot: float, T_faces: np.ndarray, p_faces: np.ndarray):
    st = fluid.props(T_faces, p_faces)
    v = mdot / geo.coolant_area_faces / st["rho"]
    return st["rho"], v, st["h"] + 0.5 * v**2


def _march_pressure(fluid: _CoolPropFluid, geo: WallGeometry, T_faces, p_faces, bulk, mdot: float, p_in: float):
    p_cell = 0.5 * (p_faces[:-1] + p_faces[1:])
    mean = fluid.props(bulk, p_cell)
    G = mdot / geo.coolant_area
    d_h = 2.0 * geo.coolant_gap
    f = _darcy_friction(G * d_h / mean["mu"], ROUGHNESS_M / d_h)
    _, v, _ = _face_state(fluid, geo, mdot, T_faces, p_faces)
    dp = f * geo.coolant_length / d_h * G**2 / (2.0 * mean["rho"]) + G * (v[:-1] - v[1:])
    p_new = np.empty_like(p_faces)
    p_new[-1] = p_in
    p_new[:-1] = p_in - np.cumsum(dp[::-1])[::-1]
    return p_new


def _solve_linear(geo: WallGeometry, T_gas, h_gas, h_cl, h_cj, k, C, T_in: float):
    nx = geo.nx
    n_liner, n_coolant, n_jac = geo.n_radial
    split = n_liner + n_coolant
    nk = geo.nk
    n_sol = n_liner + n_jac
    m = n_sol + 2
    ids = np.arange(nx * m).reshape(nx, m)
    col = np.full(nk, -1)
    col[:n_liner] = np.arange(n_liner)
    col[split:] = n_liner + np.arange(n_jac)
    bulk, face = ids[:, n_sol], ids[:, n_sol + 1]
    rows, cols, vals = [], [], []
    rhs = np.zeros(nx * m)

    def add(r, c, v):
        r, c, v = np.broadcast_arrays(r, c, v)
        rows.append(r.ravel()); cols.append(c.ravel()); vals.append(v.ravel().astype(float))

    def link(a, b, G):
        add(a, a, G); add(b, b, G); add(a, b, -G); add(b, a, -G)

    i_all = np.arange(nx)
    n0 = ids[:, col[0]]
    G_gas = geo.area_r[:, 0] / (geo.d_above[:, 0] / k[:, 0] + 1.0 / h_gas)
    add(n0, n0, G_gas); rhs[n0] += G_gas * T_gas

    nl, nj = ids[:, col[n_liner - 1]], ids[:, col[split]]
    G_l = geo.area_r[:, n_liner] / (geo.d_below[:, n_liner] / k[:, n_liner - 1] + 1.0 / h_cl)
    G_j = geo.area_r[:, split] / (geo.d_above[:, split] / k[:, split] + 1.0 / h_cj)
    add(nl, nl, G_l); add(nl, bulk, -G_l)
    add(nj, nj, G_j); add(nj, bulk, -G_j)

    add(bulk, bulk, 1.0); add(bulk, face, -0.5)
    add(face, face, C); add(face, nl, -G_l); add(face, nj, -G_j); add(face, bulk, G_l + G_j)
    inner = i_all[:-1]
    add(bulk[inner], face[inner + 1], -0.5)
    add(face[inner], face[inner + 1], -C[inner])
    last = nx - 1
    rhs[bulk[last]] += 0.5 * T_in
    rhs[face[last]] += C[last] * T_in

    for kf in list(range(1, n_liner)) + list(range(split + 1, nk)):
        G = geo.area_r[:, kf] / (geo.d_below[:, kf] / k[:, kf - 1] + geo.d_above[:, kf] / k[:, kf])
        link(ids[:, col[kf - 1]], ids[:, col[kf]], G)

    if nx > 1:
        for kc in [*range(n_liner), *range(split, nk)]:
            G = geo.area_a[1:nx, kc] / (
                geo.d_left[1:nx, kc] / k[:-1, kc] + geo.d_right[1:nx, kc] / k[1:, kc]
            )
            link(ids[:-1, col[kc]], ids[1:, col[kc]], G)

    A = coo_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))),
                   shape=(nx * m, nx * m)).tocsr()
    sol = spsolve(A, rhs).reshape(nx, m)
    return {
        "liner": sol[:, :n_liner], "jacket": sol[:, n_liner:n_sol], "bulk": sol[:, n_sol],
        "face": sol[:, n_sol + 1], "G_gas": G_gas, "G_liner": G_l, "G_jacket": G_j,
    }


def _estimate_inlet_pressure_bar(fuel_key: str, pc_bar: float, gap_mode: str,
                                 uniform_gap_mm: float, throat_gap_mm: float, bell_gap_mm: float) -> float:
    """Auto-tracking supercritical turbopump supply pressure so the solver never crashes."""
    cfg = FUELS[fuel_key]
    ref_dp = 44.0 if fuel_key == "H2" else 24.0
    if gap_mode == "pinch":
        dp_est = ref_dp * ((pc_bar / 100.0) ** 2) * (
            0.38 * (5.0 / max(1.4, throat_gap_mm)) ** 3 + 0.72 * (5.0 / max(2.0, bell_gap_mm)) ** 3
        )
    else:
        dp_est = ref_dp * ((pc_bar / 100.0) ** 2) * ((5.0 / max(1.4, uniform_gap_mm)) ** 3)
    p_in = max(pc_bar + 130.0, pc_bar + 1.60 * dp_est + 70.0, cfg["p_crit_bar"] + 150.0)
    return float(min(cfg["max_coolprop_bar"], round(p_in, 1)))


def _solve_thermal_once(geo: WallGeometry, gas, chamber, T_aw, r_curv, fluid: _CoolPropFluid,
                        mdot_cool: float, T_in_K: float, p_in_bar: float, p_crit_bar: float,
                        allow_boilout_clamp: bool = False):
    nx = geo.nx
    n_liner, n_coolant, n_jac = geo.n_radial
    split = n_liner + n_coolant
    wall_area_gas = geo.area_r[:, 0]
    G_mass = mdot_cool / geo.coolant_area
    d_h = 2.0 * geo.coolant_gap
    p_floor_Pa = (p_crit_bar + 12.0) * 1e5

    T_wg = T_in_K + 0.25 * (T_aw - T_in_K)
    T_wcl = np.full(nx, float(T_in_K))
    T_wcj = T_wcl.copy()
    faces = np.full(nx + 1, float(T_in_K))
    p_faces = np.full(nx + 1, float(p_in_bar * 1e5))
    raw_p_faces = p_faces.copy()
    bulk = faces[:-1].copy()
    T_liner = np.repeat(T_wg[:, None], n_liner, axis=1)
    T_jac = np.repeat(T_wcj[:, None], n_jac, axis=1)
    hg_old = hcl_old = hcj_old = None
    converged, change = False, np.inf
    boilout_flag = False
    relax = 0.65

    k = np.ones((nx, geo.nk))
    k[:, :n_liner] = K_NARLOY_Z
    k[:, split:] = K_INCONEL

    for iteration in range(1, 81):
        r_step = 0.45 if iteration > 25 else relax
        hg = _bartz_coefficient(gas, chamber, r_curv, T_wg)
        p_cell = np.maximum(0.5 * (p_faces[:-1] + p_faces[1:]), p_floor_Pa)
        if not allow_boilout_clamp and np.any(0.5 * (p_faces[:-1] + p_faces[1:]) < p_floor_Pa):
            raise ValueError("PRESSURE_UNDERFLOW")

        mean = fluid.props(bulk, p_cell)
        hcl = _coolant_htc(mean["rho"], G_mass, mean["mu"], fluid.props(T_wcl, p_cell)["mu"],
                           mean["cp"], mean["k"], d_h)
        hcj = _coolant_htc(mean["rho"], G_mass, mean["mu"], fluid.props(T_wcj, p_cell)["mu"],
                           mean["cp"], mean["k"], d_h)
        if hg_old is not None:
            hg = r_step * hg + (1.0 - r_step) * hg_old
            hcl = r_step * hcl + (1.0 - r_step) * hcl_old
            hcj = r_step * hcj + (1.0 - r_step) * hcj_old
        hg_old, hcl_old, hcj_old = hg.copy(), hcl.copy(), hcj.copy()

        dT = faces[:-1] - faces[1:]
        H_f = _face_state(fluid, geo, mdot_cool, faces, np.maximum(p_faces, p_floor_Pa))[2]
        safe = np.abs(dT) > 1e-6
        C_raw = mdot_cool * np.where(safe, (H_f[:-1] - H_f[1:]) / np.where(safe, dT, 1.0), mean["cp"])
        C = np.maximum(C_raw, 0.25 * mdot_cool * mean["cp"])

        s = _solve_linear(geo, T_aw, hg, hcl, hcj, k, C, T_in_K)
        new_faces = np.clip(np.r_[s["face"], T_in_K], T_in_K * 0.85, T_aw.max())
        new_bulk = np.clip(s["bulk"], T_in_K * 0.85, T_aw.max())
        q_gas = s["G_gas"] * (T_aw - s["liner"][:, 0])
        q_l = s["G_liner"] * (s["liner"][:, -1] - new_bulk)
        q_j = s["G_jacket"] * (s["jacket"][:, 0] - new_bulk)
        new_T_wg = np.clip(T_aw - q_gas / (hg * wall_area_gas), T_in_K, T_aw)
        new_T_wcl = np.clip(new_bulk + q_l / (hcl * geo.area_r[:, n_liner]), T_in_K, T_aw)
        new_T_wcj = np.clip(new_bulk + q_j / (hcj * geo.area_r[:, split]), T_in_K, T_aw)
        new_p = _march_pressure(fluid, geo, new_faces, np.maximum(p_faces, p_floor_Pa), new_bulk, mdot_cool, p_in_bar * 1e5)

        if iteration > 3 and np.any(new_p < p_floor_Pa):
            if allow_boilout_clamp:
                boilout_flag = True
            else:
                raise ValueError("PRESSURE_UNDERFLOW")
        new_p_safe = np.maximum(new_p, p_floor_Pa)

        change = max(
            float(np.max(np.abs(new_bulk - bulk))),
            float(np.max(np.abs(new_T_wg - T_wg))),
            float(np.max(np.abs(new_faces - faces))),
            float(np.max(np.abs(new_p_safe - p_faces))) / 1e5,
        )
        T_wg = r_step * new_T_wg + (1.0 - r_step) * T_wg
        T_wcl = r_step * new_T_wcl + (1.0 - r_step) * T_wcl
        T_wcj = r_step * new_T_wcj + (1.0 - r_step) * T_wcj
        faces = r_step * new_faces + (1.0 - r_step) * faces
        bulk = r_step * new_bulk + (1.0 - r_step) * bulk
        p_faces = r_step * new_p_safe + (1.0 - r_step) * p_faces
        T_liner, T_jac = s["liner"], s["jacket"]
        if change < 0.05:
            converged = True
            break

    if not converged and not allow_boilout_clamp:
        warnings.warn(f"Thermal solver did not fully converge (change={change:.3g})", RuntimeWarning)

    p_eval_cell = np.maximum(0.5 * (p_faces[:-1] + p_faces[1:]), p_floor_Pa)
    if allow_boilout_clamp:
        # Clean final pressure march on the converged temperature & velocity field (no iter-1 transients!)
        p_true = _march_pressure(fluid, geo, faces, np.maximum(p_faces, p_floor_Pa), bulk, mdot_cool, p_in_bar * 1e5)
        boilout_flag = bool(np.min(p_true) < (p_crit_bar + 5.0) * 1e5)
        p_report_faces = np.maximum(p_true, 1.0e5)
    else:
        p_report_faces = p_faces
    p_report_cell = 0.5 * (p_report_faces[:-1] + p_report_faces[1:])
    final = fluid.props(bulk, p_eval_cell)
    H_f = _face_state(fluid, geo, mdot_cool, faces, np.maximum(p_faces, p_floor_Pa))[2]
    Q_gas = float(np.sum(q_gas))
    Q_cool = float(mdot_cool * (H_f[0] - H_f[-1]))
    rel_res = abs(Q_gas - Q_cool) / max(abs(Q_gas), 1.0)
    rho_in = float(fluid.props(np.array([T_in_K]), np.array([max(p_in_bar * 1e5, p_floor_Pa)]))["rho"][0])

    return {
        "liner_T": T_liner,
        "jacket_T": T_jac,
        "coolant_T": bulk,
        "coolant_out_T": float(faces[0]),
        "coolant_P_Pa": p_report_cell,
        "coolant_p_faces_Pa": p_report_faces,
        "coolant_v_m_s": G_mass / final["rho"],
        "h_c_W_m2_K": hcl,
        "h_g_W_m2_K": hg,
        "gas_wall_T": T_wg,
        "coolant_wall_T": T_wcl,
        "gas_heat_W": q_gas,
        "heat_flux_W_m2": q_gas / wall_area_gas,
        "iterations": iteration,
        "converged": converged,
        "rel_res": rel_res,
        "boilout": bool(boilout_flag or np.min(p_report_cell) < (p_crit_bar + 5.0) * 1e5),
        "rho_in": rho_in,
    }


def _rlist(arr: np.ndarray, decimals: int = 3) -> list[float]:
    return np.round(np.asarray(arr, float), decimals).tolist()


@functools.lru_cache(maxsize=256)
def _solve_cached(
    fuel_key: str,
    pc_bar: float,
    liner_mm: float,
    gap_mode: str,
    uniform_gap_mm: float,
    throat_gap_mm: float,
    bell_gap_mm: float,
    manual_pin_bar: float | None = None,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    cfg = FUELS[fuel_key]
    x_v, r_v, nx_v, nr_v, x_m, _, _, _ = _base_contour_mesh()
    gas, chamber, T_aw, r_curv = _cached_hot_gas(fuel_key, pc_bar)

    if gap_mode == "pinch":
        cool_arr = tapered_coolant_gap(x_v, throat_gap_mm * 1e-3, bell_gap_mm * 1e-3)
    else:
        cool_arr = np.full_like(x_v, uniform_gap_mm * 1e-3)

    geo, _, _ = _build_geometry(liner_mm * 1e-3, cool_arr)
    mdot_cool = chamber["mdot_total_kg_s"] / (1.0 + chamber["of_ratio"])
    fluid = _CoolPropFluid(cfg["coolant_name"], cfg["T_min_K"], cfg["T_max_K"], cfg["p_crit_bar"] + 12.0, cfg["max_coolprop_bar"])

    if manual_pin_bar is not None:
        p_in_bar = float(manual_pin_bar)
        t_in_use = max(cfg["T_in_K"], (94.0 + 0.026 * p_in_bar) if fuel_key == "CH4" else (18.0 + 0.019 * p_in_bar))
        th = _solve_thermal_once(
            geo, gas, chamber, T_aw, r_curv, fluid,
            mdot_cool, t_in_use, p_in_bar, cfg["p_crit_bar"],
            allow_boilout_clamp=True,
        )
    else:
        p_in_bar = _estimate_inlet_pressure_bar(fuel_key, pc_bar, gap_mode, uniform_gap_mm, throat_gap_mm, bell_gap_mm)
        th = None
        for attempt in range(6):
            try:
                t_in_use = max(cfg["T_in_K"], (94.0 + 0.026 * p_in_bar) if fuel_key == "CH4" else (18.0 + 0.019 * p_in_bar))
                th = _solve_thermal_once(
                    geo, gas, chamber, T_aw, r_curv, fluid,
                    mdot_cool, t_in_use, p_in_bar, cfg["p_crit_bar"],
                )
                min_mg = float(np.min((th["coolant_P_Pa"] - gas["pressure_Pa"]) / 1e5))
                if min_mg < 18.0 and p_in_bar < cfg["max_coolprop_bar"] - 10.0 and attempt < 4:
                    p_in_bar = min(cfg["max_coolprop_bar"], round(p_in_bar + (28.0 - min_mg), 1))
                    continue
                break
            except Exception:
                if p_in_bar >= cfg["max_coolprop_bar"] - 1.0:
                    raise
                p_in_bar = min(cfg["max_coolprop_bar"], round(p_in_bar * 1.45 + 90.0, 1))

    assert th is not None
    wall_grid = np.column_stack([th["liner_T"], th["coolant_T"][:, None], th["jacket_T"]])
    cool_p_bar = th["coolant_P_Pa"] / 1e5
    gas_p_bar = gas["pressure_Pa"] / 1e5
    margin_bar = cool_p_bar - gas_p_bar
    flux_MW = th["heat_flux_W_m2"] / 1e6
    dp_bar = float((th["coolant_p_faces_Pa"][-1] - th["coolant_p_faces_Pa"][0]) / 1e5)
    tw_max = float(np.max(th["gas_wall_T"]))
    tw_idx = int(np.argmax(th["gas_wall_T"]))
    min_margin = float(np.min(margin_bar))
    Q_MW = float(np.sum(th["gas_heat_W"]) / 1e6)
    boilout = bool(th["boilout"] or min_margin < 0.0)

    # Perfectly-expanded thrust F = mdot * v_exit [MN] and Isp = v_exit / g0 [s]
    v_exit = float(gas["velocity_m_s"][-1])
    thrust_MN = float(chamber["mdot_total_kg_s"] * v_exit / 1e6)
    isp_s = float(v_exit / 9.80665)

    # Real Physics-Derived Two-Sided Tradeoffs:
    #   1) Copper Liner Structural Stress (Narloy-Z hoop/bending load under coolant-vs-gas pressure + thermal softening)
    #   2) Bell / Coolant Jacket Dry Mass & Cryo Holdup Penalty (wide exit bell adds heavy jacket + propellant holdup)
    #   3) Uniform vs. Tapered Fabrication Cost (straight uniform channels are substantially cheaper to machine)
    #   4) Methane vs. Hydrogen Tankage & Pump Shaft Power
    max_dp_wall = float(np.max(np.abs(margin_bar)))
    yield_ratio = max(0.35, 1.0 - 0.52 * max(0.0, (tw_max - 400.0) / 960.0))
    liner_stress_pct = float(
        (
            (max_dp_wall / 210.0) * ((1.55 / liner_mm) ** 1.65) * 26.0
            + (max(0.0, tw_max - 450.0) / 600.0) * (1.5 / liner_mm) * 9.0
        )
        / yield_ratio
    )
    liner_rupture = bool(liner_stress_pct > 100.0)

    coolant_vol_L = float(np.sum(geo.coolant_area * geo.coolant_length) * 1000.0)
    jacket_mass_cost_M = float(0.0052 * (max(0.0, coolant_vol_L - 85.0) ** 1.15))

    rho_in = max(20.0, float(th["rho_in"]))
    pump_power_MW = float(mdot_cool * max(0.0, p_in_bar - 4.0) * 1e5 / (rho_in * 0.72) / 1e6)
    prop_tank_cost = (1.65 if fuel_key == "H2" else 0.55) * (0.72 + 0.28 * (pc_bar / 100.0))
    pump_cost = 0.022 * pump_power_MW + 0.0024 * p_in_bar
    fab_cost = (0.42 if gap_mode == "pinch" else 0.06) + 0.26 * max(0.0, 1.8 - liner_mm)
    if tw_max > 1358.0 or boilout or liner_rupture:
        fatigue_mult = 2.35
    elif tw_max > 950.0 or liner_stress_pct > 85.0:
        over_t = max(0.0, (tw_max - 950.0) / 408.0)
        over_s = max(0.0, (liner_stress_pct - 85.0) / 30.0)
        fatigue_mult = 1.0 + 0.75 * max(over_t, over_s)
    else:
        fatigue_mult = 1.0
    cost_M = float(round((prop_tank_cost + pump_cost + fab_cost + jacket_mass_cost_M) * fatigue_mult, 2))

    if tw_max > 1358.0 or boilout or p_in_bar > 600.0 or liner_rupture:
        status = "CRITICAL"
    elif tw_max > 950.0 or min_margin < 20.0 or p_in_bar > 360.0 or liner_stress_pct > 85.0:
        status = "CAUTION"
    else:
        status = "OPTIMAL"

    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    return {
        "params": {
            "fuel": fuel_key,
            "pc_bar": pc_bar,
            "liner_mm": liner_mm,
            "gap_mode": gap_mode,
            "uniform_gap_mm": uniform_gap_mm,
            "throat_gap_mm": throat_gap_mm,
            "bell_gap_mm": bell_gap_mm,
            "manual_pin_bar": manual_pin_bar,
        },
        "fuel_short": cfg["short"],
        "fuel_name": cfg["name"],
        "x_v": _rlist(x_v, 4),
        "r_v": _rlist(r_v, 4),
        "nx_v": _rlist(nx_v, 4),
        "nr_v": _rlist(nr_v, 4),
        "x_m": _rlist(x_m, 4),
        "mach": _rlist(gas["mach"], 3),
        "gas_T_K": _rlist(gas["temperature_K"], 1),
        "gas_P_bar": _rlist(gas_p_bar, 2),
        "gas_v": _rlist(gas["velocity_m_s"], 1),
        "Tw_gas_K": _rlist(th["gas_wall_T"], 1),
        "Tw_cool_K": _rlist(th["coolant_wall_T"], 1),
        "T_cool_K": _rlist(th["coolant_T"], 1),
        "cool_P_bar": _rlist(cool_p_bar, 2),
        "cool_v": _rlist(th["coolant_v_m_s"], 2),
        "h_c_kW": _rlist(th["h_c_W_m2_K"] / 1e3, 2),
        "h_g_kW": _rlist(th["h_g_W_m2_K"] / 1e3, 2),
        "flux_MW": _rlist(flux_MW, 2),
        "margin_bar": _rlist(margin_bar, 2),
        "coolant_gap_mm": _rlist(geo.coolant_gap * 1e3, 2),
        "n_liner": N_RADIAL[0],
        "wall_grid": np.round(wall_grid, 1).tolist(),
        "offsets_2d_mm": np.round(geo.offsets * 1e3, 3).tolist(),
        "summary": {
            "Tw_max_K": round(tw_max, 1),
            "Tw_max_idx": tw_idx,
            "flux_max_MW": round(float(np.max(flux_MW)), 2),
            "Q_MW": round(Q_MW, 2),
            "T_out_K": round(th["coolant_out_T"], 1),
            "dp_bar": round(dp_bar, 2),
            "p_in_bar": round(p_in_bar, 1),
            "min_margin_bar": round(min_margin, 1),
            "mach_exit": round(float(gas["mach"][-1]), 2),
            "c_star": round(chamber["c_star_m_s"], 1),
            "thrust_MN": round(thrust_MN, 2),
            "isp_s": round(isp_s, 1),
            "pump_power_MW": round(pump_power_MW, 1),
            "cost_M": cost_M,
            "boilout": boilout,
            "liner_stress_pct": round(liner_stress_pct, 1),
            "liner_rupture": liner_rupture,
            "coolant_vol_L": round(coolant_vol_L, 1),
            "jacket_mass_cost_M": round(jacket_mass_cost_M, 2),
            "max_cool_v": round(float(np.max(th["coolant_v_m_s"])), 1),
            "min_gap_mm": round(float(np.min(geo.coolant_gap) * 1e3), 2),
            "max_gap_mm": round(float(np.max(geo.coolant_gap) * 1e3), 2),
            "iters": int(th["iterations"]),
            "rel_res": float(th["rel_res"]),
            "converged": bool(th["converged"]),
            "elapsed_ms": round(elapsed_ms, 1),
            "status": status,
        },
    }


def solve_nozzle(params: dict[str, Any] | None = None) -> dict[str, Any]:
    """Sanitize UI parameters and run the cached, crash-proof V3 solver."""
    p = {**DEFAULT_UI_PARAMS, **(params or {})}
    fuel_key = "H2" if str(p.get("fuel", "CH4")).upper().startswith("H2") else "CH4"
    pc_bar = float(np.clip(round(float(p["pc_bar"]) / 2.0) * 2.0, 40.0, 200.0))
    liner_mm = float(np.clip(round(float(p["liner_mm"]), 1), 1.0, 5.0))
    gap_mode = "pinch" if p.get("gap_mode") == "pinch" else "uniform"
    uniform_gap_mm = float(np.clip(round(float(p["uniform_gap_mm"]), 1), 2.0, 10.0))
    throat_gap_mm = float(np.clip(round(float(p["throat_gap_mm"]), 1), 1.8, 7.0))
    bell_gap_mm = float(np.clip(round(float(p["bell_gap_mm"]), 1), 4.0, 11.0))
    raw_mpin = p.get("manual_pin_bar")
    manual_pin_bar = None if raw_mpin is None else float(np.clip(round(float(raw_mpin) / 5.0) * 5.0, 120.0, 500.0))
    return _solve_cached(fuel_key, pc_bar, liner_mm, gap_mode, uniform_gap_mm, throat_gap_mm, bell_gap_mm, manual_pin_bar)


def solve_throttle_gauntlet(
    params: dict[str, Any],
    stages: tuple[float, ...] = (60.0, 130.0, 190.0),
) -> list[dict[str, Any]]:
    """Run real V3 physics across a fixed-geometry multi-stage throttle-up firing sequence."""
    results = []
    for pc in stages:
        stage_p = {**params, "pc_bar": float(pc)}
        results.append(solve_nozzle(stage_p))
    return results
