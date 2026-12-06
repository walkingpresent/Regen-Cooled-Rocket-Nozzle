/**
 * 60 FPS Pitch-Black Tron Analytical Chart Renderer
 * Views:
 *   - temps   : Wall & Coolant Temperatures + Heat Flux q"
 *   - hotgas  : Two large selection chips -> Gas Static Pressure [bar] | Mach Number
 *   - coolant : Pressure & Margin [bar] | Velocity [m/s] & Film hc
 */

(function () {
  class ChartsRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.hoverX = null;
      this.resize();
      window.addEventListener("resize", () => this.resize());
      canvas.addEventListener("mousemove", (e) => {
        const rect = canvas.getBoundingClientRect();
        this.hoverX = e.clientX - rect.left;
      });
      canvas.addEventListener("mouseleave", () => {
        this.hoverX = null;
      });
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = Math.max(200, rect.width || 600);
      this.h = Math.max(200, rect.height || 400);
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    render(data, tab, subMode, overlay = null) {
      if (!data || !data.x_m) return;
      const rect = this.canvas.getBoundingClientRect();
      if (Math.abs(rect.width - this.w) > 2 || Math.abs(rect.height - this.h) > 2) {
        this.resize();
      }
      const ctx = this.ctx;
      const w = this.w;
      const h = this.h;
      ctx.clearRect(0, 0, w, h);

      const pad = { l: 64, r: tab === "temps" || (tab === "coolant" && subMode === "kinematics") ? 64 : 26, t: 74, b: 48 };
      const pw = Math.max(100, w - pad.l - pad.r);
      const ph = Math.max(100, h - pad.t - pad.b);

      const xm = data.x_m;
      const xMin = xm[0];
      const xMax = xm[xm.length - 1];
      const sx = (v) => pad.l + ((v - xMin) / Math.max(1e-6, xMax - xMin)) * pw;

      let title = "";
      let yLeftLabel = "";
      let yRightLabel = "";
      let series = [];
      let fillBetween = null;
      let refLineY = null;

      if (tab === "temps") {
        title = "WALL & COOLANT TEMPERATURES + HEAT FLUX";
        yLeftLabel = "TEMPERATURE [K]";
        yRightLabel = "HEAT FLUX [MW/m²]";
        series = [
          { label: "Inner Wall Temp", y: data.Tw_gas_K, axis: "L", color: "#ff7a18", glow: "rgba(255,122,24,0.45)", fill: "rgba(255,122,24,0.10)", lw: 2.8 },
          { label: "Coolant Wall Temp", y: data.Tw_cool_K, axis: "L", color: "#ffbe0b", glow: "rgba(255,190,11,0.35)", lw: 2.0 },
          { label: `${data.fuel_name} Coolant`, y: data.T_cool_K, axis: "L", color: "#00f0ff", glow: "rgba(0,240,255,0.45)", lw: 2.4 },
          { label: "Heat Flux", y: data.flux_MW, axis: "R", color: "#ffffff", glow: "rgba(255,255,255,0.35)", dash: [6, 5], lw: 2.0 },
        ];
      } else if (tab === "hotgas") {
        if (subMode === "mach") {
          title = "HOT-GAS SUPERSONIC EXPANSION — MACH NUMBER";
          yLeftLabel = "MACH NUMBER";
          series = [
            { label: "Mach Number", y: data.mach, axis: "L", color: "#00f0ff", glow: "rgba(0,240,255,0.55)", fill: "rgba(0,240,255,0.14)", lw: 3.2 },
          ];
          refLineY = { val: 1.0, label: "MACH 1.0 SONIC THROAT", color: "#10ffb0" };
        } else {
          title = "HOT-GAS EXPANSION — STATIC PRESSURE";
          yLeftLabel = "GAS STATIC PRESSURE [bar]";
          series = [
            { label: "Gas Static Pressure", y: data.gas_P_bar, axis: "L", color: "#ff7a18", glow: "rgba(255,122,24,0.55)", fill: "rgba(255,122,24,0.16)", lw: 3.2 },
          ];
        }
      } else if (tab === "coolant") {
        if (subMode === "kinematics") {
          title = `${data.fuel_name.toUpperCase()} COOLANT VELOCITY & COOLING RATE`;
          yLeftLabel = "COOLANT VELOCITY [m/s]";
          yRightLabel = "COOLING RATE [kW/(m²·K)]";
          series = [
            { label: "Coolant Velocity [m/s]", y: data.cool_v, axis: "L", color: "#a855f7", glow: "rgba(168,85,247,0.50)", fill: "rgba(168,85,247,0.12)", lw: 2.8 },
            { label: "Cooling Rate [kW/(m²·K)]", y: data.h_c_kW, axis: "R", color: "#10ffb0", glow: "rgba(16,255,176,0.45)", lw: 2.5 },
          ];
        } else {
          title = `${data.fuel_name.toUpperCase()} PRESSURE & SAFETY MARGIN`;
          yLeftLabel = "PRESSURE [bar]";
          series = [
            { label: `${data.fuel_name} Coolant Pressure [bar]`, y: data.cool_P_bar, axis: "L", color: "#00f0ff", glow: "rgba(0,240,255,0.50)", lw: 3.0 },
            { label: "Hot Gas Pressure [bar]", y: data.gas_P_bar, axis: "L", color: "#ff7a18", glow: "rgba(255,122,24,0.40)", lw: 2.2 },
          ];
          fillBetween = { top: data.cool_P_bar, bot: data.gas_P_bar, color: "rgba(0, 240, 255, 0.10)" };
        }
      }

      // Compute Y bounds for Left & Right axes (expanding cleanly to include mission target corridors!)
      const calcBounds = (axis) => {
        let lo = Infinity, hi = -Infinity;
        for (const s of series) {
          if (s.axis !== axis) continue;
          for (let i = 0; i < s.y.length; i++) {
            if (s.y[i] < lo) lo = s.y[i];
            if (s.y[i] > hi) hi = s.y[i];
          }
        }
        if (axis === "L" && overlay) {
          if (tab === "temps" && overlay.maxTw) hi = Math.max(hi, overlay.maxTw * 1.12);
          if (tab === "coolant" && subMode === "pressure" && overlay.maxPin) hi = Math.max(hi, overlay.maxPin * 1.12);
          if (Array.isArray(overlay.ghostStages) && overlay.ghostStages.length > 0) {
            for (const gs of overlay.ghostStages) {
              const arr = tab === "temps" ? gs.Tw_gas_K : (tab === "coolant" && subMode === "pressure" ? gs.cool_P_bar : null);
              if (!arr) continue;
              for (let i = 0; i < arr.length; i++) {
                if (arr[i] > hi) hi = arr[i];
              }
            }
          }
        }
        if (!isFinite(lo)) return [0, 1];
        lo = Math.min(0, lo);
        const span = Math.max(1e-3, hi - lo);
        return [lo, hi + span * 0.12];
      };
      const [yL0, yL1] = calcBounds("L");
      const [yR0, yR1] = calcBounds("R");
      const syL = (v) => pad.t + ph - ((v - yL0) / Math.max(1e-6, yL1 - yL0)) * ph;
      const syR = (v) => pad.t + ph - ((v - yR0) / Math.max(1e-6, yR1 - yR0)) * ph;

      // Mission Forbidden Zones & Target Safe Corridors rendered directly onto the live graphs!
      if (overlay) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(pad.l, pad.t, pw, ph);
        ctx.clip();

        if (tab === "temps" && overlay.maxTw) {
          const yLim = syL(overlay.maxTw);
          ctx.fillStyle = "rgba(255, 46, 99, 0.15)";
          ctx.fillRect(pad.l, pad.t, pw, Math.max(0, yLim - pad.t));
          ctx.strokeStyle = "#ff2e63";
          ctx.setLineDash([7, 4]);
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(pad.l, yLim);
          ctx.lineTo(pad.l + pw, yLim);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = "#ff85a2";
          ctx.font = "800 10px 'JetBrains Mono', monospace";
          ctx.textAlign = "right";
          ctx.fillText(`FORBIDDEN ZONE: WALL TEMP > ${overlay.maxTw} K`, pad.l + pw - 8, Math.max(pad.t + 14, yLim - 6));
        }

        if (tab === "coolant" && subMode === "pressure") {
          if (overlay.maxPin) {
            const yCeil = syL(overlay.maxPin);
            ctx.fillStyle = "rgba(255, 46, 99, 0.14)";
            ctx.fillRect(pad.l, pad.t, pw, Math.max(0, yCeil - pad.t));
            ctx.strokeStyle = "#ff2e63";
            ctx.setLineDash([7, 4]);
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(pad.l, yCeil);
            ctx.lineTo(pad.l + pw, yCeil);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = "#ff85a2";
            ctx.font = "800 10px 'JetBrains Mono', monospace";
            ctx.textAlign = "right";
            ctx.fillText(`PUMP LIMIT: INLET ≤ ${overlay.maxPin} bar`, pad.l + pw - 8, Math.max(pad.t + 14, yCeil - 6));
          }
          if (overlay.minMargin != null) {
            // Shade crimson Boilout / Ingestion Zone below Gas P + minMargin
            ctx.beginPath();
            ctx.moveTo(sx(xm[0]), pad.t + ph);
            for (let i = 0; i < xm.length; i++) {
              ctx.lineTo(sx(xm[i]), syL(data.gas_P_bar[i] + overlay.minMargin));
            }
            ctx.lineTo(sx(xm[xm.length - 1]), pad.t + ph);
            ctx.closePath();
            ctx.fillStyle = "rgba(255, 46, 99, 0.17)";
            ctx.fill();

            ctx.strokeStyle = "#ffbe0b";
            ctx.setLineDash([6, 4]);
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            for (let i = 0; i < xm.length; i++) {
              const px = sx(xm[i]);
              const py = syL(data.gas_P_bar[i] + overlay.minMargin);
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = "#ffbe0b";
            ctx.font = "800 10px 'JetBrains Mono', monospace";
            ctx.textAlign = "left";
            ctx.fillText(`SAFE CORRIDOR FLOOR (GAS PRESSURE + ${overlay.minMargin} bar)`, pad.l + 10, pad.t + ph - 10);
          }
        }
        ctx.restore();
      }

      // Gridlines (subtle Tron cyan matrix)
      ctx.strokeStyle = "rgba(0, 240, 255, 0.08)";
      ctx.lineWidth = 1;
      const nY = 5;
      ctx.font = "600 11px 'JetBrains Mono', monospace";
      for (let i = 0; i <= nY; i++) {
        const frac = i / nY;
        const gy = pad.t + ph * (1 - frac);
        ctx.beginPath();
        ctx.moveTo(pad.l, gy);
        ctx.lineTo(w - pad.r, gy);
        ctx.stroke();

        const valL = yL0 + frac * (yL1 - yL0);
        ctx.fillStyle = "#8fa2c2";
        ctx.textAlign = "right";
        ctx.fillText(valL >= 100 ? Math.round(valL).toString() : valL.toFixed(1), pad.l - 10, gy + 4);

        if (yRightLabel) {
          const valR = yR0 + frac * (yR1 - yR0);
          ctx.textAlign = "left";
          ctx.fillText(valR >= 100 ? Math.round(valR).toString() : valR.toFixed(1), w - pad.r + 10, gy + 4);
        }
      }

      const nX = pw < 340 ? 4 : 6;
      for (let i = 0; i <= nX; i++) {
        const xv = xMin + (i / nX) * (xMax - xMin);
        const gx = sx(xv);
        ctx.beginPath();
        ctx.moveTo(gx, pad.t);
        ctx.lineTo(gx, pad.t + ph);
        ctx.stroke();
        ctx.fillStyle = "#8fa2c2";
        ctx.textAlign = "center";
        ctx.fillText(`${xv.toFixed(1)}m`, gx, pad.t + ph + 20);
      }

      // Throat vertical dashed marker (x = 0)
      const xTh = sx(0.0);
      ctx.save();
      ctx.strokeStyle = "rgba(0, 240, 255, 0.42)";
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(xTh, pad.t);
      ctx.lineTo(xTh, pad.t + ph);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#00f0ff";
      ctx.font = "700 10px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.fillText("THROAT", xTh, pad.t - 8);
      ctx.restore();

      // Optional horizontal reference line (e.g. M = 1.0 sonic)
      if (refLineY) {
        const ry = syL(refLineY.val);
        ctx.save();
        ctx.strokeStyle = refLineY.color;
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(pad.l, ry);
        ctx.lineTo(w - pad.r, ry);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = refLineY.color;
        ctx.font = "700 10px 'JetBrains Mono', monospace";
        ctx.textAlign = "right";
        ctx.fillText(refLineY.label, w - pad.r - 8, ry - 6);
        ctx.restore();
      }

      // Optional shaded band between two curves (Coolant Pressure Margin)
      if (fillBetween) {
        ctx.beginPath();
        for (let i = 0; i < xm.length; i++) {
          const px = sx(xm[i]);
          const py = syL(fillBetween.top[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        for (let i = xm.length - 1; i >= 0; i--) {
          ctx.lineTo(sx(xm[i]), syL(fillBetween.bot[i]));
        }
        ctx.closePath();
        ctx.fillStyle = fillBetween.color;
        ctx.fill();
      }

      // Pre-Flight Gauntlet Ghost Curves (Stage 1 Low-Throttle & Stage 4 Full-Throttle Markers!)
      if (overlay && Array.isArray(overlay.ghostStages) && overlay.ghostStages.length >= 2) {
        const lowSt = overlay.ghostStages[0];
        const highSt = overlay.ghostStages[overlay.ghostStages.length - 1];
        const ghosts = [];
        if (tab === "temps") {
          if (lowSt && lowSt.Tw_gas_K) ghosts.push({ y: lowSt.Tw_gas_K, color: "rgba(0, 240, 255, 0.58)", tag: `GHOST ${Math.round(lowSt.pc_bar)} BAR` });
          if (highSt && highSt.Tw_gas_K) ghosts.push({ y: highSt.Tw_gas_K, color: "rgba(255, 46, 99, 0.72)", tag: `GHOST ${Math.round(highSt.pc_bar)} BAR` });
        } else if (tab === "coolant" && subMode === "pressure") {
          if (lowSt && lowSt.cool_P_bar) ghosts.push({ y: lowSt.cool_P_bar, color: "rgba(16, 255, 176, 0.52)", tag: `GHOST ${Math.round(lowSt.pc_bar)} BAR` });
          if (highSt && highSt.cool_P_bar) ghosts.push({ y: highSt.cool_P_bar, color: "rgba(255, 46, 99, 0.72)", tag: `GHOST ${Math.round(highSt.pc_bar)} BAR` });
        }
        if (ghosts.length > 0) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(pad.l, pad.t, pw, ph);
          ctx.clip();
          for (const g of ghosts) {
            ctx.strokeStyle = g.color;
            ctx.lineWidth = 1.8;
            ctx.setLineDash([5, 5]);
            ctx.beginPath();
            let peakIdx = 0;
            for (let i = 0; i < xm.length && i < g.y.length; i++) {
              const px = sx(xm[i]);
              const py = syL(g.y[i]);
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
              if (g.y[i] > g.y[peakIdx]) peakIdx = i;
            }
            ctx.stroke();
            ctx.setLineDash([]);
            // Ghost peak marker dot + crisp callout
            const pkX = sx(xm[peakIdx]);
            const pkY = syL(g.y[peakIdx]);
            ctx.fillStyle = g.color;
            ctx.beginPath();
            ctx.arc(pkX, pkY, 4.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.font = "800 9.5px 'JetBrains Mono', monospace";
            ctx.textAlign = pkX > pad.l + pw * 0.65 ? "right" : "left";
            const labelX = pkX > pad.l + pw * 0.65 ? pkX - 8 : pkX + 8;
            const labelY = Math.max(pad.t + 14, Math.min(pad.t + ph - 8, pkY - 6));
            ctx.fillText(`${g.tag} (${Math.round(g.y[peakIdx])})`, labelX, labelY);
          }
          ctx.restore();
        }
      }

      // Plot each glowing Tron curve
      for (const s of series) {
        const sy = s.axis === "R" ? syR : syL;
        if (s.fill) {
          const grad = ctx.createLinearGradient(0, pad.t, 0, pad.t + ph);
          grad.addColorStop(0, s.fill);
          grad.addColorStop(1, "rgba(0,0,0,0)");
          ctx.beginPath();
          ctx.moveTo(sx(xm[0]), pad.t + ph);
          for (let i = 0; i < xm.length; i++) ctx.lineTo(sx(xm[i]), sy(s.y[i]));
          ctx.lineTo(sx(xm[xm.length - 1]), pad.t + ph);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();
        }

        ctx.save();
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.lw;
        ctx.shadowColor = s.glow;
        ctx.shadowBlur = 12;
        if (s.dash) ctx.setLineDash(s.dash);
        ctx.beginPath();
        for (let i = 0; i < xm.length; i++) {
          const px = sx(xm[i]);
          const py = sy(s.y[i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Axes frame & Labels
      ctx.strokeStyle = "rgba(0, 240, 255, 0.25)";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(pad.l, pad.t, pw, ph);

      ctx.fillStyle = "#ffffff";
      ctx.font = "800 13px 'Inter', sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(title, pad.l, 20);

      // Black-Box Flight Recorder / Boilout Diagnostic Badges on Graph
      if (overlay && overlay.isBlackBox) {
        const bText = "● BLACK-BOX RECORDING (PRE-FAILURE)";
        ctx.font = "800 10px 'JetBrains Mono', monospace";
        const bw = ctx.measureText(bText).width + 18;
        const bx = w - pad.r - bw;
        ctx.fillStyle = "rgba(255, 46, 99, 0.22)";
        ctx.strokeStyle = "#ff2e63";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(bx, 6, bw, 22, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#ff99b2";
        ctx.textAlign = "center";
        ctx.fillText(bText, bx + bw * 0.5, 20);
      } else if (overlay && overlay.boilout && tab === "coolant") {
        const bText = "⚠ BOILOUT / CHOKING DETECTED";
        ctx.font = "800 10px 'JetBrains Mono', monospace";
        const bw = ctx.measureText(bText).width + 18;
        const bx = w - pad.r - bw;
        ctx.fillStyle = "rgba(255, 46, 99, 0.28)";
        ctx.strokeStyle = "#ff2e63";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.roundRect(bx, 6, bw, 22, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.fillText(bText, bx + bw * 0.5, 20);
      }

      // Dedicated legend row(s) with automatic wrap on narrow viewports
      if (series.length > 1) {
        let lx = pad.l;
        let ly = 32;
        ctx.font = "700 10px 'JetBrains Mono', monospace";
        for (let i = 0; i < series.length; i++) {
          const s = series[i];
          const itemW = ctx.measureText(s.label).width + 24;
          if (i > 0 && lx + itemW > w - pad.r) {
            lx = pad.l;
            ly += 14;
          }
          ctx.fillStyle = s.color;
          ctx.fillRect(lx, ly, 10, 4);
          ctx.fillStyle = "#cbd5e1";
          ctx.textAlign = "left";
          ctx.fillText(s.label, lx + 14, ly + 5);
          lx += itemW;
        }
      }

      // Axis titles
      ctx.fillStyle = "#8fa2c2";
      ctx.font = "700 10px 'Inter', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("AXIAL POSITION ALONG NOZZLE [m]", pad.l + pw * 0.5, h - 8);

      ctx.save();
      ctx.translate(16, pad.t + ph * 0.5);
      ctx.rotate(-Math.PI * 0.5);
      ctx.fillText(yLeftLabel, 0, 0);
      ctx.restore();

      if (yRightLabel) {
        ctx.save();
        ctx.translate(w - 14, pad.t + ph * 0.5);
        ctx.rotate(Math.PI * 0.5);
        ctx.fillText(yRightLabel, 0, 0);
        ctx.restore();
      }

      // 60 FPS Hover Crosshair & Floating Readout Card
      if (this.hoverX !== null && this.hoverX >= pad.l && this.hoverX <= w - pad.r) {
        const xVal = xMin + ((this.hoverX - pad.l) / pw) * (xMax - xMin);
        let idx = 0, best = Infinity;
        for (let i = 0; i < xm.length; i++) {
          const d = Math.abs(xm[i] - xVal);
          if (d < best) { best = d; idx = i; }
        }
        const hx = sx(xm[idx]);
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(hx, pad.t);
        ctx.lineTo(hx, pad.t + ph);
        ctx.stroke();
        ctx.setLineDash([]);

        const lines = [`Position: ${xm[idx].toFixed(3)} m`];
        for (const s of series) {
          const sy = s.axis === "R" ? syR : syL;
          const py = sy(s.y[idx]);
          ctx.fillStyle = s.color;
          ctx.beginPath();
          ctx.arc(hx, py, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = "#000000";
          ctx.lineWidth = 1.5;
          ctx.stroke();
          lines.push(`${s.label}: ${s.y[idx].toFixed(1)}`);
        }

        ctx.font = "700 11px 'JetBrains Mono', monospace";
        const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 24;
        const boxH = lines.length * 18 + 14;
        const bx = hx + 14 + boxW < w - pad.r ? hx + 14 : hx - boxW - 14;
        const by = pad.t + 12;
        ctx.fillStyle = "rgba(5, 9, 18, 0.94)";
        ctx.strokeStyle = "rgba(0, 240, 255, 0.55)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 10);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = "left";
        lines.forEach((l, li) => {
          ctx.fillStyle = li === 0 ? "#00f0ff" : "#f1f5f9";
          ctx.fillText(l, bx + 12, by + 18 + li * 18);
        });
        ctx.restore();
      }
    }
  }

  window.ChartsRenderer = ChartsRenderer;
})();
