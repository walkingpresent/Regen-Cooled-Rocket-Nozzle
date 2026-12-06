/**
 * 60–120 FPS Pitch-Black Outer Space & Rocket Thruster Renderer
 * Supports:
 *   - Semi-realistic textured metallic thruster with heat-oxidized rainbow bell & perfectly-expanded plume
 *   - Thermal X-Ray fixed-scale 4-layer cutaway (Hot Gas | Narloy-Z | Coolant | Inconel)
 *   - Smooth 90° rotation + translation between Vertical Downward Inspection & Horizontal Evaluation Mode
 */

(function () {
  const TAU = Math.PI * 2;
  const XRAY_WALL_SCALE = 15.5; // Fixed generous scale so all 4 thermal sections are unmistakably clear

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const lerp = (a, b, t) => a + (b - a) * t;

  function sampleStops(stops, t) {
    const u = clamp01(t);
    for (let i = 0; i < stops.length - 1; i++) {
      const [t0, r0, g0, b0] = stops[i];
      const [t1, r1, g1, b1] = stops[i + 1];
      if (u <= t1) {
        const f = (u - t0) / Math.max(1e-6, t1 - t0);
        const r = Math.round(lerp(r0, r1, f));
        const g = Math.round(lerp(g0, g1, f));
        const b = Math.round(lerp(b0, b1, f));
        return `rgb(${r},${g},${b})`;
      }
    }
    const last = stops[stops.length - 1];
    return `rgb(${last[1]},${last[2]},${last[3]})`;
  }

  // Distinct perceptual colormaps for the 4 Thermal X-Ray sections
  const GAS_STOPS = [
    [0.0, 28, 36, 98],
    [0.32, 65, 118, 255],
    [0.62, 255, 130, 48],
    [0.85, 255, 214, 120],
    [1.0, 255, 250, 236],
  ];
  const LINER_STOPS = [
    [0.0, 42, 16, 62],
    [0.25, 145, 28, 86],
    [0.52, 234, 88, 22],
    [0.78, 255, 182, 32],
    [1.0, 255, 248, 198],
  ];
  const COOLANT_STOPS = [
    [0.0, 4, 48, 112],
    [0.35, 0, 148, 232],
    [0.72, 0, 240, 255],
    [1.0, 178, 252, 255],
  ];
  const JACKET_STOPS = [
    [0.0, 18, 22, 54],
    [0.5, 68, 48, 142],
    [1.0, 168, 85, 247],
  ];

  // Deterministic subtle outer-space starfield
  const STARS = Array.from({ length: 135 }, (_, i) => {
    const s1 = Math.sin(i * 12.9898) * 43758.5453;
    const s2 = Math.sin(i * 78.233 + 1.7) * 24634.6345;
    const s3 = Math.sin(i * 39.425 + 4.1) * 19532.1234;
    const f = (v) => v - Math.floor(v);
    return {
      x: f(s1),
      y: f(s2),
      r: 0.45 + f(s3) * 1.15,
      twinkle: f(s1 + s2) * TAU,
      speed: 0.4 + f(s2 + s3) * 1.4,
      tint: i % 5 === 0 ? "rgba(130, 235, 255," : "rgba(226, 236, 255,",
    };
  });

  class ThrusterRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d", { alpha: false });
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = 1280;
      this.h = 720;
      this.hoverClient = null;
      this.lastGeom = null;

      this.resize();
      window.addEventListener("resize", () => this.resize());
      canvas.addEventListener("mousemove", (e) => {
        const rect = canvas.getBoundingClientRect();
        this.hoverClient = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      });
      canvas.addEventListener("mouseleave", () => {
        this.hoverClient = null;
      });
    }

    resize() {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.w = window.innerWidth;
      this.h = window.innerHeight;
      this.canvas.width = Math.round(this.w * this.dpr);
      this.canvas.height = Math.round(this.h * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    render(data, state) {
      const ctx = this.ctx;
      const w = this.w;
      const h = this.h;
      const t = state.time;

      // 1. Pitch-Black Outer Space Backdrop (#000000)
      ctx.globalCompositeOperation = "source-over";
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);

      // Subtle deep-space starfield
      for (let i = 0; i < STARS.length; i++) {
        const st = STARS[i];
        const a = 0.14 + 0.34 * (0.5 + 0.5 * Math.sin(t * st.speed + st.twinkle));
        ctx.fillStyle = `${st.tint}${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(st.x * w, st.y * h, st.r, 0, TAU);
        ctx.fill();
      }

      if (!data || !data.x_v) return;

      const evalBlend = state.evalBlend; // 0 = vertical downward inspection, 1 = horizontal right evaluation
      const xrayBlend = state.xrayBlend; // 0 = realistic metallic, 1 = thermal X-ray cutaway
      const isH2 = data.params.fuel === "H2";
      const pcNorm = clamp01((data.params.pc_bar - 40) / 160);

      // Compute nozzle physical extents
      const xv = data.x_v;
      const rv = data.r_v;
      const xLo = xv[0];
      const xHi = xv[xv.length - 1];
      const nozzleLen = Math.max(0.5, xHi - xLo);
      const rExit = rv[rv.length - 1];

      // Compute smooth anchor & scale between Vertical Inspection (left/right sidebars open)
      // and Horizontal Evaluation (left dashboard dimmed -> wide sweeping flight stage)
      const leftSafe = w < 1220 ? 305 : 346;
      const rightSafe = w < 1220 ? 326 : 366;
      const openW = Math.max(300, w - leftSafe - rightSafe);

      // Vertical mode center & scale: adapt cleanly when Tutorial/Mission top HUD is active
      const vertCx = leftSafe + openW * 0.5;
      const chFrac = 0.24; // combustion chamber extension upstream of converging inlet
      const totalBodyLen = nozzleLen * (1 + chFrac);
      const vertDomeTopY = state.hasTopHud ? 196 : 104;
      const vertBottomClear = 126; // room for bottom dock + 4-band thermal cutaway legend
      const vertAvailH = Math.max(260, h - vertDomeTopY - vertBottomClear);
      const vertScale = Math.min((vertAvailH * 0.54) / totalBodyLen, (openW * 0.30) / (rExit * 1.18));
      const vertOriginX = vertCx;
      const vertOriginY = vertDomeTopY + (chFrac * nozzleLen + (0 - xLo)) * vertScale;

      // Horizontal evaluation mode: frame cleanly between dimmed left zone & crisp right telemetry panel
      const horizLeftMargin = Math.max(154, w * 0.135);
      const horizRightLimit = w - rightSafe - 36;
      const horizSpan = Math.max(360, horizRightLimit - horizLeftMargin);
      const horizScale = Math.min((horizSpan * 0.41) / totalBodyLen, ((h - 260) * 0.35) / (rExit * 1.16));
      const horizOriginX = horizLeftMargin + (chFrac * nozzleLen + (0 - xLo)) * horizScale;
      const horizOriginY = state.hasTopHud ? h * 0.505 : h * 0.455;

      // Smoothly interpolate origin, scale, and rotation angle:
      // In local thruster coordinates, +X is axial downstream (inlet -> throat -> exit -> plume)
      // Angle = +PI/2 points downward; Angle = 0 points horizontally right!
      const angle = lerp(Math.PI * 0.5, 0.0, evalBlend);
      const scale = lerp(vertScale, horizScale, evalBlend);
      let ox = lerp(vertOriginX, horizOriginX, evalBlend);
      let oy = lerp(vertOriginY, horizOriginY, evalBlend);

      // High-temperature thermal instability vibration / micro-shake (Tw > 1100 K, intense > 1358 K)
      const vibAmp = state.thermalShake || 0;
      if (vibAmp > 0.05) {
        ox += (Math.sin(t * 97.3) + 0.5 * Math.cos(t * 151.7)) * vibAmp;
        oy += (Math.cos(t * 113.1) + 0.5 * Math.sin(t * 167.9)) * vibAmp;
      }

      this.lastGeom = { ox, oy, scale, angle, xLo, xHi, rExit, evalBlend, xrayBlend };

      // Ambient plume light glow in pitch-black space (rotates smoothly with the engine!)
      ctx.save();
      ctx.translate(ox, oy);
      ctx.rotate(angle);
      const plumeGlowX = (xHi + nozzleLen * 0.42) * scale;
      const glowRad = Math.max(240, nozzleLen * scale * 1.05);
      const ambGrad = ctx.createRadialGradient(plumeGlowX, 0, 12, plumeGlowX, 0, glowRad);
      if (isH2) {
        ambGrad.addColorStop(0.0, `rgba(96, 175, 255, ${(0.18 + 0.07 * pcNorm).toFixed(3)})`);
        ambGrad.addColorStop(0.45, "rgba(68, 60, 185, 0.07)");
        ambGrad.addColorStop(1.0, "rgba(0, 0, 0, 0)");
      } else {
        ambGrad.addColorStop(0.0, `rgba(255, 138, 48, ${(0.17 + 0.07 * pcNorm).toFixed(3)})`);
        ambGrad.addColorStop(0.35, "rgba(45, 132, 255, 0.08)");
        ambGrad.addColorStop(1.0, "rgba(0, 0, 0, 0)");
      }
      ctx.fillStyle = ambGrad;
      ctx.fillRect(-glowRad * 1.5, -glowRad * 1.2, glowRad * 3.8, glowRad * 2.4);

      // 2. Perfectly-Expanded Volumetric Exhaust Plume (sputters on boilout; sparks on melt!)
      const isBlindPreview = Boolean(state.blindGeometryPreview);
      if (!isBlindPreview) {
        this.drawPlume(ctx, data, scale, t, isH2, pcNorm, evalBlend);
      }

      // 3. Semi-Realistic Textured Hardware (fades out cleanly as Thermal X-Ray turns on)
      if (!isBlindPreview && xrayBlend < 0.995) {
        ctx.save();
        ctx.globalAlpha = 1.0 - xrayBlend;
        this.drawRealisticHardware(ctx, data, scale, t, isH2, pcNorm);
        ctx.restore();
      }

      // 4. Thermal X-Ray 4-Layer Cutaway OR Blind Rescue Live Blueprint Geometry Preview
      if (isBlindPreview) {
        this.drawBlindBlueprintCutaway(ctx, data, state.params, scale, t);
      } else if (xrayBlend > 0.005) {
        ctx.save();
        ctx.globalAlpha = xrayBlend;
        this.drawThermalXRay(ctx, data, scale, t);
        ctx.restore();
      }

      // 4b. Dramatic Failure Overlay FX (Molten Sparks, Boilout Steam, Liner Rupture Arcs, Pump Surge)
      if (!isBlindPreview) {
        this.drawFailureFX(ctx, data, scale, t);
      }

      ctx.restore();

      // 5. Screen-space X-Ray Section Callouts, Legend & Hover Telemetry Probe
      if (isBlindPreview || (xrayBlend > 0.25 && evalBlend < 0.25)) {
        this.drawXRayHudOverlays(ctx, data, ox, oy, scale, isBlindPreview ? 1.0 : xrayBlend, isBlindPreview, state.params);
      }
    }

    drawPlume(ctx, data, scale, t, isH2, pcNorm, evalBlend) {
      const xv = data.x_v;
      const rv = data.r_v;
      const xExit = xv[xv.length - 1] * scale;
      const rExit = rv[rv.length - 1] * scale;
      const nozzleLenPx = (xv[xv.length - 1] - xv[0]) * scale;
      // Slightly longer dramatic plume in Horizontal Evaluation Mode; sputters erratically on boilout!
      const isBoilout = Boolean(data.summary && data.summary.boilout);
      const sputter = isBoilout
        ? (0.68 + 0.32 * Math.sin(t * 42.0) * Math.cos(t * 17.5))
        : 1.0;
      const plumeLen = nozzleLenPx * lerp(0.84, 1.18, evalBlend) * (0.88 + 0.24 * pcNorm) * sputter;
      const flick = 0.024 * Math.sin(t * 28.0) + 0.016 * Math.sin(t * 47.0 + 1.2) + 0.01 * Math.cos(t * 73.0) + (isBoilout ? 0.09 * Math.sin(t * 63.0) : 0);

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      if (isBoilout) ctx.globalAlpha = 0.65 + 0.35 * Math.abs(Math.sin(t * 33.0));

      // Softly feathered perfectly-expanded volumetric exhaust envelopes (zero hard polygon edges!)
      const envelopes = isH2
        ? [
            { r0: 1.02, r1: 0.24, len: 1.04, blur: 16, stops: [[0, "rgba(70,155,255,0.34)"], [0.35, "rgba(110,145,255,0.22)"], [0.75, "rgba(130,90,255,0.10)"], [1, "rgba(30,20,90,0)"]] },
            { r0: 0.88, r1: 0.16, len: 0.88, blur: 10, stops: [[0, "rgba(128,215,255,0.52)"], [0.36, "rgba(165,205,255,0.34)"], [0.78, "rgba(170,130,255,0.12)"], [1, "rgba(0,0,0,0)"]] },
            { r0: 0.62, r1: 0.08, len: 0.64, blur: 6,  stops: [[0, "rgba(218,246,255,0.78)"], [0.44, "rgba(170,228,255,0.42)"], [1, "rgba(90,140,255,0)"]] },
            { r0: 0.34, r1: 0.03, len: 0.40, blur: 4,  stops: [[0, "rgba(255,255,255,0.92)"], [0.55, "rgba(210,242,255,0.45)"], [1, "rgba(0,0,0,0)"]] },
          ]
        : [
            { r0: 1.00, r1: 0.20, len: 1.04, blur: 18, stops: [[0, "rgba(56,165,255,0.34)"], [0.22, "rgba(125,180,255,0.28)"], [0.46, "rgba(255,152,66,0.32)"], [0.80, "rgba(255,96,24,0.16)"], [1, "rgba(160,35,0,0)"]] },
            { r0: 0.84, r1: 0.14, len: 0.88, blur: 11, stops: [[0, "rgba(115,215,255,0.55)"], [0.28, "rgba(210,226,255,0.44)"], [0.54, "rgba(255,184,104,0.38)"], [0.85, "rgba(255,112,32,0.14)"], [1, "rgba(0,0,0,0)"]] },
            { r0: 0.58, r1: 0.07, len: 0.62, blur: 6,  stops: [[0, "rgba(205,244,255,0.76)"], [0.36, "rgba(255,240,214,0.55)"], [0.74, "rgba(255,192,120,0.22)"], [1, "rgba(255,120,40,0)"]] },
            { r0: 0.32, r1: 0.03, len: 0.38, blur: 4,  stops: [[0, "rgba(255,255,255,0.94)"], [0.52, "rgba(255,244,225,0.52)"], [1, "rgba(255,175,90,0)"]] },
          ];

      for (const env of envelopes) {
        const L = plumeLen * env.len * (1.0 + flick);
        const grad = ctx.createLinearGradient(xExit - 4, 0, xExit + L, 0);
        for (const [pos, col] of env.stops) grad.addColorStop(pos, col);
        ctx.shadowColor = isH2 ? "rgba(100,190,255,0.55)" : "rgba(255,155,75,0.48)";
        ctx.shadowBlur = env.blur;

        ctx.beginPath();
        const N = 26;
        for (let i = 0; i <= N; i++) {
          const u = i / N;
          const px = xExit - 2 + u * (L + 2);
          const taper = Math.pow(1 - u, 0.78);
          const shim = 1.0 + 0.022 * Math.sin(u * 10.0 - t * 24.0) * u;
          const ry = rExit * (env.r1 + (env.r0 - env.r1) * taper) * shim;
          if (i === 0) ctx.moveTo(px, -ry);
          else ctx.lineTo(px, -ry);
        }
        for (let i = N; i >= 0; i--) {
          const u = i / N;
          const px = xExit - 2 + u * (L + 2);
          const taper = Math.pow(1 - u, 0.78);
          const shim = 1.0 + 0.022 * Math.sin(u * 10.0 - t * 24.0 + 0.4) * u;
          const ry = rExit * (env.r1 + (env.r0 - env.r1) * taper) * shim;
          ctx.lineTo(px, ry);
        }
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }
      ctx.shadowBlur = 0;

      // Delicate continuous supersonic expansion filaments (like the crisp translucent blue streaks in the reference photo)
      const streamOffsets = [-0.66, -0.44, -0.22, 0.0, 0.22, 0.44, 0.66];
      for (let s = 0; s < streamOffsets.length; s++) {
        const eta = streamOffsets[s];
        const L = plumeLen * (0.64 - Math.abs(eta) * 0.24) * (1.0 + 0.03 * Math.sin(t * 31 + s * 1.9));
        const gLine = ctx.createLinearGradient(xExit, 0, xExit + L, 0);
        if (isH2) {
          gLine.addColorStop(0, "rgba(195, 240, 255, 0.55)");
          gLine.addColorStop(0.5, "rgba(120, 185, 255, 0.22)");
          gLine.addColorStop(1, "rgba(80, 110, 255, 0)");
        } else {
          gLine.addColorStop(0, "rgba(165, 236, 255, 0.58)");
          gLine.addColorStop(0.42, "rgba(255, 224, 178, 0.30)");
          gLine.addColorStop(1, "rgba(255, 120, 30, 0)");
        }
        ctx.strokeStyle = gLine;
        ctx.lineWidth = Math.max(1.2, (1.0 - Math.abs(eta) * 0.55) * 2.6);
        ctx.beginPath();
        for (let j = 0; j <= 16; j++) {
          const u = j / 16;
          const px = xExit + u * L;
          const sway = Math.sin(u * 8.0 - t * 28.0 + s * 1.3) * (1.5 * u);
          const py = eta * rExit * (1.0 - 0.62 * Math.pow(u, 0.9)) + sway;
          if (j === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      // Luminous bright blue-white exit shock-free glow disc right inside the nozzle lip
      const lipGlow = ctx.createRadialGradient(xExit, 0, 2, xExit, 0, rExit * 1.25);
      lipGlow.addColorStop(0, isH2 ? "rgba(215,244,255,0.85)" : "rgba(195,242,255,0.88)");
      lipGlow.addColorStop(0.45, isH2 ? "rgba(95,165,255,0.34)" : "rgba(75,180,255,0.36)");
      lipGlow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = lipGlow;
      ctx.beginPath();
      ctx.ellipse(xExit, 0, rExit * 0.42, rExit * 1.15, 0, 0, TAU);
      ctx.fill();

      ctx.restore();
    }

    drawRealisticHardware(ctx, data, scale, t, isH2, pcNorm) {
      const xv = data.x_v;
      const rv = data.r_v;
      const n = xv.length;
      const xIn = xv[0] * scale;
      const xExit = xv[n - 1] * scale;
      const rIn = rv[0] * scale;
      const rExit = rv[n - 1] * scale;

      // Find throat index
      let iThroat = 0;
      let rMin = Infinity;
      for (let i = 0; i < n; i++) {
        if (rv[i] < rMin) { rMin = rv[i]; iThroat = i; }
      }
      const xTh = xv[iThroat] * scale;
      const rTh = rv[iThroat] * scale;
      const wallPad = Math.max(4.5, rTh * 0.22);

      // 1. Cylindrical Combustion Chamber Extension (upstream of converging inlet)
      const chLen = (xExit - xIn) * 0.24;
      const chX0 = xIn - chLen;
      const chR = rIn + wallPad * 1.15;

      // Build complete outer silhouette path (injector dome -> chamber -> converging -> throat -> Rao bell)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(chX0 + 10, -chR);
      ctx.lineTo(xIn, -chR);
      for (let i = 0; i < n; i++) {
        ctx.lineTo(xv[i] * scale, -(rv[i] * scale + wallPad));
      }
      for (let i = n - 1; i >= 0; i--) {
        ctx.lineTo(xv[i] * scale, rv[i] * scale + wallPad);
      }
      ctx.lineTo(chX0 + 10, chR);
      ctx.quadraticCurveTo(chX0, chR, chX0, chR - 10);
      ctx.lineTo(chX0, -(chR - 10));
      ctx.quadraticCurveTo(chX0, -chR, chX0 + 10, -chR);
      ctx.closePath();

      // Base 3D cylindrical brushed titanium/inconel shading across diameter (crisp rim separation from #000)
      const metalGrad = ctx.createLinearGradient(0, -rExit - wallPad, 0, rExit + wallPad);
      metalGrad.addColorStop(0.00, "#1c2333");
      metalGrad.addColorStop(0.16, "#435068");
      metalGrad.addColorStop(0.30, "#b4c4dc"); // crisp metallic specular ridge
      metalGrad.addColorStop(0.44, "#56657d");
      metalGrad.addColorStop(0.65, "#232a3b");
      metalGrad.addColorStop(0.86, "#141926");
      metalGrad.addColorStop(1.00, "#2b364a"); // subtle rim bounce
      ctx.fillStyle = metalGrad;
      ctx.fill();

      // Clip inside silhouette to paint heat-oxidized iridescent rainbow annealing band & chamber details!
      ctx.save();
      ctx.clip();

      // Iridescent heat-tinted rainbow oxidation across the supersonic bell (evoking the attached image!)
      const oxGrad = ctx.createLinearGradient(xTh, 0, xExit, 0);
      oxGrad.addColorStop(0.00, "rgba(180, 122, 62, 0.22)");
      oxGrad.addColorStop(0.24, "rgba(235, 152, 64, 0.34)"); // warm bronze-gold
      oxGrad.addColorStop(0.44, "rgba(186, 68, 168, 0.32)"); // heat-blued magenta
      oxGrad.addColorStop(0.62, "rgba(48, 124, 245, 0.36)"); // cobalt oxide blue
      oxGrad.addColorStop(0.80, "rgba(38, 178, 210, 0.16)"); // faint cyan sheen
      oxGrad.addColorStop(1.00, "rgba(255, 160, 90, 0.26)"); // hot exit lip bounce
      ctx.fillStyle = oxGrad;
      ctx.fillRect(xTh - 10, -rExit - wallPad - 4, (xExit - xTh) + 18, (rExit + wallPad + 4) * 2);

      // Subtle dark brushed metallic specular shading
      const specGrad = ctx.createLinearGradient(0, -rExit, 0, rExit);
      specGrad.addColorStop(0.0, "rgba(0,0,0,0.42)");
      specGrad.addColorStop(0.28, "rgba(255,255,255,0.22)");
      specGrad.addColorStop(0.36, "rgba(255,255,255,0.04)");
      specGrad.addColorStop(0.75, "rgba(0,0,0,0.48)");
      specGrad.addColorStop(1.0, "rgba(120,175,255,0.14)");
      ctx.fillStyle = specGrad;
      ctx.fillRect(chX0, -rExit - wallPad - 4, (xExit - chX0) + 12, (rExit + wallPad + 4) * 2);

      // Subtle glowing plasma viewport window in the combustion chamber (homage to the reference photo!)
      const winX = chX0 + chLen * 0.26;
      const winW = chLen * 0.46;
      const winH = chR * 0.56;
      const winGrad = ctx.createRadialGradient(winX + winW * 0.5, -chR * 0.18, 2, winX + winW * 0.5, -chR * 0.18, winW * 0.72);
      winGrad.addColorStop(0.0, isH2 ? "rgba(225, 248, 255, 0.92)" : "rgba(210, 244, 255, 0.88)");
      winGrad.addColorStop(0.45, isH2 ? "rgba(95, 165, 255, 0.55)" : "rgba(90, 178, 255, 0.50)");
      winGrad.addColorStop(1.0, "rgba(10, 16, 30, 0.85)");
      ctx.fillStyle = "#060911";
      ctx.beginPath();
      ctx.roundRect(winX, -chR * 0.46, winW, winH, 5);
      ctx.fill();
      ctx.fillStyle = winGrad;
      ctx.beginPath();
      ctx.roundRect(winX + 2, -chR * 0.46 + 2, winW - 4, winH - 4, 4);
      ctx.fill();
      ctx.strokeStyle = "rgba(148, 175, 210, 0.45)";
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Machined coolant manifold stiffening bands strictly bounded to local bell radius
      for (const bf of [0.22, 0.52, 0.80]) {
        const bxPhys = xv[iThroat] + (xv[n - 1] - xv[iThroat]) * bf;
        let brLocal = rExit;
        for (let k = iThroat; k < n; k++) {
          if (xv[k] >= bxPhys) { brLocal = rv[k] * scale + wallPad - 1; break; }
        }
        const bx = bxPhys * scale;
        ctx.strokeStyle = "rgba(8, 12, 22, 0.44)";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(bx, -brLocal);
        ctx.lineTo(bx, brLocal);
        ctx.stroke();
        ctx.strokeStyle = "rgba(210, 228, 255, 0.14)";
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.moveTo(bx + 1.4, -brLocal);
        ctx.lineTo(bx + 1.4, brLocal);
        ctx.stroke();
      }

      // Thermal glow tint along throat when peak wall temperature runs hot (> 950 K)
      const hotFactor = clamp01((data.summary.Tw_max_K - 900) / 520);
      if (hotFactor > 0.02) {
        const hotGlow = ctx.createRadialGradient(xTh, 0, 4, xTh, 0, rTh * 2.6);
        hotGlow.addColorStop(0, `rgba(255, 88, 30, ${(0.48 * hotFactor).toFixed(3)})`);
        hotGlow.addColorStop(0.55, `rgba(255, 42, 68, ${(0.22 * hotFactor).toFixed(3)})`);
        hotGlow.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = hotGlow;
        ctx.fillRect(xTh - rTh * 3, -rExit, rTh * 6, rExit * 2);
      }

      ctx.restore(); // end clip

      // Crisp specular outer contour stroke
      ctx.strokeStyle = "rgba(186, 208, 240, 0.34)";
      ctx.lineWidth = 1.3;
      ctx.stroke();

      // Machined Throat Flange Collar
      const colW = Math.max(8, (xExit - xIn) * 0.032);
      const colR = rTh + wallPad + 5;
      const colGrad = ctx.createLinearGradient(0, -colR, 0, colR);
      colGrad.addColorStop(0, "#151a26");
      colGrad.addColorStop(0.30, "#9ab0cc");
      colGrad.addColorStop(0.65, "#242c3e");
      colGrad.addColorStop(1, "#0d111a");
      ctx.fillStyle = colGrad;
      ctx.beginPath();
      ctx.roundRect(xTh - colW * 0.5, -colR, colW, colR * 2, 3);
      ctx.fill();
      ctx.strokeStyle = "rgba(210, 228, 255, 0.32)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Glowing Incandescent Nozzle Exit Rim
      ctx.strokeStyle = isH2 ? "rgba(165, 228, 255, 0.85)" : "rgba(255, 214, 152, 0.85)";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(xExit, -(rExit + wallPad * 0.85));
      ctx.lineTo(xExit, rExit + wallPad * 0.85);
      ctx.stroke();

      ctx.restore();
    }

    drawThermalXRay(ctx, data, scale, t) {
      const xv = data.x_v;
      const rv = data.r_v;
      const nxv = data.nx_v;
      const nrv = data.nr_v;
      const offMm = data.offsets_2d_mm;
      const grid = data.wall_grid;
      const gasT = data.gas_T_K;
      const coolT = data.T_cool_K;
      const nLiner = data.n_liner;
      const nk = grid[0].length;
      const nx = grid.length;

      // Downsample cleanly to ~56 axial segments for silky 120 FPS rendering
      const N_SEG = Math.min(56, nx);
      const idxV = [];
      for (let i = 0; i <= N_SEG; i++) {
        idxV.push(Math.round((i / N_SEG) * (xv.length - 1)));
      }
      const cellIdx = [];
      for (let i = 0; i < N_SEG; i++) {
        cellIdx.push(Math.min(nx - 1, Math.floor((idxV[i] + idxV[i + 1]) * 0.5)));
      }

      // Compute ranges for each thermal colormap
      let tgMin = Infinity, tgMax = -Infinity;
      for (let i = 0; i < gasT.length; i++) {
        if (gasT[i] < tgMin) tgMin = gasT[i];
        if (gasT[i] > tgMax) tgMax = gasT[i];
      }
      let tlMin = Infinity, tlMax = -Infinity;
      let tjMin = Infinity, tjMax = -Infinity;
      let tcMin = Infinity, tcMax = -Infinity;
      for (let i = 0; i < nx; i++) {
        if (coolT[i] < tcMin) tcMin = coolT[i];
        if (coolT[i] > tcMax) tcMax = coolT[i];
        for (let k = 0; k < nLiner; k++) {
          const v = grid[i][k];
          if (v < tlMin) tlMin = v;
          if (v > tlMax) tlMax = v;
        }
        for (let k = nLiner + 1; k < nk; k++) {
          const v = grid[i][k];
          if (v < tjMin) tjMin = v;
          if (v > tjMax) tjMax = v;
        }
      }

      // 1. Hot Gas Internal Thermal Core Colormap
      for (let i = 0; i < N_SEG; i++) {
        const x0 = xv[idxV[i]] * scale;
        const x1 = xv[idxV[i + 1]] * scale;
        const r0 = rv[idxV[i]] * scale;
        const r1 = rv[idxV[i + 1]] * scale;
        const tn = (gasT[cellIdx[i]] - tgMin) / Math.max(1, tgMax - tgMin);
        const wave = 0.025 * Math.sin(i * 0.45 - t * 14.0);
        const colOuter = sampleStops(GAS_STOPS, tn * 0.85 + wave);
        const colCore = sampleStops(GAS_STOPS, tn + 0.16 + wave);

        ctx.fillStyle = colOuter;
        ctx.beginPath();
        ctx.moveTo(x0, -r0); ctx.lineTo(x1, -r1); ctx.lineTo(x1, r1); ctx.lineTo(x0, r0);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = colCore;
        ctx.beginPath();
        ctx.moveTo(x0, -r0 * 0.56); ctx.lineTo(x1, -r1 * 0.56); ctx.lineTo(x1, r1 * 0.56); ctx.lineTo(x0, r0 * 0.56);
        ctx.closePath();
        ctx.fill();
      }

      // Precompute scaled layer vertex coordinates (x, r) for both +/- axisymmetric halves
      const layerX = [];
      const layerR = [];
      for (let j = 0; j <= N_SEG; j++) {
        const vi = idxV[j];
        const rowX = [];
        const rowR = [];
        for (let k = 0; k <= nk; k++) {
          const offM = (offMm[vi][k] * 1e-3) * XRAY_WALL_SCALE;
          rowX.push((xv[vi] + nxv[vi] * offM) * scale);
          rowR.push((rv[vi] + nrv[vi] * offM) * scale);
        }
        layerX.push(rowX);
        layerR.push(rowR);
      }

      // 2. Fixed-Scale 3-Layer Wall Thermal Cutaway (Narloy-Z | Coolant | Inconel)
      const isBoil = Boolean(data.summary && data.summary.boilout);
      for (const sign of [-1, 1]) {
        for (let k = 0; k < nk; k++) {
          const isLiner = k < nLiner;
          const isCool = k === nLiner;
          for (let i = 0; i < N_SEG; i++) {
            const val = grid[cellIdx[i]][k];
            let col;
            if (isLiner) {
              col = sampleStops(LINER_STOPS, (val - tlMin) / Math.max(1, tlMax - tlMin));
            } else if (isCool) {
              if (isBoil) {
                const boilPulse = 0.5 + 0.5 * Math.sin(i * 1.15 - t * 22.0);
                col = boilPulse > 0.55 ? "rgba(255, 66, 98, 0.92)" : "rgba(255, 175, 42, 0.88)";
              } else {
                const cn = (val - tcMin) / Math.max(1, tcMax - tcMin);
                col = sampleStops(COOLANT_STOPS, cn + 0.05 * Math.sin(i * 0.5 + t * 8.0));
              }
            } else {
              col = sampleStops(JACKET_STOPS, (val - tjMin) / Math.max(1, tjMax - tjMin));
            }

            ctx.fillStyle = col;
            ctx.beginPath();
            ctx.moveTo(layerX[i][k], sign * layerR[i][k]);
            ctx.lineTo(layerX[i + 1][k], sign * layerR[i + 1][k]);
            ctx.lineTo(layerX[i + 1][k + 1], sign * layerR[i + 1][k + 1]);
            ctx.lineTo(layerX[i][k + 1], sign * layerR[i][k + 1]);
            ctx.closePath();
            ctx.fill();
          }
        }

        // Crisp Tron section boundaries
        const edges = [
          { k: 0, col: "#fff4cc", lw: 1.8 },
          { k: nLiner, col: "rgba(255,255,255,0.85)", lw: 1.2 },
          { k: nLiner + 1, col: "#00f0ff", lw: 1.3 },
          { k: nk, col: "#c084fc", lw: 1.6 },
        ];
        for (const e of edges) {
          ctx.strokeStyle = e.col;
          ctx.lineWidth = e.lw;
          ctx.beginPath();
          for (let j = 0; j <= N_SEG; j++) {
            const px = layerX[j][e.k];
            const py = sign * layerR[j][e.k];
            if (j === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }

        // Animated counter-flow luminous cryo coolant streaks inside the coolant channel (Exit -> Chamber)
        ctx.save();
        ctx.strokeStyle = "rgba(220, 254, 255, 0.92)";
        ctx.lineWidth = 2.0;
        ctx.lineCap = "round";
        for (let st = 0; st < 3; st++) {
          const head = 1.0 - ((t * 0.36 + st / 3.0) % 1.0);
          const tail = head + 0.13;
          ctx.beginPath();
          let started = false;
          for (let j = 0; j <= N_SEG; j++) {
            const u = j / N_SEG;
            const inside = tail <= 1.0 ? (u >= head && u <= tail) : (u >= head || u <= tail - 1.0);
            if (inside) {
              const mx = 0.5 * (layerX[j][nLiner] + layerX[j][nLiner + 1]);
              const mr = 0.5 * (layerR[j][nLiner] + layerR[j][nLiner + 1]);
              if (!started) { ctx.moveTo(mx, sign * mr); started = true; }
              else ctx.lineTo(mx, sign * mr);
            } else if (started) {
              ctx.stroke();
              ctx.beginPath();
              started = false;
            }
          }
          if (started) ctx.stroke();
        }
        ctx.restore();
      }

      // Pulsing Peak Wall Temperature Hotspot Marker on Gas Wall
      const iHot = data.summary.Tw_max_idx;
      const xHot = data.x_m[iHot] * scale;
      let rHot = rv[0] * scale;
      for (let i = 0; i < xv.length - 1; i++) {
        if (xv[i + 1] >= data.x_m[iHot]) {
          rHot = rv[i] * scale;
          break;
        }
      }
      const hotCol = data.summary.Tw_max_K > 1358 ? "#ff2e63" : data.summary.Tw_max_K > 950 ? "#ffbe0b" : "#10ffb0";
      const pr = 6 + 4 * (0.5 + 0.5 * Math.sin(t * 6.5));
      ctx.strokeStyle = hotCol;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(xHot, rHot, pr, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(xHot, rHot, 3, 0, TAU);
      ctx.fill();
    }

    // Live Blueprint Structural Geometry Cutaway for Blind Rescue Tuning (zero thermal spoilers!)
    drawBlindBlueprintCutaway(ctx, data, params, scale, t) {
      const xv = data.x_v;
      const rv = data.r_v;
      const nxv = data.nx_v;
      const nrv = data.nr_v;
      const N_SEG = Math.min(56, xv.length - 1);
      const idxV = [];
      for (let i = 0; i <= N_SEG; i++) {
        idxV.push(Math.round((i / N_SEG) * (xv.length - 1)));
      }

      const linerM = (params.liner_mm || 2.4) * 1e-3;
      const inconelM = 2.0e-3;
      const gapAt = (x) => {
        if (params.gap_mode === "pinch") {
          const tg = (params.throat_gap_mm || 3.0) * 1e-3;
          const bg = (params.bell_gap_mm || 8.0) * 1e-3;
          return bg - (bg - tg) * Math.exp(-Math.pow(x / 0.25, 2));
        }
        return (params.uniform_gap_mm || 5.0) * 1e-3;
      };

      // Neutral Blueprint Core (no live temperature color!)
      ctx.save();
      for (let i = 0; i < N_SEG; i++) {
        const x0 = xv[idxV[i]] * scale;
        const x1 = xv[idxV[i + 1]] * scale;
        const r0 = rv[idxV[i]] * scale;
        const r1 = rv[idxV[i + 1]] * scale;
        ctx.fillStyle = "rgba(18, 32, 58, 0.55)";
        ctx.beginPath();
        ctx.moveTo(x0, -r0); ctx.lineTo(x1, -r1); ctx.lineTo(x1, r1); ctx.lineTo(x0, r0);
        ctx.closePath();
        ctx.fill();
      }

      // Compute 4 live structural boundary curves (Gas wall -> Liner -> Coolant -> Inconel)
      const bX = [[], [], [], []];
      const bR = [[], [], [], []];
      for (let j = 0; j <= N_SEG; j++) {
        const vi = idxV[j];
        const cg = gapAt(xv[vi]);
        const offs = [0, linerM, linerM + cg, linerM + cg + inconelM];
        for (let b = 0; b < 4; b++) {
          const om = offs[b] * XRAY_WALL_SCALE;
          bX[b].push((xv[vi] + nxv[vi] * om) * scale);
          bR[b].push((rv[vi] + nrv[vi] * om) * scale);
        }
      }

      const bands = [
        { b0: 0, b1: 1, fill: "rgba(255, 190, 11, 0.34)", stroke: "#ffbe0b" }, // Copper Liner
        { b0: 1, b1: 2, fill: "rgba(0, 240, 255, 0.26)", stroke: "#00f0ff" },  // Coolant Gap
        { b0: 2, b1: 3, fill: "rgba(168, 85, 247, 0.30)", stroke: "#c084fc" }, // Inconel Jacket
      ];

      for (const sign of [-1, 1]) {
        for (const band of bands) {
          ctx.fillStyle = band.fill;
          ctx.beginPath();
          for (let j = 0; j <= N_SEG; j++) {
            const px = bX[band.b0][j];
            const py = sign * bR[band.b0][j];
            if (j === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          for (let j = N_SEG; j >= 0; j--) {
            ctx.lineTo(bX[band.b1][j], sign * bR[band.b1][j]);
          }
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = band.stroke;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          for (let j = 0; j <= N_SEG; j++) {
            const px = bX[band.b1][j];
            const py = sign * bR[band.b1][j];
            if (j === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }

        // Inner gas-side blueprint contour line
        ctx.strokeStyle = "rgba(226, 232, 240, 0.78)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let j = 0; j <= N_SEG; j++) {
          const px = bX[0][j];
          const py = sign * bR[0][j];
          if (j === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        // Subtle animated blueprint scan pulse along the live coolant gap
        const scanU = (t * 0.28) % 1.0;
        const sj = Math.min(N_SEG, Math.floor(scanU * N_SEG));
        const mx = 0.5 * (bX[1][sj] + bX[2][sj]);
        const mr = 0.5 * (bR[1][sj] + bR[2][sj]);
        ctx.fillStyle = "rgba(0, 240, 255, 0.85)";
        ctx.beginPath();
        ctx.arc(mx, sign * mr, 3.2, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    // Dramatic Visual Failure FX (Molten Throat Sparks, Boilout Steam, Liner Rupture Arcs, Pump Surge)
    drawFailureFX(ctx, data, scale, t) {
      const s = data.summary;
      if (!s) return;
      const xv = data.x_v;
      const rv = data.r_v;
      let iTh = 0, rMin = Infinity;
      for (let i = 0; i < rv.length; i++) {
        if (rv[i] < rMin) { rMin = rv[i]; iTh = i; }
      }
      const xTh = xv[iTh] * scale;
      const rTh = rv[iTh] * scale;
      const xExit = xv[xv.length - 1] * scale;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      // 1. Liner Melt (> 1358 K): White-hot molten breach flare + glowing ember streaks!
      if (s.Tw_max_K > 1358) {
        const pulse = 0.72 + 0.28 * Math.sin(t * 19.0);
        for (const sign of [-1, 1]) {
          const mg = ctx.createRadialGradient(xTh, sign * rTh, 2, xTh, sign * rTh, rTh * 1.45);
          mg.addColorStop(0.0, `rgba(255, 255, 240, ${(0.92 * pulse).toFixed(3)})`);
          mg.addColorStop(0.32, `rgba(255, 118, 24, ${(0.72 * pulse).toFixed(3)})`);
          mg.addColorStop(0.70, `rgba(255, 46, 99, ${(0.35 * pulse).toFixed(3)})`);
          mg.addColorStop(1.0, "rgba(0,0,0,0)");
          ctx.fillStyle = mg;
          ctx.beginPath();
          ctx.arc(xTh, sign * rTh, rTh * 1.45, 0, TAU);
          ctx.fill();
        }
        // Molten sparks ejecting downstream from the melting throat
        for (let i = 0; i < 16; i++) {
          const phase = (t * (1.1 + (i % 5) * 0.24) + i * 0.19) % 1.0;
          const sign = i % 2 === 0 ? 1 : -1;
          const sx = lerp(xTh, xExit + (xExit - xTh) * 0.45, phase);
          const sy = sign * (rTh * (0.85 + phase * 1.55) + Math.sin(phase * 14 + i) * 6);
          const alpha = (1.0 - phase) * 0.95;
          ctx.strokeStyle = `rgba(255, ${185 + (i % 4) * 18}, 90, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.moveTo(sx - 10, sy);
          ctx.lineTo(sx, sy);
          ctx.stroke();
        }
      }

      // 2. Coolant Boilout / Choking: Venting cyan-white vapor puffs & crimson pressure flashes
      if (s.boilout) {
        for (let i = 0; i < 10; i++) {
          const phase = (t * 1.45 + i * 0.1) % 1.0;
          const sign = i % 2 === 0 ? 1 : -1;
          const vx = xTh + Math.sin(i * 3.1) * rTh * 0.9 + phase * 18;
          const vy = sign * (rTh * 1.25 + phase * 34);
          const rad = 5 + phase * 16;
          const alpha = (1.0 - phase) * 0.46;
          ctx.fillStyle = `rgba(180, 245, 255, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(vx, vy, rad, 0, TAU);
          ctx.fill();
        }
      }

      // 3. Copper Liner Structural Rupture (> 100% load): Jagged crimson-white stress fracture arcs!
      if (s.liner_rupture) {
        const flash = 0.55 + 0.45 * Math.sin(t * 28.0);
        for (const sign of [-1, 1]) {
          ctx.strokeStyle = `rgba(255, 66, 110, ${flash.toFixed(3)})`;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          const cx0 = xTh - rTh * 0.85;
          const cx1 = xTh + rTh * 0.95;
          for (let k = 0; k <= 8; k++) {
            const u = k / 8;
            const px = lerp(cx0, cx1, u);
            const jag = (k % 2 === 0 ? -1 : 1) * (4.5 + 2.5 * Math.sin(t * 40 + k * 2.1));
            const py = sign * (rTh * 1.06) + jag;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.stroke();
        }
      }

      // 4. Turbopump Overload (> 600 bar): Violet-crimson hydraulic shock rings racing along bell
      if ((s.p_in_bar || 0) > 600) {
        for (let k = 0; k < 3; k++) {
          const u = 1.0 - ((t * 0.9 + k / 3) % 1.0);
          const idx = Math.min(xv.length - 1, Math.floor(u * (xv.length - 1)));
          const px = xv[idx] * scale;
          const pr = rv[idx] * scale * 1.18;
          ctx.strokeStyle = `rgba(232, 121, 249, ${(0.55 * (1 - Math.abs(u - 0.5))).toFixed(3)})`;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(px, -pr);
          ctx.lineTo(px, pr);
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    drawXRayHudOverlays(ctx, data, ox, oy, scale, alpha, isBlindPreview = false, liveParams = null) {
      ctx.save();
      ctx.globalAlpha = alpha;

      // Blind Rescue Live Geometry Preview Badge right above the 4-band legend
      if (isBlindPreview) {
        const bText = "◈ LIVE GEOMETRY PREVIEW · TELEMETRY REDACTED";
        ctx.font = "800 10px 'JetBrains Mono', monospace";
        const bw = ctx.measureText(bText).width + 22;
        const bx = ox - bw * 0.5;
        const by = this.h - 144;
        ctx.fillStyle = "rgba(6, 14, 28, 0.92)";
        ctx.strokeStyle = "#00f0ff";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, 22, 7);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#00f0ff";
        ctx.textAlign = "center";
        ctx.fillText(bText, ox, by + 14.5);
      }

      // Compact 4-Band Thermal Cutaway Legend neatly docked above the bottom navigation dock
      const lw = 340;
      const lh = 34;
      const lx = ox - lw * 0.5;
      const ly = this.h - 114;
      ctx.fillStyle = "rgba(6, 10, 20, 0.88)";
      ctx.strokeStyle = "rgba(0, 240, 255, 0.34)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(lx, ly, lw, lh, 10);
      ctx.fill();
      ctx.stroke();

      const bands = [
        { label: "HOT GAS", c0: "#4176ff", c1: "#ffd678" },
        { label: "COPPER", c0: "#911c56", c1: "#fff8c6" },
        { label: "COOLANT", c0: "#0058c8", c1: "#8cfcff" },
        { label: "INCONEL", c0: "#1a1e48", c1: "#a855f7" },
      ];
      const segW = (lw - 20) / 4;
      ctx.font = "700 9px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      for (let i = 0; i < bands.length; i++) {
        const bx = lx + 10 + i * segW;
        const g = ctx.createLinearGradient(bx + 4, 0, bx + segW - 4, 0);
        g.addColorStop(0, bands[i].c0);
        g.addColorStop(1, bands[i].c1);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(bx + 4, ly + 7, segW - 8, 7, 3);
        ctx.fill();
        ctx.fillStyle = "#cbd5e1";
        ctx.fillText(bands[i].label, bx + segW * 0.5, ly + 26);
      }

      // Interactive Hover Crosshair Probe in Vertical X-Ray / Blueprint Preview Mode
      if (this.hoverClient) {
        const { x: mx, y: my } = this.hoverClient;
        const xLo = data.x_v[0];
        const xHi = data.x_v[data.x_v.length - 1];
        const xPhys = (my - oy) / Math.max(1e-3, scale);
        if (xPhys >= xLo && xPhys <= xHi && Math.abs(mx - ox) < 220) {
          let best = 0, bestD = Infinity;
          for (let i = 0; i < data.x_m.length; i++) {
            const d = Math.abs(data.x_m[i] - xPhys);
            if (d < bestD) { bestD = d; best = i; }
          }
          ctx.strokeStyle = "rgba(0, 240, 255, 0.55)";
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(ox - 165, my);
          ctx.lineTo(ox + 165, my);
          ctx.stroke();
          ctx.setLineDash([]);

          let text;
          if (isBlindPreview && liveParams) {
            const xVal = data.x_m[best];
            const gMm = liveParams.gap_mode === "pinch"
              ? liveParams.bell_gap_mm - (liveParams.bell_gap_mm - liveParams.throat_gap_mm) * Math.exp(-Math.pow(xVal / 0.25, 2))
              : liveParams.uniform_gap_mm;
            text = `Pos ${xVal.toFixed(2)} m · Liner ${liveParams.liner_mm.toFixed(1)} mm · Gap ${gMm.toFixed(1)} mm · TELEMETRY REDACTED`;
          } else {
            text = `Pos ${data.x_m[best].toFixed(2)} m · Mach ${data.mach[best].toFixed(2)} · Wall ${Math.round(data.Tw_gas_K[best])} K · Coolant ${Math.round(data.T_cool_K[best])} K · Gap ${data.coolant_gap_mm[best].toFixed(1)} mm`;
          }
          ctx.font = "700 11px 'JetBrains Mono', monospace";
          const tw = ctx.measureText(text).width + 24;
          const px = ox - tw * 0.5;
          const py = Math.max(106, my - 34);
          ctx.fillStyle = "rgba(6, 11, 22, 0.94)";
          ctx.strokeStyle = "#00f0ff";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.roundRect(px, py, tw, 26, 8);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = "#ffffff";
          ctx.textAlign = "center";
          ctx.fillText(text, ox, py + 17);
        }
      }

      ctx.restore();
    }
  }

  window.ThrusterRenderer = ThrusterRenderer;
})();
