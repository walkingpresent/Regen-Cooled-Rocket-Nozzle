/**
 * Nozzle Thermal Studio v4 — Release-Only Controls, Mission Cost Tradeoff,
 * Manual Turbopump Tightrope, Blind Rescues + Black-Box Graph Corridors
 */

(function () {
  const ARC_CIRC = 2 * Math.PI * 54;
  const ARC_SPAN = ARC_CIRC * 0.75;
  const STORAGE_KEY = "tron_nozzle_studio_v4";

  const StreamlitBridge = {
    ready() {
      window.parent.postMessage({ isStreamlitMessage: true, type: "streamlit:componentReady", apiVersion: 1 }, "*");
      this.setFrameHeight();
    },
    setFrameHeight() {
      window.parent.postMessage({ isStreamlitMessage: true, type: "streamlit:setFrameHeight", height: window.innerHeight || 860 }, "*");
    },
    setComponentValue(val) {
      window.parent.postMessage({ isStreamlitMessage: true, type: "streamlit:setComponentValue", value: val }, "*");
    },
  };

  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return { unlocked: false, completedMissions: {}, bestScore: 0, sfxEnabled: true };
  }
  function saveProgress(prog) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prog)); } catch (_) {}
  }

  // ============================================================================
  // Optional Zero-Asset Web Audio Synthesizer (Click, Chimes, Ignition, Alarms!)
  // ============================================================================
  const SoundEngine = (() => {
    let ctx = null;
    let enabled = true;

    function ensureCtx() {
      if (!enabled) return null;
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        try { ctx = new AC(); } catch (_) { return null; }
      }
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    function tone(freq, dur, type = "sine", vol = 0.06, endFreq = null, delay = 0) {
      const c = ensureCtx();
      if (!c) return;
      const t0 = c.currentTime + delay;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    function noiseBurst(dur = 0.7, vol = 0.08, cutoff = 520) {
      const c = ensureCtx();
      if (!c) return;
      const len = Math.max(1, Math.floor(c.sampleRate * dur));
      const buf = c.createBuffer(1, len, c.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        last = (last + 0.08 * (Math.random() * 2 - 1)) / 1.08;
        data[i] = last * 3.5;
      }
      const src = c.createBufferSource();
      src.buffer = buf;
      const flt = c.createBiquadFilter();
      flt.type = "lowpass";
      flt.frequency.setValueAtTime(cutoff, c.currentTime);
      flt.frequency.exponentialRampToValueAtTime(140, c.currentTime + dur);
      const gain = c.createGain();
      gain.gain.setValueAtTime(0.0001, c.currentTime);
      gain.gain.linearRampToValueAtTime(vol, c.currentTime + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + dur);
      src.connect(flt);
      flt.connect(gain);
      gain.connect(c.destination);
      src.start();
    }

    return {
      setEnabled(on) { enabled = Boolean(on); },
      isEnabled() { return enabled; },
      click() { tone(620, 0.055, "triangle", 0.04, 880); },
      powerUp() { tone(420, 0.16, "sine", 0.045, 680); },
      powerDown() { tone(300, 0.16, "triangle", 0.04, 190); },
      ignition() {
        noiseBurst(0.95, 0.11, 780);
        tone(95, 0.55, "sawtooth", 0.055, 48);
      },
      alarm() {
        tone(740, 0.14, "sawtooth", 0.055, 520, 0);
        tone(740, 0.16, "sawtooth", 0.055, 490, 0.18);
      },
      pass() {
        tone(523.25, 0.18, "triangle", 0.06, null, 0.00);
        tone(659.25, 0.18, "triangle", 0.06, null, 0.10);
        tone(783.99, 0.24, "triangle", 0.065, null, 0.20);
        tone(1046.5, 0.38, "sine", 0.07, null, 0.30);
      },
      fail() {
        tone(310, 0.24, "sawtooth", 0.055, 220, 0.00);
        tone(220, 0.36, "sawtooth", 0.06, 115, 0.22);
      },
    };
  })();

  // ============================================================================
  // In-Depth Hover Explanations for Every Input Scroller & Selector (Plain Text!)
  // ============================================================================
  const INPUT_TOOLTIPS = {
    fuel: {
      title: "PROPELLANT CHOICE",
      range: "METHANE / HYDROGEN",
      summary: "Chooses the cryogenic fuel that both burns in the chamber and flows through the nozzle walls as coolant before injection.",
      highHead: "HYDROGEN",
      highGood: "Top fuel efficiency (higher Specific Impulse) and exceptional deep cooling power.",
      highBad: "Six times less dense than Methane, requiring huge cryogenic tanks and 3–5× more pump power—roughly doubling mission cost.",
      lowHead: "METHANE",
      lowGood: "Dense, compact tanks, modest pump power, and dramatically lower flight cost.",
      lowBad: "Lower Specific Impulse and tighter thermal margin at extreme chamber pressures.",
      tip: "Pick Methane for cost-sensitive missions and dense boosters; pick Hydrogen when maximum fuel efficiency or deep cooling matters most.",
    },
    pc: {
      title: "CHAMBER PRESSURE",
      range: "40 – 200 BAR",
      summary: "Sets combustion pressure inside the rocket chamber. Higher pressure packs more mass flow through the throat for greater thrust, while raising heating intensity.",
      highHead: "HIGH PRESSURE (140 – 200 BAR)",
      highGood: "Delivers massive thrust and slightly stronger exhaust performance.",
      highBad: "Drives intense convective heating into the throat wall and forces the turbopump to work much harder.",
      lowHead: "LOW PRESSURE (40 – 70 BAR)",
      lowGood: "Easy on the turbopump, low pressure drop, and lower flight cost.",
      lowBad: "Weak thrust—and at very low throttle (40 bar), reduced fuel flow slows coolant down enough that wall cooling can actually weaken!",
      tip: "In Throttle Gauntlets, your cooling geometry must survive both deep throttle (low coolant flow) and full thrust (peak heat and pump load).",
    },
    liner: {
      title: "COPPER LINER THICKNESS",
      range: "1.0 – 5.0 MM",
      summary: "Thickness of the inner Narloy-Z copper alloy wall separating fiery exhaust gas from pressurized coolant behind it.",
      highHead: "THICK LINER (3.0 – 5.0 MM)",
      highGood: "Very low structural load—easily withstands high coolant-to-gas pressure without buckling.",
      highBad: "Acts like a thermal blanket: heat struggles to reach the coolant, driving inner wall temperature rapidly toward the 1358 K melt limit.",
      lowHead: "THIN LINER (1.0 – 1.4 MM)",
      lowGood: "Heat zips straight into the coolant, slashing peak wall temperature with zero extra pump load.",
      lowBad: "High structural pressure load! Below ~1.4 mm at high chamber pressure, the softened copper liner buckles and ruptures (> 100% load)!",
      tip: "Watch the LOAD % pill beside Copper Liner: aim for 1.5 – 2.2 mm to stay cool AND safely under 100% structural load.",
    },
    gap_mode: {
      title: "COOLANT CHANNEL PROFILE",
      range: "UNIFORM / THROAT PINCH",
      summary: "Controls whether the coolant passage keeps one constant height along the entire nozzle or narrows specifically around the hot throat.",
      highHead: "THROAT PINCH (TAPERED)",
      highGood: "Speeds coolant up at the high-heat throat while staying wider in the bell—essential for extreme pressures and multi-stage gauntlets.",
      highBad: "Substantially higher precision machining cost (+$0.36M) and heavier bell coolant volume than a compact uniform channel.",
      lowHead: "UNIFORM GAP (CONSTANT)",
      lowGood: "Much cheaper to fabricate and lighter jacket weight—competitive on budget-tight moderate-pressure missions!",
      lowBad: "At very high chamber pressures (160–200 bar), narrow enough to cool the throat chokes the entire 3-meter bell.",
      tip: "Use Throat Pinch for high-pressure gauntlets; consider Uniform Gap when saving Mission Cost on moderate-pressure flights.",
    },
    uniform_gap: {
      title: "UNIFORM CHANNEL GAP",
      range: "2.0 – 10.0 MM",
      summary: "Constant radial height of the coolant channel from the nozzle exit all the way back to the combustion chamber.",
      highHead: "WIDE GAP (7.0 – 10.0 MM)",
      highGood: "Very low friction, tiny pressure drop, and calm turbopump inlet pressure.",
      highBad: "Slow coolant fails to cool the throat AND adds heavy coolant jacket mass cost.",
      lowHead: "NARROW GAP (2.0 – 3.5 MM)",
      lowGood: "High-speed coolant strips heat off the throat rapidly with a lightweight jacket.",
      lowBad: "Friction climbs cubically across the full 3-meter nozzle, choking flow and spiking pump inlet pressure.",
      tip: "Around 4.2 – 5.5 mm is the budget sweet spot at moderate pressure; switch to Throat Pinch if you hit both heat and pump limits.",
    },
    throat_gap: {
      title: "THROAT PINCH GAP",
      range: "1.8 – 7.0 MM",
      summary: "Height of the coolant channel right at the narrowest, hottest part of the nozzle where exhaust heat flux peaks.",
      highHead: "WIDE THROAT GAP (4.8 – 7.0 MM)",
      highGood: "Very low friction and modest turbopump pressure.",
      highBad: "Coolant slows down right where heat flux is highest, letting the throat wall overheat past safe thermal limits.",
      lowHead: "TIGHT THROAT GAP (1.8 – 2.6 MM)",
      lowGood: "Accelerates coolant into a fast jet at the throat for aggressive local cooling.",
      lowBad: "Creates a severe hydraulic bottleneck that spikes pressure drop, pump power, and boilout risk at high throttle.",
      tip: "Sweet spot is typically 2.8 – 4.0 mm: fast enough to keep the throat below 900 K without choking the turbopump.",
    },
    bell_gap: {
      title: "BELL / EXIT GAP",
      range: "4.0 – 11.0 MM",
      summary: "Height of the coolant channel along the wide supersonic exit bell, balancing hydraulic friction against jacket dry mass and propellant holdup.",
      highHead: "OVERSIZED BELL GAP (9.5 – 11.0 MM)",
      highGood: "Lowest possible pressure drop and slightly lower pump inlet pressure.",
      highBad: "Giant bell coolant volume adds heavy structural jacket mass and cryo holdup cost (+$0.7M–$1.0M) and slows bell cooling!",
      lowHead: "NARROW BELL GAP (4.0 – 6.0 MM)",
      lowGood: "Compact, lightweight outer jacket with minimal mass cost.",
      lowBad: "Wastes heavy turbopump pressure pushing coolant through a long tight passage, driving up pressure drop and pump load.",
      tip: "True sweet spot is 6.5 – 9.0 mm: wide enough for calm pump pressure without paying a massive oversized-jacket weight penalty.",
    },
    manual_pin: {
      title: "MANUAL PUMP INLET PRESSURE",
      range: "120 – 480 BAR",
      summary: "Directly sets the pressure delivered by the turbopump into the cooling channels (automatic tracking is disabled in this mission).",
      highHead: "HIGH INLET PRESSURE (310 – 480 BAR)",
      highGood: "Huge safety margin against boiling and hot-gas backflow.",
      highBad: "Violates pump structural ceilings, burns heavy turbopump shaft power, and blows the mission cost budget.",
      lowHead: "LOW INLET PRESSURE (120 – 230 BAR)",
      lowGood: "Saves pump power and reduces flight cost if coolant stays liquid.",
      lowBad: "If pressure drops below the critical threshold or chamber gas pressure, coolant flashes to vapor (boilout/choking) and cooling collapses!",
      tip: "Watch the Safe Corridor on the Coolant graph: stay cleanly above the yellow floor while keeping below the red pump limit.",
    },
  };

  // ============================================================================
  // 5 Interactive Hands-On Tutorial Lessons (High/Low Tradeoffs + Strict Locks!)
  // ============================================================================
  const TUTORIAL_LESSONS = [
    {
      id: "pc",
      title: "Chamber Pressure: Engine Power vs. Heat",
      desc: "Chamber pressure controls how hard the rocket burns. Raising it pushes more hot gas through the throat—driving thrust upward, but sharply increasing throat heating and pump workload.",
      highCard: {
        head: "▲ HIGH PRESSURE",
        range: "140 – 200 bar",
        good: "Huge thrust and strong exhaust efficiency.",
        bad: "Intense throat heating and heavy turbopump demand.",
      },
      lowCard: {
        head: "▼ LOW PRESSURE",
        range: "40 – 70 bar",
        good: "Low pump pressure, lower flight cost, gentle mechanical load.",
        bad: "Weak thrust—and at deep throttle (40 bar), slower coolant flow can actually weaken cooling!",
      },
      sweetSpot: "Raise pressure when you need heavy lift, then tune your liner and coolant channel so peak wall temperature stays safely below 950 K.",
      dockedHint: "<b class='hi'>HIGH:</b> More thrust, hotter walls &amp; heavier pump &nbsp;·&nbsp; <b class='lo'>LOW:</b> Gentle pump &amp; lower cost, weak thrust",
      callout: "Try BOTH extremes: drag Chamber Pressure high (150+ bar), then drop it low (60 bar or less) and watch Thrust and Wall Temp swing.",
      allowed: ["pc"],
      allowModeToggle: false,
      tasks: [
        { label: "Try High ≥ 150 bar", check: (p) => p.pc_bar >= 150 },
        { label: "Try Low ≤ 60 bar", check: (p) => p.pc_bar <= 60 },
      ],
    },
    {
      id: "liner",
      title: "Copper Liner Thickness: Heat Flow vs. Structural Strength",
      desc: "Heat conducts through the copper liner before reaching the coolant, while pressurized coolant pushes inward on that same wall. Too thick overheats; too thin buckles and ruptures!",
      highCard: {
        head: "▲ THICK LINER",
        range: "3.0 – 5.0 mm",
        good: "Very low structural load—resists pressure buckling and erosion with ease.",
        bad: "Acts like an insulating blanket—trapping heat on the inner wall until it nears the 1358 K melt limit.",
      },
      lowCard: {
        head: "▼ THIN LINER",
        range: "1.0 – 1.4 mm",
        good: "Heat transfers rapidly into the coolant, slashing peak wall temperature with zero extra pump load.",
        bad: "Drives structural LOAD past 100% at high pressure—causing copper liner buckling and rupture!",
      },
      sweetSpot: "Watch the LOAD % pill beside Copper Liner: aim for 1.5 – 2.2 mm to stay cool AND structurally intact.",
      dockedHint: "<b class='hi'>THICK:</b> Low stress, traps heat &amp; spikes Wall Temp &nbsp;·&nbsp; <b class='lo'>THIN:</b> Fast cooling, risks structural rupture (&gt; 100% load)",
      callout: "Feel both sides: slide Copper Liner thick (4.0+ mm) to see Wall Temp spike, then thin (1.8 mm or less) to watch cooling improve and LOAD % climb!",
      allowed: ["liner"],
      allowModeToggle: false,
      tasks: [
        { label: "Try Thick ≥ 4.0 mm", check: (p) => p.liner_mm >= 3.95 },
        { label: "Try Thin ≤ 1.8 mm", check: (p) => p.liner_mm <= 1.85 },
      ],
    },
    {
      id: "uniform",
      title: "Uniform Channel Gap: Cooling vs. Pump Choking",
      desc: "A Uniform Gap keeps the same coolant channel height from exit to chamber. Changing this single gap creates a dramatic seesaw between wall temperature and turbopump pressure.",
      highCard: {
        head: "▲ WIDE GAP",
        range: "7.0 – 10.0 mm",
        good: "Effortless flow with tiny pressure drop and low turbopump load.",
        bad: "Slow coolant cannot scrub heat away from the throat, causing dangerous overheating.",
      },
      lowCard: {
        head: "▼ NARROW GAP",
        range: "2.0 – 3.5 mm",
        good: "Fast-moving coolant cools the throat aggressively.",
        bad: "Friction explodes cubically across the full 3-meter nozzle, choking flow and spiking Pump Inlet and Cost.",
      },
      sweetSpot: "Uniform channels always force a harsh compromise—either the throat runs hot or the turbopump overloads.",
      dockedHint: "<b class='hi'>WIDE:</b> Easy pump flow, hot throat &nbsp;·&nbsp; <b class='lo'>NARROW:</b> Cool throat, huge pressure drop &amp; pump overload",
      callout: "Select UNIFORM GAP, then test both a narrow gap (3.5 mm or less) and a wide gap (8.0+ mm) to compare Pump Inlet vs. Wall Temp.",
      allowed: ["gap"],
      allowModeToggle: false,
      tasks: [
        { label: "Uniform Narrow ≤ 3.5 mm", check: (p) => p.gap_mode === "uniform" && p.uniform_gap_mm <= 3.55 },
        { label: "Uniform Wide ≥ 8.0 mm", check: (p) => p.gap_mode === "uniform" && p.uniform_gap_mm >= 7.95 },
      ],
    },
    {
      id: "pinch",
      title: "Throat Pinch & Bell Exit Gap: Targeted Cooling",
      desc: "Throat Pinch separates the nozzle into two zones: a tight pinch right at the blistering throat, and a wide exit bell where exhaust gas has already cooled down.",
      highCard: {
        head: "THROAT PINCH GAP",
        range: "1.8 – 7.0 mm",
        good: "Sweet spot (2.8 – 4.0 mm) accelerates coolant right at the throat hotspot for strong cooling.",
        bad: "Too Low (< 2.5 mm) chokes the pump; Too High (> 4.8 mm) lets the throat overheat.",
      },
      lowCard: {
        head: "BELL / EXIT GAP",
        range: "4.0 – 11.0 mm",
        good: "Moderate-wide (6.5 – 9.0 mm) cuts pressure drop and pump load without adding huge weight.",
        bad: "Too Narrow (< 6.0 mm) spikes pump load; Too Wide (> 9.5 mm) adds heavy jacket mass cost and slows bell cooling!",
      },
      sweetSpot: "Combine a moderate Throat Pinch (2.8 – 3.8 mm) with a balanced Bell / Exit Gap (7.0 – 9.0 mm) for low Wall Temp, calm Pump Inlet, and lean Mission Cost.",
      dockedHint: "<b class='hi'>THROAT GAP:</b> Too low chokes, too high melts &nbsp;·&nbsp; <b class='lo'>BELL GAP:</b> Sweet spot 6.5–9.0 mm (too wide adds heavy jacket cost)",
      callout: "Switch to THROAT PINCH, tighten Throat Pinch Gap (≤ 3.4 mm) and balance Bell / Exit Gap (≥ 7.5 mm) to cool the throat cleanly.",
      allowed: ["gap"],
      allowModeToggle: false,
      tasks: [
        { label: "Throat Pinch ≤ 3.4 mm", check: (p) => p.gap_mode === "pinch" && p.throat_gap_mm <= 3.45 },
        { label: "Bell / Exit ≥ 7.5 mm", check: (p) => p.gap_mode === "pinch" && p.bell_gap_mm >= 7.45 },
      ],
    },
    {
      id: "eval",
      title: "Propellant Tradeoff, Pump Inlet & Flight Test",
      desc: "Your fuel choice reshapes both cooling and economics—and in Mission 05 you'll also control Pump Inlet manually (too low boils & chokes coolant; too high blows pump limits & budget).",
      highCard: {
        head: "HYDROGEN",
        range: "High Impulse · Deep Cool",
        good: "Highest Specific Impulse (fuel efficiency) and unmatched cooling capacity.",
        bad: "Six times less dense than Methane, driving massive tanks and 3–5× pump power—roughly doubling Mission Cost.",
      },
      lowCard: {
        head: "METHANE",
        range: "Dense · Low Cost",
        good: "Compact tanks, modest pump power, and far lower Mission Cost per flight.",
        bad: "Lower Specific Impulse and narrower cooling margin at extreme pressure.",
      },
      sweetSpot: "Tip: Hover your mouse over any input slider anytime for an in-depth physics guide. Switch to Hydrogen now, then enter Evaluation Mode!",
      dockedHint: "<b class='hi'>HYDROGEN:</b> Top impulse &amp; deep cooling, 2× cost &nbsp;·&nbsp; <b class='lo'>METHANE:</b> Low cost &amp; compact, tighter thermal margin",
      callout: "Select HYDROGEN to compare Mission Cost vs. Specific Impulse, then click INSPECTION MODE (bottom-right) to fire in Evaluation Mode.",
      allowed: ["fuel"],
      allowModeToggle: true,
      tasks: [
        { label: "Select HYDROGEN", check: (p) => p.fuel === "H2" },
        { label: "Enter EVALUATION MODE", check: (_p, _s, st) => st.evalMode },
      ],
    },
  ];

  // ============================================================================
  // 6 Hardcore Missions (Gauntlets, Blind Black-Box Rescues, Manual Pump, Score Attack)
  // ============================================================================
  const MISSIONS = [
    {
      id: "g1_ascent",
      category: "THROTTLE GAUNTLET",
      catClass: "gauntlet",
      difficulty: "HARD",
      type: "gauntlet",
      title: "01 · 4-Stage Orbital Ascent",
      desc: "Design ONE fixed cooling geometry to survive a 4-stage live firing sequence (50 → 110 → 160 → 200 bar). Click any stage chip below to preview that throttle level and inspect Ghost Markers on the charts!",
      stages: [50, 110, 160, 200],
      stageLabels: ["IGNITION", "CLIMB", "MAX-Q", "FULL THRUST"],
      startParams: { fuel: "CH4", pc_bar: 110, liner_mm: 2.8, gap_mode: "uniform", uniform_gap_mm: 5.5, throat_gap_mm: 4.0, bell_gap_mm: 8.0, manual_pin_bar: null },
      locks: ["pc"],
      limits: { maxTw: 930, maxPin: 475, maxDp: 70, minThrustPeak: 4.0, minMargin: 25 },
      ruleChips: ["4 STAGES: 50→200 BAR", "ALL WALL < 930 K", "ALL PUMP ≤ 475 BAR", "DROP < 70 BAR", "LINER INTACT"],
      ctaLabel: "IGNITE 4-STAGE GAUNTLET",
    },
    {
      id: "g2_extreme",
      category: "THROTTLE GAUNTLET",
      catClass: "gauntlet",
      difficulty: "NIGHTMARE",
      type: "gauntlet",
      title: "02 · Deep-Throttle Methane Extreme",
      desc: "Pure Methane reusable booster! Too wide overheats at 40 bar hover; too narrow blows Pump Inlet at 200 bar; too thin ruptures the Copper Liner. Click stage chips to preview Ghost Envelopes before firing!",
      stages: [40, 100, 150, 200],
      stageLabels: ["HOVER 40 BAR", "CRUISE", "ASCENT", "MAX 200 BAR"],
      startParams: { fuel: "CH4", pc_bar: 100, liner_mm: 2.6, gap_mode: "uniform", uniform_gap_mm: 5.0, throat_gap_mm: 4.2, bell_gap_mm: 8.0, manual_pin_bar: null },
      locks: ["fuel", "pc"],
      limits: { maxTw: 935, maxPin: 465, maxDp: 65, minThrustPeak: 4.5, minMargin: 25 },
      ruleChips: ["METHANE LOCKED", "40→200 BAR", "ALL WALL < 935 K", "PUMP ≤ 465 BAR", "DROP < 65 BAR", "LINER INTACT"],
      ctaLabel: "IGNITE EXTREME GAUNTLET",
    },
    {
      id: "r1_melt",
      category: "BLIND RESCUE",
      catClass: "rescue",
      difficulty: "HARD",
      type: "rescue",
      blind: true,
      blackBoxTab: "temps",
      title: "03 · Blind Thermal Runaway",
      desc: "TELEMETRY OFFLINE! A 170 bar Methane engine melted at 1587 K. Live gauges are redacted while you tune—inspect the frozen Black-Box trace in TEMPS & FLUX, watch your live Geometry Cutaway Preview, and commit ONE Final Evaluation!",
      alertText: "BLACK-BOX FAULT: 1587 K THROAT MELT · TELEMETRY REDACTED",
      startParams: { fuel: "CH4", pc_bar: 170, liner_mm: 4.8, gap_mode: "uniform", uniform_gap_mm: 9.5, throat_gap_mm: 3.4, bell_gap_mm: 8.5, manual_pin_bar: null },
      locks: ["fuel", "pc"],
      limits: { maxTw: 900, maxPin: 415, minMargin: 25 },
      checks: [
        { label: "Peak Wall Temp < 900 K", val: (_p, s) => `${Math.round(s.Tw_max_K)} K`, fn: (_p, s) => s.Tw_max_K < 900 },
        { label: "Pump Inlet ≤ 415 bar", val: (_p, s) => `${Math.round(s.p_in_bar)} bar`, fn: (_p, s) => s.p_in_bar <= 415 },
        { label: "Pressure Drop < 62 bar", val: (_p, s) => `${s.dp_bar.toFixed(1)} bar`, fn: (_p, s) => s.dp_bar < 62 },
        { label: "Copper Liner Structural Load ≤ 100%", val: (_p, s) => `${Math.round(s.liner_stress_pct || 0)}%`, fn: (_p, s) => !s.liner_rupture },
      ],
      ruleChips: ["BLIND GAUGES", "METHANE & 170 BAR LOCKED", "WALL < 900 K", "PUMP ≤ 415 BAR", "LINER INTACT"],
      ctaLabel: "COMMIT FINAL EVALUATION",
    },
    {
      id: "r2_cavitation",
      category: "BLIND RESCUE",
      catClass: "rescue",
      difficulty: "NIGHTMARE",
      type: "rescue",
      blind: true,
      blackBoxTab: "coolant",
      title: "04 · Blind Turbopump Crisis",
      desc: "TELEMETRY OFFLINE! A choked 2.2 mm channel spiked Pump Inlet to 1384 bar. Inspect the frozen Black-Box trace on the COOLANT tab, keep Copper Liner structurally intact (≥ 1.6 mm), and commit ONE Final Evaluation!",
      alertText: "BLACK-BOX FAULT: 1384 BAR PUMP SPIKE · LINER FLOOR ≥ 1.6 MM",
      startParams: { fuel: "CH4", pc_bar: 160, liner_mm: 2.0, gap_mode: "uniform", uniform_gap_mm: 2.2, throat_gap_mm: 3.8, bell_gap_mm: 9.0, manual_pin_bar: null },
      locks: ["fuel", "pc"],
      limits: { maxTw: 925, maxPin: 355, minMargin: 25 },
      checks: [
        { label: "Pump Inlet ≤ 355 bar", val: (_p, s) => `${Math.round(s.p_in_bar)} bar`, fn: (_p, s) => s.p_in_bar <= 355 },
        { label: "Peak Wall Temp < 925 K", val: (_p, s) => `${Math.round(s.Tw_max_K)} K`, fn: (_p, s) => s.Tw_max_K < 925 },
        { label: "Structural Liner ≥ 1.6 mm & Intact", val: (p, s) => `${p.liner_mm.toFixed(1)} mm (${Math.round(s.liner_stress_pct || 0)}%)`, fn: (p, s) => p.liner_mm >= 1.59 && !s.liner_rupture },
      ],
      ruleChips: ["BLIND GAUGES", "METHANE & 160 BAR LOCKED", "PUMP ≤ 355 BAR", "WALL < 925 K", "LINER ≥ 1.6 MM"],
      ctaLabel: "COMMIT FINAL EVALUATION",
    },
    {
      id: "m5_tightrope",
      category: "MANUAL PUMP",
      catClass: "tightrope",
      difficulty: "HARD",
      type: "tightrope",
      manualPin: true,
      title: "05 · Hydraulic Tightrope (Manual Pump)",
      desc: "AUTO-TURBOPUMP DISABLED! Control Pump Inlet manually: too low triggers supercritical boilout; too high blows the pump ceiling & $2.50M budget! Watch Bell Jacket Mass and the Coolant Safe Corridor.",
      startParams: { fuel: "CH4", pc_bar: 140, liner_mm: 2.2, gap_mode: "uniform", uniform_gap_mm: 4.5, throat_gap_mm: 3.6, bell_gap_mm: 7.5, manual_pin_bar: 220 },
      locks: ["pc"],
      limits: { maxTw: 895, maxPin: 295, minMargin: 30, maxCost: 2.50 },
      checks: [
        { label: "No Supercritical Boilout / Choking", val: (_p, s) => (s.boilout ? "BOILOUT!" : "SUPERCRITICAL"), fn: (_p, s) => !s.boilout },
        { label: "Min Pressure Margin ≥ +30 bar", val: (_p, s) => `${s.min_margin_bar >= 0 ? "+" : ""}${Math.round(s.min_margin_bar)} bar`, fn: (_p, s) => s.min_margin_bar >= 30 },
        { label: "Peak Wall Temp < 895 K", val: (_p, s) => `${Math.round(s.Tw_max_K)} K`, fn: (_p, s) => s.Tw_max_K < 895 },
        { label: "Manual Pump Inlet ≤ 295 bar", val: (_p, s) => `${Math.round(s.p_in_bar)} bar`, fn: (_p, s) => s.p_in_bar <= 295 },
        { label: "Mission Cost ≤ $2.50M", val: (_p, s) => `$${s.cost_M.toFixed(2)}M`, fn: (_p, s) => s.cost_M <= 2.50 },
        { label: "Copper Liner Structural Load ≤ 100%", val: (_p, s) => `${Math.round(s.liner_stress_pct || 0)}%`, fn: (_p, s) => !s.liner_rupture },
      ],
      ruleChips: ["MANUAL PUMP SLIDER", "NO BOILOUT", "MARGIN ≥ +30 BAR", "WALL < 895 K", "PUMP ≤ 295 BAR", "COST ≤ $2.50M"],
      ctaLabel: "COMMIT FINAL EVALUATION",
    },
    {
      id: "s1_score",
      category: "SCORE ATTACK",
      catClass: "score",
      difficulty: "ELITE",
      type: "score",
      title: "06 · Cost-Optimized Orbital Trial",
      desc: "Single-shot engineering showdown balancing Thrust & Impulse (300), Thermal Margin (250), Pump Efficiency (200), and Mission Cost (250). Avoid Liner Rupture and oversized Bell Jacket weight to hit S-Rank (≥ 840)!",
      startParams: { fuel: "CH4", pc_bar: 100, liner_mm: 2.4, gap_mode: "pinch", uniform_gap_mm: 5.0, throat_gap_mm: 2.8, bell_gap_mm: 7.5, manual_pin_bar: null },
      locks: [],
      limits: { maxTw: 950, maxPin: 450, minMargin: 25 },
      ruleChips: ["SINGLE-SHOT EVAL", "PASS ≥ 650 / 1000", "S-RANK ≥ 840", "METHANE vs HYDROGEN TRADEOFF"],
      ctaLabel: "COMMIT FINAL EVALUATION",
    },
  ];

  // ============================================================================
  // Application State
  // ============================================================================
  const progress = loadProgress();
  if (progress.sfxEnabled === undefined) progress.sfxEnabled = true;
  SoundEngine.setEnabled(progress.sfxEnabled);

  const state = {
    appMode: progress.unlocked ? "sandbox" : "tutorial",
    unlocked: Boolean(progress.unlocked),
    tutIndex: 0,
    tutCompletedStep: false,
    tutTaskDone: [false, false],
    tutCentered: true,
    isDraggingSlider: false,

    activeMissionId: "g1_ascent",
    misCentered: false,
    gameEvaluated: false,
    gauntletRunning: false,
    gauntletReqSeq: 0,
    lastHandledGauntletId: null,
    gauntletPreview: null,     // 4-stage pre-flight ghost envelopes for Gauntlets
    blackBoxData: null,        // Frozen pre-failure dataset for Blind Rescues (03 & 04)
    captureBlackBoxNext: false,
    pendingBlindEval: false,
    blindGeometryPreview: false,

    params: {
      fuel: "CH4",
      pc_bar: 100,
      liner_mm: 2.4,
      gap_mode: "pinch",
      uniform_gap_mm: 5.0,
      throat_gap_mm: 2.8,
      bell_gap_mm: 8.0,
      manual_pin_bar: null,
    },
    data: null,
    prevData: null,
    pinnedSummary: null,
    transStart: 0,
    transActive: false,

    tab: "thruster",
    hotgasMode: "pressure",
    coolantMode: "pressure",

    evalMode: false,
    evalBlend: 0.0,
    xrayBlend: 1.0,
    hasTopHud: !progress.unlocked,
    thermalShake: 0.0,
    solving: false,
    time: 0,
  };

  // DOM References
  const appEl = document.getElementById("app");
  const stageCanvas = document.getElementById("stage-canvas");
  const thermalVignette = document.getElementById("thermal-vignette");
  const thermalAlertBanner = document.getElementById("thermal-alert-banner");
  const thermalAlertText = document.getElementById("thermal-alert-text");

  const chartStage = document.getElementById("chart-stage");
  const chartCanvas = document.getElementById("chart-canvas");
  const chartSubchips = document.getElementById("chart-subchips");
  const btnSfxToggle = document.getElementById("btn-sfx-toggle");
  const sfxIcon = document.getElementById("sfx-icon");
  const sfxLabel = document.getElementById("sfx-label");
  const solvePill = document.getElementById("solve-pill");
  const solvePillText = document.getElementById("solve-pill-text");

  const btnModeMissions = document.getElementById("btn-mode-missions");
  const btnModeSandbox = document.getElementById("btn-mode-sandbox");
  const iconModeMissions = document.getElementById("icon-mode-missions");
  const iconModeSandbox = document.getElementById("icon-mode-sandbox");

  const briefingBackdrop = document.getElementById("briefing-backdrop");
  const tutorialHud = document.getElementById("tutorial-hud");
  const tutStepKicker = document.getElementById("tut-step-kicker");
  const tutDots = document.getElementById("tut-dots");
  const tutTitle = document.getElementById("tut-title");
  const tutDesc = document.getElementById("tut-desc");
  const tutTradeoffGrid = document.getElementById("tut-tradeoff-grid");
  const tutDockedHint = document.getElementById("tut-docked-hint");
  const tutCalloutText = document.getElementById("tut-callout-text");
  const tutObjectivesWrap = document.getElementById("tut-objectives-wrap");
  const btnTutConfirm = document.getElementById("btn-tut-confirm");
  const btnTutNext = document.getElementById("btn-tut-next");
  const btnTutSkip = document.getElementById("btn-tut-skip");

  const inputDashboard = document.getElementById("input-dashboard");
  const inputTooltip = document.getElementById("input-tooltip");

  const missionHud = document.getElementById("mission-hud");
  const misCategory = document.getElementById("mis-category");
  const misTitle = document.getElementById("mis-title");
  const misCounterPill = document.getElementById("mis-counter-pill");
  const misBriefingBody = document.getElementById("mis-briefing-body");
  const misDockedBody = document.getElementById("mis-docked-body");
  const misChecksRow = document.getElementById("mis-checks-row");
  const gauntletLiveStrip = document.getElementById("gauntlet-live-strip");

  const slPc = document.getElementById("sl-pc");
  const slLiner = document.getElementById("sl-liner");
  const slUniform = document.getElementById("sl-uniform");
  const slThroat = document.getElementById("sl-throat");
  const slBell = document.getElementById("sl-bell");
  const slMpin = document.getElementById("sl-mpin");
  const grpMpin = document.getElementById("grp-mpin");

  const valPc = document.getElementById("val-pc");
  const valLiner = document.getElementById("val-liner");
  const valUniform = document.getElementById("val-uniform");
  const valThroat = document.getElementById("val-throat");
  const valBell = document.getElementById("val-bell");
  const valMpin = document.getElementById("val-mpin");

  const uniformControls = document.getElementById("uniform-controls");
  const pinchControls = document.getElementById("pinch-controls");
  const gapSparkline = document.getElementById("gap-sparkline");
  const linerStressPill = document.getElementById("liner-stress-pill");
  const telemetryActions = document.querySelector(".telemetry-actions");
  const telemetryRedacted = document.getElementById("telemetry-redacted");

  const btnPin = document.getElementById("btn-pin");
  const btnPinLabel = document.getElementById("btn-pin-label");
  const btnModeToggle = document.getElementById("btn-mode-toggle");
  const btnModeLabel = document.getElementById("btn-mode-label");
  const btnGameEval = document.getElementById("btn-game-evaluate");
  const btnGameEvalLabel = document.getElementById("btn-game-eval-label");

  const evalStatusPill = document.getElementById("eval-status-pill");
  const evalSummaryText = document.getElementById("eval-summary-text");
  const evalDeltasRow = document.getElementById("eval-deltas-row");

  const missionModal = document.getElementById("mission-modal");
  const missionGrid = document.getElementById("mission-grid");

  const scoreModal = document.getElementById("score-modal");
  const smOutcomeBadge = document.getElementById("sm-outcome-badge");
  const smMissionName = document.getElementById("sm-mission-name");
  const smScoreNum = document.getElementById("sm-score-num");
  const smRankOrb = document.getElementById("sm-rank-orb");
  const smRankLetter = document.getElementById("sm-rank-letter");
  const smChecksList = document.getElementById("sm-checks-list");
  const smDiagnosis = document.getElementById("sm-diagnosis");

  const celebrateToast = document.getElementById("celebrate-toast");
  const celebrateBody = document.getElementById("celebrate-body");

  const thrusterRenderer = new window.ThrusterRenderer(stageCanvas);
  const chartsRenderer = new window.ChartsRenderer(chartCanvas);

  let celebrateTimer = null;
  function showToast(htmlText) {
    celebrateBody.innerHTML = htmlText;
    celebrateToast.classList.remove("hidden");
    if (celebrateTimer) clearTimeout(celebrateTimer);
    celebrateTimer = setTimeout(() => celebrateToast.classList.add("hidden"), 3600);
  }

  function isBlindTuningActive() {
    if (state.appMode !== "missions" || state.gameEvaluated) return false;
    const m = getActiveMission();
    return Boolean(m && m.blind);
  }

  // ============================================================================
  // Sparkline, Sliders, Control Access & Release-Only Solve Push
  // ============================================================================
  function drawSparkline() {
    const tg = state.params.throat_gap_mm;
    const bg = state.params.bell_gap_mm;
    const w = 260, h = 40;
    const yMax = Math.max(11.5, bg + 1.2);
    const pts = [];
    for (let i = 0; i <= 50; i++) {
      const u = i / 50;
      const x = -0.35 + u * 3.35;
      const g = bg - (bg - tg) * Math.exp(-Math.pow(x / 0.25, 2));
      pts.push(`${(8 + u * (w - 16)).toFixed(1)},${(h - 6 - (g / yMax) * (h - 14)).toFixed(1)}`);
    }
    const xt = 8 + (0.35 / 3.35) * (w - 16);
    gapSparkline.innerHTML = `
      <line x1="${xt.toFixed(1)}" y1="4" x2="${xt.toFixed(1)}" y2="${h - 4}" stroke="rgba(0,240,255,0.32)" stroke-dasharray="3 3" stroke-width="1"/>
      <polyline fill="none" stroke="#00f0ff" stroke-width="2.2" points="${pts.join(" ")}" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="10" y="13" fill="#8fa2c2" font-size="9" font-family="JetBrains Mono, monospace">GAP PROFILE  ${tg.toFixed(1)} → ${bg.toFixed(1)} mm</text>
    `;
  }

  function syncControlsFromParams() {
    const p = state.params;
    slPc.value = p.pc_bar;
    slLiner.value = p.liner_mm;
    slUniform.value = p.uniform_gap_mm;
    slThroat.value = p.throat_gap_mm;
    slBell.value = p.bell_gap_mm;
    if (p.manual_pin_bar != null) {
      slMpin.value = p.manual_pin_bar;
      valMpin.innerHTML = `${Math.round(p.manual_pin_bar)} <small>bar</small>`;
    }

    valPc.innerHTML = `${Math.round(p.pc_bar)} <small>bar</small>`;
    valLiner.innerHTML = `${p.liner_mm.toFixed(1)} <small>mm</small>`;
    valUniform.innerHTML = `${p.uniform_gap_mm.toFixed(1)} <small>mm</small>`;
    valThroat.innerHTML = `${p.throat_gap_mm.toFixed(1)} <small>mm</small>`;
    valBell.innerHTML = `${p.bell_gap_mm.toFixed(1)} <small>mm</small>`;

    document.querySelectorAll("#fuel-chips .tron-chip").forEach((b) => b.classList.toggle("active", b.dataset.fuel === p.fuel));
    document.querySelectorAll("#gap-mode-chips .tron-chip").forEach((b) => b.classList.toggle("active", b.dataset.gapMode === p.gap_mode));

    uniformControls.classList.toggle("hidden", p.gap_mode !== "uniform");
    pinchControls.classList.toggle("hidden", p.gap_mode !== "pinch");
    grpMpin.classList.toggle("hidden", p.manual_pin_bar == null);
    drawSparkline();
  }

  function applyControlAccess(locks = [], highlights = []) {
    for (const k of ["fuel", "pc", "liner", "gap"]) {
      const grp = document.getElementById(`grp-${k}`);
      const isLocked = locks.includes(k);
      const isHL = highlights.includes(k);
      grp.classList.toggle("is-locked", isLocked);
      grp.classList.toggle("tut-highlight", isHL);
      document.getElementById(`lock-${k}`).classList.toggle("hidden", !isLocked);
      document.getElementById(`arrow-${k}`).classList.toggle("hidden", !isHL);
    }
    grpMpin.classList.toggle("is-locked", locks.includes("mpin"));
  }

  function isGauntletTuningActive() {
    if (state.appMode !== "missions" || state.gameEvaluated || state.gauntletRunning) return false;
    const m = getActiveMission();
    return Boolean(m && m.type === "gauntlet");
  }

  function syncSfxUI() {
    const on = SoundEngine.isEnabled();
    btnSfxToggle.classList.toggle("muted", !on);
    sfxIcon.textContent = on ? "🔊" : "🔇";
    sfxLabel.textContent = on ? "SFX ON" : "SFX OFF";
  }

  function updatePinVisibility() {
    const hidePin = state.appMode === "tutorial" || isBlindTuningActive();
    if (telemetryActions) telemetryActions.classList.toggle("hidden", hidePin);
    if (hidePin && state.pinnedSummary) {
      state.pinnedSummary = null;
      btnPin.classList.remove("active");
      btnPinLabel.textContent = "PIN BASELINE";
    }
    if (linerStressPill) {
      linerStressPill.classList.toggle("hidden", isBlindTuningActive());
    }
  }

  function pushSolve(extraPayload = null) {
    state.solving = true;
    solvePill.classList.add("solving");
    solvePillText.textContent = "SOLVING…";
    const payload = { ...state.params, ...(extraPayload || {}) };
    if (!payload.gauntlet_req && isGauntletTuningActive()) {
      const m = getActiveMission();
      payload.gauntlet_preview_stages = m.stages;
    }
    StreamlitBridge.setComponentValue(payload);
  }

  // ============================================================================
  // High-Temperature, Liner Rupture & Boilout Warnings (Edge Red Glow + Shake)
  // ============================================================================
  let lastAlarmKey = "";
  function updateThermalDangerFX(summary) {
    if (!summary) return;
    if (isBlindTuningActive()) {
      thermalVignette.className = "thermal-vignette";
      thermalAlertBanner.classList.add("hidden");
      state.thermalShake = 0;
      return;
    }
    const modalOpen = !missionModal.classList.contains("hidden") || !scoreModal.classList.contains("hidden") || !briefingBackdrop.classList.contains("hidden");
    const tw = summary.Tw_max_K;
    const boil = Boolean(summary.boilout);
    const rupture = Boolean(summary.liner_rupture);
    const pumpOver = (summary.p_in_bar || 0) > 600;
    let alarmKey = "";
    if (boil) {
      alarmKey = "boil";
      thermalVignette.className = "thermal-vignette critical";
      thermalAlertBanner.classList.remove("hidden");
      thermalAlertText.textContent = `CRITICAL COOLANT BOILOUT / CHOKING · RAISE PUMP INLET PRESSURE`;
      state.thermalShake = modalOpen ? 0 : 3.4;
    } else if (rupture) {
      alarmKey = "rupture";
      thermalVignette.className = "thermal-vignette critical";
      thermalAlertBanner.classList.remove("hidden");
      thermalAlertText.textContent = `CRITICAL COPPER LINER RUPTURE · ${Math.round(summary.liner_stress_pct || 100)}% LOAD (THICKEN LINER!)`;
      state.thermalShake = modalOpen ? 0 : 4.2;
    } else if (tw > 1358) {
      alarmKey = "melt";
      thermalVignette.className = "thermal-vignette critical";
      thermalAlertBanner.classList.remove("hidden");
      thermalAlertText.textContent = `CRITICAL LINER MELT RISK · ${Math.round(tw)} K (LIMIT 1358 K)`;
      state.thermalShake = modalOpen ? 0 : Math.min(5.2, 2.2 + (tw - 1358) * 0.012);
    } else if (pumpOver) {
      alarmKey = "pump";
      thermalVignette.className = "thermal-vignette critical";
      thermalAlertBanner.classList.remove("hidden");
      thermalAlertText.textContent = `TURBOPUMP OVERLOAD · ${Math.round(summary.p_in_bar)} BAR (WIDEN CHANNEL)`;
      state.thermalShake = modalOpen ? 0 : 2.6;
    } else if (tw > 1100) {
      thermalVignette.className = "thermal-vignette warn";
      thermalAlertBanner.classList.remove("hidden");
      thermalAlertText.textContent = `THERMAL INSTABILITY WARNING · ${Math.round(tw)} K`;
      state.thermalShake = modalOpen ? 0 : 0.7 + ((tw - 1100) / 258) * 1.4;
    } else {
      thermalVignette.className = "thermal-vignette";
      thermalAlertBanner.classList.add("hidden");
      state.thermalShake = 0;
    }
    if (alarmKey && alarmKey !== lastAlarmKey && !modalOpen && !isBlindTuningActive()) {
      SoundEngine.alarm();
    }
    lastAlarmKey = alarmKey;
  }

  // ============================================================================
  // Synchronized 1.2s Power-Up/Down Meter-Bar Burst + Auto-Fading Delta Badges!
  // ============================================================================
  function triggerMetricBurst(id, improved, isUpValue, deltaText) {
    const card = document.getElementById(`card-${id}`);
    const meter = document.getElementById(`meter-${id}`);
    const chev = document.getElementById(`mchev-${id}`);
    const delta = document.getElementById(`delta-${id}`);
    if (!card || !meter || !chev || !delta) return;

    card.classList.remove("power-up", "power-down");
    meter.classList.remove("anim-up", "anim-down");
    delta.classList.remove("flash", "good", "bad", "neutral");
    void card.offsetWidth;

    card.classList.add(improved ? "power-up" : "power-down");
    chev.textContent = isUpValue ? "▲  ▲  ▲  ▲" : "▼  ▼  ▼  ▼";
    meter.classList.add(isUpValue ? "anim-up" : "anim-down");

    if (deltaText && !state.evalMode) {
      delta.textContent = deltaText;
      delta.classList.add(improved ? "good" : "bad", "flash");
    }
  }

  function firePowerUpAnimations(prevS, currS) {
    if (!prevS || !currS || isBlindTuningActive()) return;
    const specs = [
      ["wall",   currS.Tw_max_K - prevS.Tw_max_K,       true,  1.5,  "K", 0],
      ["thrust", currS.thrust_MN - prevS.thrust_MN,     false, 0.03, "",  2],
      ["flux",   currS.flux_max_MW - prevS.flux_max_MW, true,  0.4,  "",  1],
      ["dp",     currS.dp_bar - prevS.dp_bar,           true,  0.5,  "", 0],
      ["cost",   currS.cost_M - prevS.cost_M,           true,  0.04, "M", 2],
      ["pin",    currS.p_in_bar - prevS.p_in_bar,       true,  2.0,  "", 0],
    ];
    let ups = 0, downs = 0;
    for (const [id, d, lowerGood, thresh, unit, dec] of specs) {
      if (Math.abs(d) >= thresh) {
        const improved = lowerGood ? d < 0 : d > 0;
        if (improved) ups += 1; else downs += 1;
        const arrow = d < 0 ? "▼" : "▲";
        const sign = d > 0 ? "+" : "";
        const num = dec === 0 ? Math.round(d).toString() : d.toFixed(dec);
        const prefix = id === "cost" ? "$" : "";
        triggerMetricBurst(id, improved, d > 0, `${arrow}${sign}${prefix}${num}${unit}`);
      }
    }
    if (ups > downs) SoundEngine.powerUp();
    else if (downs > 0) SoundEngine.powerDown();
  }

  // ============================================================================
  // 3-Mode System (Tutorial | Missions | Sandbox)
  // ============================================================================
  function syncUnlockUI() {
    btnModeMissions.classList.toggle("locked", !state.unlocked);
    btnModeSandbox.classList.toggle("locked", !state.unlocked);
    iconModeMissions.textContent = state.unlocked ? "✦" : "🔒";
    iconModeSandbox.textContent = state.unlocked ? "▲" : "🔒";
  }

  function unlockAllModes(celebrate = true) {
    state.unlocked = true;
    progress.unlocked = true;
    saveProgress(progress);
    syncUnlockUI();
    if (celebrate) showToast("MISSIONS &amp; SANDBOX UNLOCKED — All systems online!");
  }

  function setAppMode(mode) {
    if ((mode === "missions" || mode === "sandbox") && !state.unlocked) {
      showToast("Complete the 5-step Tutorial (or click <b>SKIP / UNLOCK ALL</b>) to unlock!");
      return;
    }
    state.appMode = mode;
    state.hasTopHud = mode !== "sandbox";
    appEl.classList.toggle("has-top-hud", state.hasTopHud);
    state.pendingBlindEval = false;
    state.gauntletPreview = null;
    updatePinVisibility();
    document.querySelectorAll(".app-mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.appMode === mode));
    if (document.activeElement && typeof document.activeElement.blur === "function") document.activeElement.blur();

    tutorialHud.classList.toggle("hidden", mode !== "tutorial");
    missionHud.classList.toggle("hidden", mode !== "missions");
    scoreModal.classList.add("hidden");
    telemetryRedacted.classList.add("hidden");

    const isGame = mode === "missions";
    btnModeToggle.classList.toggle("hidden", isGame);
    btnGameEval.classList.toggle("hidden", !isGame);

    if (mode !== "missions" && state.params.manual_pin_bar != null) {
      state.params.manual_pin_bar = null;
      syncControlsFromParams();
      pushSolve();
    }

    if (mode === "tutorial") {
      closeMissionModal();
      setTab("thruster");
      setEvalMode(false);
      state.tutCentered = true;
      renderTutorialStep();
    } else if (mode === "missions") {
      briefingBackdrop.classList.add("hidden");
      setTab("thruster");
      openMissionModal();
    } else {
      briefingBackdrop.classList.add("hidden");
      closeMissionModal();
      applyControlAccess([], []);
      btnModeToggle.classList.remove("is-locked", "tut-pulse");
      updateModeClasses();
    }
    if (state.data) updateThermalDangerFX(state.data.summary);
  }

  // ============================================================================
  // In-Depth Hover Tooltip Controller for Input Scrollers & Controls
  // ============================================================================
  let activeTooltipKey = null;

  function renderTooltipHTML(info) {
    return `
      <div class="tt-head">
        <span class="tt-title">${info.title}</span>
        <span class="tt-range">${info.range}</span>
      </div>
      <div class="tt-summary">${info.summary}</div>
      <div class="tt-section is-high">
        <div class="tt-sec-head">▲ ${info.highHead}</div>
        <div class="tt-line"><span class="tt-pill good">GOOD</span><span>${info.highGood}</span></div>
        <div class="tt-line"><span class="tt-pill bad">BAD</span><span>${info.highBad}</span></div>
      </div>
      <div class="tt-section is-low">
        <div class="tt-sec-head">▼ ${info.lowHead}</div>
        <div class="tt-line"><span class="tt-pill good">GOOD</span><span>${info.lowGood}</span></div>
        <div class="tt-line"><span class="tt-pill bad">BAD</span><span>${info.lowBad}</span></div>
      </div>
      <div class="tt-tip"><b>SWEET SPOT:</b> ${info.tip}</div>
    `;
  }

  function isOverlayModalOpen() {
    return (
      !briefingBackdrop.classList.contains("hidden") ||
      !missionModal.classList.contains("hidden") ||
      !scoreModal.classList.contains("hidden")
    );
  }

  function showInputTooltip(key, anchorEl) {
    if (!key || !INPUT_TOOLTIPS[key] || state.isDraggingSlider || state.evalMode || isOverlayModalOpen()) {
      hideInputTooltip();
      return;
    }
    if (activeTooltipKey !== key) {
      activeTooltipKey = key;
      inputTooltip.innerHTML = renderTooltipHTML(INPUT_TOOLTIPS[key]);
    }
    inputTooltip.classList.remove("hidden");
    inputTooltip.setAttribute("aria-hidden", "false");

    const dashRect = inputDashboard.getBoundingClientRect();
    const telPanel = document.getElementById("telemetry-panel");
    const telRect = telPanel ? telPanel.getBoundingClientRect() : null;
    const anchorRect = anchorEl.getBoundingClientRect();
    const availW = telRect ? Math.max(250, telRect.left - dashRect.right - 22) : 348;
    const ttW = Math.min(348, availW);
    inputTooltip.style.width = `${Math.round(ttW)}px`;

    const ttH = inputTooltip.offsetHeight || 320;
    const desiredTop = anchorRect.top + anchorRect.height * 0.5 - ttH * 0.5;
    const clampedTop = Math.max(70, Math.min(window.innerHeight - ttH - 84, desiredTop));
    const leftPos = Math.min(dashRect.right + 12, window.innerWidth - ttW - 18);
    inputTooltip.style.left = `${Math.round(leftPos)}px`;
    inputTooltip.style.top = `${Math.round(clampedTop)}px`;
  }

  function hideInputTooltip() {
    activeTooltipKey = null;
    inputTooltip.classList.add("hidden");
    inputTooltip.setAttribute("aria-hidden", "true");
  }

  // ============================================================================
  // Tutorial Mode (High/Low Good & Bad Tradeoff Cards + Dual-Extreme Experiments)
  // ============================================================================
  function renderTutorialStep() {
    const step = TUTORIAL_LESSONS[state.tutIndex];
    if (!state.tutTaskDone || state.tutTaskDone.length !== step.tasks.length) {
      state.tutTaskDone = step.tasks.map(() => false);
    }
    tutStepKicker.textContent = `LESSON ${state.tutIndex + 1} OF ${TUTORIAL_LESSONS.length}`;
    tutDots.innerHTML = TUTORIAL_LESSONS.map((_, i) =>
      `<span class="tut-dot ${i < state.tutIndex ? "done" : i === state.tutIndex ? "active" : ""}"></span>`
    ).join("");
    tutTitle.textContent = step.title;
    tutDesc.textContent = step.desc;
    tutCalloutText.textContent = step.callout;
    tutDockedHint.innerHTML = step.dockedHint;

    tutTradeoffGrid.innerHTML = `
      <div class="tut-tradeoff-card is-high">
        <div class="tut-tradeoff-head">
          <span>${step.highCard.head}</span>
          <span class="tut-tradeoff-range">${step.highCard.range}</span>
        </div>
        <div class="tut-gb-row"><span class="tut-gb-tag good">GOOD</span><span>${step.highCard.good}</span></div>
        <div class="tut-gb-row"><span class="tut-gb-tag bad">BAD</span><span>${step.highCard.bad}</span></div>
      </div>
      <div class="tut-tradeoff-card is-low">
        <div class="tut-tradeoff-head">
          <span>${step.lowCard.head}</span>
          <span class="tut-tradeoff-range">${step.lowCard.range}</span>
        </div>
        <div class="tut-gb-row"><span class="tut-gb-tag good">GOOD</span><span>${step.lowCard.good}</span></div>
        <div class="tut-gb-row"><span class="tut-gb-tag bad">BAD</span><span>${step.lowCard.bad}</span></div>
      </div>
      <div class="tut-sweetspot-note"><b>RULE OF THUMB:</b> ${step.sweetSpot}</div>
    `;

    tutorialHud.classList.toggle("is-centered", state.tutCentered);
    tutorialHud.classList.toggle("is-docked", !state.tutCentered);
    briefingBackdrop.classList.toggle("hidden", !state.tutCentered);
    if (state.tutCentered) hideInputTooltip();

    const allKeys = ["fuel", "pc", "liner", "gap"];
    const locks = state.tutCentered ? allKeys : allKeys.filter((k) => !step.allowed.includes(k));
    const highlights = state.tutCentered ? [] : step.allowed;
    applyControlAccess(locks, highlights);

    btnModeToggle.classList.toggle("is-locked", state.tutCentered || !step.allowModeToggle);
    btnModeToggle.classList.toggle("tut-pulse", !state.tutCentered && step.allowModeToggle && !state.evalMode);

    checkTutorialObjective();
    if (state.data) updateThermalDangerFX(state.data.summary);
  }

  function checkTutorialObjective() {
    if (state.appMode !== "tutorial") return;
    const step = TUTORIAL_LESSONS[state.tutIndex];
    if (!state.tutTaskDone || state.tutTaskDone.length !== step.tasks.length) {
      state.tutTaskDone = step.tasks.map(() => false);
    }

    if (!state.tutCentered && state.data) {
      step.tasks.forEach((t, idx) => {
        if (t.check(state.params, state.data.summary, state)) {
          state.tutTaskDone[idx] = true;
        }
      });
      if (state.tutTaskDone.every(Boolean)) {
        state.tutCompletedStep = true;
      }
    }

    tutObjectivesWrap.innerHTML = step.tasks.map((t, idx) => {
      const done = Boolean(state.tutTaskDone[idx]);
      return `<div class="tut-objective-pill ${done ? "done" : ""}">${done ? "✓" : "○"} ${t.label}</div>`;
    }).join("");

    if (state.tutCompletedStep && !state.tutCentered) {
      btnTutNext.classList.remove("hidden");
      btnTutNext.textContent = state.tutIndex === TUTORIAL_LESSONS.length - 1
        ? "UNLOCK MISSIONS & SANDBOX ★"
        : "NEXT LESSON →";
    } else {
      btnTutNext.classList.add("hidden");
    }
  }

  // ============================================================================
  // Game Mode: 6 Hardcore Missions + Blind Rescues + Manual Pump + Graph Overlays
  // ============================================================================
  function getActiveMission() {
    return MISSIONS.find((m) => m.id === state.activeMissionId) || MISSIONS[0];
  }

  function getChartOverlay() {
    if (state.appMode !== "missions") {
      return state.data && state.data.summary.boilout ? { boilout: true } : null;
    }
    const m = getActiveMission();
    const lim = m.limits || {};
    const blindActive = isBlindTuningActive();
    const ghostStages = (m.type === "gauntlet" && !state.gauntletRunning && Array.isArray(state.gauntletPreview))
      ? state.gauntletPreview
      : null;
    return {
      isBlackBox: blindActive,
      maxTw: lim.maxTw || null,
      maxPin: lim.maxPin || null,
      minMargin: lim.minMargin != null ? lim.minMargin : null,
      ghostStages,
      boilout: Boolean((blindActive ? state.blackBoxData : state.data)?.summary?.boilout),
    };
  }

  function computeBalancedScore(p, s) {
    if (s.Tw_max_K > 1358 || s.boilout || s.liner_rupture) return { total: 0, perf: 0, therm: 0, pump: 0, cost: 0, rank: "F" };
    // 4 Balanced Pillars (300 + 250 + 200 + 250 = 1000) so BOTH CH4 (low cost) & H2 (high Isp/cool) compete!
    const perfRaw = (s.thrust_MN * s.isp_s - 400) / (4.65 * 430 - 400);
    const perf = Math.round(300 * Math.max(0, Math.min(1, perfRaw)));
    const therm = Math.round(250 * Math.max(0, Math.min(1, (1180 - s.Tw_max_K) / 470)));
    const pump = Math.round(200 * Math.max(0, Math.min(1, (540 - s.p_in_bar) / 340)));
    const cost = Math.round(250 * Math.max(0, Math.min(1, (5.2 - s.cost_M) / 3.6)));
    const total = Math.min(1000, perf + therm + pump + cost);
    const rank = total >= 840 ? "S" : total >= 740 ? "A" : total >= 650 ? "B" : total >= 520 ? "C" : "F";
    return { total, perf, therm, pump, cost, rank };
  }

  function renderMissionModal() {
    missionGrid.innerHTML = MISSIONS.map((m) => {
      const saved = progress.completedMissions[m.id];
      const badge = m.type === "score"
        ? (progress.bestScore ? `BEST ${progress.bestScore}/1000` : "ELITE TRIAL")
        : (saved ? `✓ CLEARED · RANK ${saved}` : m.difficulty);
      const tags = m.ruleChips.slice(0, 4).map((c) => `<span class="mc-tag">${c}</span>`).join("");
      return `
        <button class="mission-card ${m.id === state.activeMissionId ? "selected" : ""}" data-mid="${m.id}">
          <div class="mc-top">
            <span class="mc-cat ${m.catClass}">${m.category}</span>
            <span class="${saved ? "mc-badge" : "mc-diff"}">${badge}</span>
          </div>
          <div class="mc-title">${m.title}</div>
          <div class="mc-desc">${m.desc}</div>
          <div class="mc-tags">${tags}</div>
        </button>
      `;
    }).join("");
    missionGrid.querySelectorAll(".mission-card").forEach((el) => {
      el.addEventListener("click", () => {
        closeMissionModal();
        startMission(el.dataset.mid, true);
      });
    });
  }

  function openMissionModal() {
    hideInputTooltip();
    renderMissionModal();
    briefingBackdrop.classList.add("hidden");
    scoreModal.classList.add("hidden");
    missionModal.classList.remove("hidden");
    if (state.data) updateThermalDangerFX(state.data.summary);
  }
  function closeMissionModal() { missionModal.classList.add("hidden"); }

  function buildGameBriefingHTML(m) {
    let custom = "";
    if (m.type === "gauntlet") {
      custom = `
        <div class="brief-gauntlet-track">
          ${m.stages.map((pc, i) => `
            <div class="brief-stage-node">
              <div class="st-num">STAGE ${i + 1}</div>
              <div class="st-pc">${pc} bar</div>
              <div class="st-lbl">${m.stageLabels[i]}</div>
            </div>
          `).join("")}
        </div>
      `;
    } else if (m.type === "rescue") {
      custom = `
        <div class="brief-rescue-alert">
          <div class="brief-rescue-left">⚠ ${m.alertText}</div>
          <div class="brief-rescue-moves">BLIND TUNING · BLACK-BOX GRAPHS</div>
        </div>
      `;
    } else if (m.type === "tightrope") {
      custom = `
        <div class="brief-score-pillars">
          <div class="brief-pillar"><div class="bp-pts">TOO LOW</div><div class="bp-lbl">Supercritical Boilout!</div></div>
          <div class="brief-pillar"><div class="bp-pts">SWEET SPOT</div><div class="bp-lbl">255–295 bar Corridor</div></div>
          <div class="brief-pillar"><div class="bp-pts">TOO HIGH</div><div class="bp-lbl">Pump Limit &amp; Cost!</div></div>
        </div>
      `;
    } else {
      custom = `
        <div class="brief-score-pillars" style="grid-template-columns: repeat(4, 1fr)">
          <div class="brief-pillar"><div class="bp-pts">300</div><div class="bp-lbl">Thrust &amp; Impulse</div></div>
          <div class="brief-pillar"><div class="bp-pts">250</div><div class="bp-lbl">Thermal</div></div>
          <div class="brief-pillar"><div class="bp-pts">200</div><div class="bp-lbl">Pump</div></div>
          <div class="brief-pillar"><div class="bp-pts">250</div><div class="bp-lbl">Cost ($M)</div></div>
        </div>
      `;
    }
    const rules = m.ruleChips.map((r) => `<span class="brief-rule-chip ${r.includes("LOCKED") || r.includes("BLIND") || r.includes("MANUAL") ? "lock" : ""}">${r}</span>`).join("");
    return `<div class="mis-brief-desc">${m.desc}</div>${custom}<div class="brief-rules-grid">${rules}</div>`;
  }

  function startMission(mid, pushSolveNow = true) {
    state.activeMissionId = mid;
    state.gameEvaluated = false;
    state.gauntletRunning = false;
    state.gauntletPreview = null;
    state.pendingBlindEval = false;
    state.blackBoxData = null;
    state.misCentered = true;
    const m = getActiveMission();
    state.captureBlackBoxNext = Boolean(m.blind);
    state.params = { ...m.startParams };
    syncControlsFromParams();
    setTab("thruster");
    setEvalMode(false);
    btnGameEval.disabled = false;
    btnGameEvalLabel.textContent = m.ctaLabel;
    renderMissionHudState();
    if (pushSolveNow) pushSolve();
  }

  function adjustLastBuild() {
    const m = getActiveMission();
    scoreModal.classList.add("hidden");
    state.gameEvaluated = false;
    state.gauntletRunning = false;
    state.pendingBlindEval = false;
    state.misCentered = false;
    // Keep player's exact last tuned sliders! For Gauntlets, restore preview pc to stage 2 or current.
    if (m.type === "gauntlet") {
      state.params.pc_bar = m.startParams.pc_bar;
    }
    syncControlsFromParams();
    setTab("thruster");
    setEvalMode(false);
    btnGameEval.disabled = false;
    btnGameEvalLabel.textContent = m.ctaLabel;
    renderMissionHudState();
    if (!m.blind) pushSolve();
  }

  function renderPreFlightGauntletStrip(m) {
    const lim = m.limits || {};
    const prev = Array.isArray(state.gauntletPreview) ? state.gauntletPreview : null;
    gauntletLiveStrip.innerHTML = m.stages.map((pc, i) => {
      const isSelected = Math.abs(state.params.pc_bar - pc) < 1;
      let riskCls = "";
      let icon = "";
      if (prev && prev[i] && prev[i].summary) {
        const s = prev[i].summary;
        const ok = s.Tw_max_K < lim.maxTw && s.p_in_bar <= lim.maxPin && s.dp_bar < lim.maxDp && !s.boilout && !s.liner_rupture;
        riskCls = ok ? "risk-ok" : "risk-warn";
        icon = ok ? " ✓" : " ⚠";
      }
      return `<button type="button" class="g-stage clickable ${riskCls} ${isSelected ? "preview-active" : ""}" data-preview-pc="${pc}" title="Click to preview Stage ${i + 1} (${pc} bar) on gauges & charts">S${i + 1} · ${pc} bar${icon}</button>`;
    }).join("");
    gauntletLiveStrip.querySelectorAll("[data-preview-pc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.gauntletRunning || state.gameEvaluated) return;
        const nextPc = Number(btn.dataset.previewPc);
        if (Math.abs(state.params.pc_bar - nextPc) < 0.5) return;
        SoundEngine.click();
        state.params.pc_bar = nextPc;
        syncControlsFromParams();
        renderPreFlightGauntletStrip(m);
        pushSolve();
      });
    });
  }

  function renderMissionHudState() {
    if (state.appMode !== "missions") return;
    const m = getActiveMission();
    misCategory.textContent = `${m.category} · ${m.difficulty}`;
    misTitle.textContent = m.title;
    misBriefingBody.innerHTML = buildGameBriefingHTML(m);

    missionHud.classList.toggle("is-centered", state.misCentered);
    missionHud.classList.toggle("is-docked", !state.misCentered);
    misDockedBody.classList.toggle("hidden", state.misCentered);
    briefingBackdrop.classList.toggle("hidden", !state.misCentered);
    if (state.misCentered) hideInputTooltip();

    // Blind Rescues (03 & 04): Redact live gauges while tuning, hide PIN BASELINE!
    const blindActive = isBlindTuningActive();
    telemetryRedacted.classList.toggle("hidden", !blindActive || state.misCentered);
    misCounterPill.classList.add("hidden");
    updatePinVisibility();

    const locks = (state.misCentered || state.gameEvaluated || state.gauntletRunning)
      ? ["fuel", "pc", "liner", "gap", "mpin"]
      : (m.locks || []);
    applyControlAccess(locks, []);

    misChecksRow.innerHTML = m.ruleChips.map((r) =>
      `<span class="mis-chip ${r.includes("LOCKED") || r.includes("BLIND") || r.includes("MANUAL") ? "lock-chip" : ""}">${r}</span>`
    ).join("");

    gauntletLiveStrip.classList.toggle("hidden", m.type !== "gauntlet");
    if (m.type === "gauntlet" && !state.gauntletRunning) {
      renderPreFlightGauntletStrip(m);
    }
    const visData = blindActive ? state.blackBoxData : state.data;
    if (visData) updateThermalDangerFX(visData.summary);
  }

  function buildFailureDiagnosis(mission, passed, p, s, stages = null) {
    if (passed) {
      return `<b>FLIGHT DEBRIEF:</b> Clean run! Every thermal, hydraulic, and structural limit held across the flight profile.`;
    }
    const tips = [];
    const list = Array.isArray(stages) ? stages.map((r) => r.summary) : (s ? [s] : []);
    if (list.some((x) => x.boilout)) {
      tips.push("Coolant boiled and choked—raise Pump Inlet Pressure or widen the coolant channel to cut pressure drop.");
    }
    if (list.some((x) => x.liner_rupture)) {
      tips.push("Copper Liner buckled under pressure (> 100% structural load)—thicken the Copper Liner above 1.4–1.6 mm.");
    }
    if (mission.limits && list.some((x) => x.Tw_max_K >= mission.limits.maxTw)) {
      tips.push("Peak Wall Temp exceeded limit—tighten Throat Pinch Gap slightly, thin the Copper Liner (staying under 100% load), or switch from Uniform to Throat Pinch.");
    }
    if (mission.limits && mission.limits.maxPin && list.some((x) => x.p_in_bar > mission.limits.maxPin)) {
      tips.push("Pump Inlet exceeded ceiling—widen Throat Pinch or Bell / Exit Gap slightly to cut friction drop.");
    }
    if (mission.limits && mission.limits.maxCost && s && s.cost_M > mission.limits.maxCost) {
      tips.push("Mission Cost exceeded budget—narrow an oversized Bell / Exit Gap (cut jacket weight!), lower Pump Inlet, or try compact Uniform Gap.");
    }
    if (tips.length === 0) {
      tips.push("Balance thrust, wall temperature, pump load, and bell jacket mass to hit every target cleanly.");
    }
    return `<b>ENGINEERING DIAGNOSIS:</b> ${tips.slice(0, 2).join(" ")}`;
  }

  function showFinalScoreScreen(mission, passed, score, rank, rows, diagnosisHtml = "") {
    if (passed) SoundEngine.pass(); else SoundEngine.fail();
    hideInputTooltip();
    smOutcomeBadge.textContent = passed ? "MISSION PASSED" : "MISSION FAILED";
    smOutcomeBadge.className = `score-header-badge ${passed ? "pass" : "fail"}`;
    smMissionName.textContent = mission.title;

    smRankLetter.textContent = rank;
    smRankOrb.className = `score-rank-orb rank-${rank}`;
    smRankOrb.style.animation = "none";
    void smRankOrb.offsetWidth;
    smRankOrb.style.animation = "";

    smChecksList.innerHTML = rows.map((r, i) => `
      <div class="sc-row ${r.ok ? "pass" : "fail"}" style="animation-delay: ${(0.12 + i * 0.08).toFixed(2)}s">
        <span>${r.ok ? "✓" : "✕"} ${r.label}</span>
        <span class="sc-val ${r.ok ? "pass" : "fail"}">${r.val}</span>
      </div>
    `).join("");

    if (smDiagnosis) {
      if (diagnosisHtml) {
        smDiagnosis.innerHTML = diagnosisHtml;
        smDiagnosis.className = `score-diagnosis ${passed ? "" : "is-fail"}`;
      } else {
        smDiagnosis.className = "score-diagnosis hidden";
      }
    }

    const t0 = performance.now();
    const animScore = (now) => {
      const u = Math.min(1, (now - t0) / 920);
      const ease = 1 - Math.pow(1 - u, 3);
      smScoreNum.textContent = Math.round(score * ease).toString();
      if (u < 1) requestAnimationFrame(animScore);
    };
    requestAnimationFrame(animScore);

    if (passed) {
      progress.completedMissions[mission.id] = rank;
      if (mission.type === "score" && score > (progress.bestScore || 0)) progress.bestScore = score;
      saveProgress(progress);
    }

    scoreModal.classList.remove("hidden");
    if (state.data) updateThermalDangerFX(state.data.summary);
  }

  function finishNonGauntletEval(m) {
    // Un-redact gauges, return to Thruster view, rotate smoothly to Horizontal Realistic Flight!
    telemetryRedacted.classList.add("hidden");
    if (state.tab !== "thruster") setTab("thruster");
    if (state.data) updateGauges(state.data.summary);
    setEvalMode(true);

    setTimeout(() => {
      const p = state.params;
      const s = state.data.summary;
      if (m.type === "rescue" || m.type === "tightrope") {
        const rows = m.checks.map((c) => ({ label: c.label, val: c.val(p, s), ok: c.fn(p, s) }));
        const passed = rows.every((r) => r.ok);
        const eff = computeBalancedScore(p, s);
        const passFrac = rows.filter((r) => r.ok).length / rows.length;
        const score = passed ? Math.min(1000, Math.max(720, eff.total + 90)) : Math.round(passFrac * 480);
        const rank = !passed ? "F" : score >= 880 ? "S" : score >= 790 ? "A" : "B";
        showFinalScoreScreen(m, passed, score, rank, rows, buildFailureDiagnosis(m, passed, p, s));
      } else {
        const eff = computeBalancedScore(p, s);
        const passed = eff.total >= 650 && s.Tw_max_K < 1358 && !s.boilout && !s.liner_rupture;
        const rows = [
          { label: `Thrust & Impulse (${s.thrust_MN.toFixed(2)} MN · ${Math.round(s.isp_s)} s)`, val: `${eff.perf} / 300`, ok: eff.perf >= 175 },
          { label: `Copper Liner Margin (${Math.round(s.Tw_max_K)} K · ${Math.round(s.liner_stress_pct || 0)}% load)`, val: `${eff.therm} / 250`, ok: s.Tw_max_K < 950 && !s.liner_rupture },
          { label: `Pump Efficiency (Inlet ${Math.round(s.p_in_bar)} bar)`, val: `${eff.pump} / 200`, ok: s.p_in_bar <= 420 },
          { label: `Mission Cost Efficiency ($${s.cost_M.toFixed(2)}M)`, val: `${eff.cost} / 250`, ok: s.cost_M <= 3.1 },
          { label: "Qualification Floor (≥ 650)", val: `${eff.total} / 1000`, ok: passed },
        ];
        showFinalScoreScreen(m, passed, eff.total, passed ? eff.rank : "F", rows, buildFailureDiagnosis(m, passed, p, s));
      }
    }, 1500);
  }

  function commitSingleShotEvaluation() {
    if (state.appMode !== "missions" || state.misCentered || state.gameEvaluated || state.gauntletRunning || !state.data) return;
    const m = getActiveMission();
    state.gameEvaluated = true;
    btnGameEval.disabled = true;
    applyControlAccess(["fuel", "pc", "liner", "gap", "mpin"], []);

    if (m.type === "gauntlet") {
      state.gauntletRunning = true;
      state.gauntletReqSeq += 1;
      btnGameEvalLabel.textContent = "COMPUTING 4 STAGES…";
      pushSolve({ gauntlet_req: state.gauntletReqSeq, gauntlet_stages: m.stages });
      return;
    }

    btnGameEvalLabel.textContent = "EVALUATING FLIGHT…";
    if (m.blind) {
      // Blind rescues did not solve while user tweaked — solve final configuration right now!
      state.pendingBlindEval = true;
      state.gauntletReqSeq += 1;
      pushSolve({ eval_seq: state.gauntletReqSeq });
    } else {
      finishNonGauntletEval(m);
    }
  }

  function runGauntletSequence(stages) {
    const m = getActiveMission();
    const lim = m.limits;
    btnGameEvalLabel.textContent = "FIRING 4-STAGE TEST…";
    if (state.tab !== "thruster") setTab("thruster");
    setEvalMode(true);

    const stageOutcomes = [];
    const stepStage = (idx) => {
      if (idx >= stages.length) {
        state.gauntletRunning = false;
        const peakThrust = Math.max(...stages.map((r) => r.summary.thrust_MN));
        const thrustOk = peakThrust >= lim.minThrustPeak;
        const rows = stages.map((r, j) => {
          const s = r.summary;
          const ok = s.Tw_max_K < lim.maxTw && s.p_in_bar <= lim.maxPin && s.dp_bar < lim.maxDp && !s.boilout && !s.liner_rupture;
          const tag = s.liner_rupture ? " · RUPTURE!" : "";
          return {
            label: `Stage ${j + 1} (${Math.round(r.params.pc_bar)} bar · ${m.stageLabels[j]})`,
            val: `Wall ${Math.round(s.Tw_max_K)} K · Pump ${Math.round(s.p_in_bar)} bar · Drop ${s.dp_bar.toFixed(0)} bar${tag}`,
            ok,
          };
        });
        rows.push({ label: `Full-Throttle Thrust ≥ ${lim.minThrustPeak.toFixed(1)} MN`, val: `${peakThrust.toFixed(2)} MN`, ok: thrustOk });

        const passed = rows.every((r) => r.ok);
        const worstTw = Math.max(...stages.map((r) => r.summary.Tw_max_K));
        const worstPin = Math.max(...stages.map((r) => r.summary.p_in_bar));
        const marginPts = Math.round(Math.max(0, (lim.maxTw - worstTw) * 2.2) + Math.max(0, (lim.maxPin - worstPin) * 1.4));
        const passCount = rows.filter((r) => r.ok).length;
        const score = passed ? Math.min(1000, 740 + marginPts) : Math.round((passCount / rows.length) * 520);
        const rank = !passed ? "F" : score >= 880 ? "S" : score >= 800 ? "A" : "B";
        setTimeout(() => showFinalScoreScreen(m, passed, score, rank, rows, buildFailureDiagnosis(m, passed, state.params, null, stages)), 650);
        return;
      }

      const res = stages[idx];
      const s = res.summary;
      const ok = s.Tw_max_K < lim.maxTw && s.p_in_bar <= lim.maxPin && s.dp_bar < lim.maxDp && !s.boilout && !s.liner_rupture;
      stageOutcomes.push(ok);
      SoundEngine.ignition();

      state.prevData = state.data;
      state.data = res;
      state.params.pc_bar = res.params.pc_bar;
      syncControlsFromParams();
      state.transStart = performance.now();
      state.transActive = true;
      updateThermalDangerFX(s);

      gauntletLiveStrip.innerHTML = stages.map((stRes, j) => {
        const pc = Math.round(stRes.params.pc_bar);
        if (j < idx) return `<span class="g-stage ${stageOutcomes[j] ? "pass" : "fail"}">${pc} bar ${stageOutcomes[j] ? "✓" : "✕"}</span>`;
        if (j === idx) return `<span class="g-stage active">${pc} bar · ${Math.round(stRes.summary.Tw_max_K)} K</span>`;
        return `<span class="g-stage">${pc} bar</span>`;
      }).join("");

      setTimeout(() => stepStage(idx + 1), 1700);
    };
    stepStage(0);
  }

  // ============================================================================
  // Mode Classes & 6-Metric Gauges (incl. MISSION COST $M & THRUST MN!)
  // ============================================================================
  function updateModeClasses() {
    appEl.classList.toggle("mode-eval", state.evalMode);
    appEl.classList.toggle("mode-inspect", !state.evalMode);
    appEl.classList.toggle("tab-thruster", state.tab === "thruster");
    btnModeLabel.textContent = state.evalMode ? "EVALUATION MODE" : "INSPECTION MODE";
  }

  function setEvalMode(on) {
    if (state.evalMode === on) return;
    state.evalMode = on;
    if (on) {
      hideInputTooltip();
      SoundEngine.ignition();
    }
    updateModeClasses();
    if (on) updateEvaluationBanner();
    checkTutorialObjective();
  }

  function setArcGauge(id, val, maxVal, fmtVal, color, badgeText, badgeKind, cardStatus, refVal) {
    const arc = document.getElementById(`arc-${id}`);
    const num = document.getElementById(`num-${id}`);
    const badge = document.getElementById(`badge-${id}`);
    const card = document.getElementById(`card-${id}`);
    const refTick = document.getElementById(`ref-${id}`);
    const mfill = document.getElementById(`mfill-${id}`);

    const frac = Math.max(0.03, Math.min(1.0, val / maxVal));
    arc.style.strokeDasharray = `${(frac * ARC_SPAN).toFixed(1)} ${ARC_CIRC.toFixed(1)}`;
    arc.style.stroke = color;
    num.textContent = fmtVal;

    mfill.style.width = `${(frac * 100).toFixed(1)}%`;
    mfill.style.background = `linear-gradient(90deg, ${color}66, ${color})`;
    mfill.style.boxShadow = `0 0 14px ${color}aa`;

    badge.textContent = badgeText;
    badge.className = `gauge-badge sm ${badgeKind || ""}`;
    card.classList.remove("status-optimal", "status-caution", "status-critical");
    if (cardStatus) card.classList.add(`status-${cardStatus}`);

    if (refVal != null && isFinite(refVal)) {
      const rFrac = Math.max(0.0, Math.min(1.0, refVal / maxVal));
      refTick.style.opacity = "0.9";
      refTick.setAttribute("transform", `rotate(${(rFrac * 270).toFixed(1)} 70 70)`);
    } else {
      refTick.style.opacity = "0";
    }
  }

  function updateGauges(summary) {
    const ref = state.pinnedSummary;

    // 1. WALL TEMP
    const tw = summary.Tw_max_K;
    let twCol = "#10ffb0", twKind = "optimal", twBadge = "SAFE MARGIN", twCard = "optimal";
    if (tw > 1358) { twCol = "#ff2e63"; twKind = "critical"; twBadge = "MELT RISK!"; twCard = "critical"; }
    else if (tw > 950) { twCol = "#ffbe0b"; twKind = "caution"; twBadge = "FATIGUE >950K"; twCard = "caution"; }
    setArcGauge("wall", tw, 1550, Math.round(tw).toString(), twCol, twBadge, twKind, twCard, ref ? ref.Tw_max_K : null);

    // 2. THRUST PERFORMANCE
    const thr = summary.thrust_MN;
    setArcGauge("thrust", thr, 5.0, thr.toFixed(2), thr >= 3.5 ? "#10ffb0" : "#00f0ff",
      `IMPULSE ${Math.round(summary.isp_s)} s`, thr >= 3.5 ? "optimal" : "", null, ref ? ref.thrust_MN : null);

    // 3. PEAK FLUX
    const fl = summary.flux_max_MW;
    setArcGauge("flux", fl, 125, fl.toFixed(1), fl > 90 ? "#ff7a18" : "#00f0ff",
      `TOTAL ${summary.Q_MW.toFixed(0)} MW`, "", null, ref ? ref.flux_max_MW : null);

    // 4. PRESSURE DROP (includes Coolant Exit Temp right in sub-badge!)
    const dp = summary.dp_bar;
    const mg = summary.min_margin_bar;
    const mgKind = summary.boilout || mg < 0 ? "critical" : mg >= 25 ? "optimal" : "caution";
    setArcGauge("dp", dp, Math.max(120, dp * 1.15), dp.toFixed(1), summary.boilout ? "#ff2e63" : dp > 85 ? "#ffbe0b" : "#00f0ff",
      `EXIT ${Math.round(summary.T_out_K)} K · ${mg >= 0 ? "+" : ""}${Math.round(mg)} bar`, mgKind, summary.boilout ? "critical" : null, ref ? ref.dp_bar : null);

    // 5. MISSION COST ($M — real Methane vs Hydrogen, Pump Power & Bell Jacket Mass Tradeoff!)
    const cost = summary.cost_M;
    let cCol = "#10ffb0", cKind = "optimal", cCard = null;
    if (cost > 4.0) { cCol = "#ff2e63"; cKind = "critical"; cCard = "critical"; }
    else if (cost > 2.6) { cCol = "#ffbe0b"; cKind = "caution"; cCard = "caution"; }
    const jMass = summary.jacket_mass_cost_M || 0;
    const costSub = jMass >= 0.45
      ? `${summary.pump_power_MW.toFixed(0)} MW · +$${jMass.toFixed(1)}M MASS`
      : `${summary.pump_power_MW.toFixed(0)} MW PUMP`;
    setArcGauge("cost", cost, Math.max(6.0, cost * 1.1), `$${cost.toFixed(2)}`, cCol,
      costSub, cKind, cCard, ref ? ref.cost_M : null);

    // 6. PUMP INLET PRESSURE
    const pin = summary.p_in_bar;
    let pCol = "#10ffb0", pKind = "optimal", pBadge = "NOMINAL PUMP", pCard = null;
    if (summary.boilout) { pCol = "#ff2e63"; pKind = "critical"; pBadge = "BOILOUT!"; pCard = "critical"; }
    else if (pin > 600) { pCol = "#ff2e63"; pKind = "critical"; pBadge = "OVERLOAD"; pCard = "critical"; }
    else if (pin > 360) { pCol = "#ffbe0b"; pKind = "caution"; pBadge = "HIGH LOAD"; pCard = "caution"; }
    setArcGauge("pin", pin, Math.max(600, pin * 1.08), Math.round(pin).toString(), pCol, pBadge, pKind, pCard, ref ? ref.p_in_bar : null);

    // Update Copper Liner Structural Load Pill
    if (linerStressPill && typeof summary.liner_stress_pct === "number") {
      const sp = Math.round(summary.liner_stress_pct);
      linerStressPill.textContent = summary.liner_rupture ? `RUPTURE ${sp}%` : `LOAD ${sp}%`;
      linerStressPill.className = `liner-stress-pill ${summary.liner_rupture ? "critical" : sp > 85 ? "caution" : "optimal"}`;
      linerStressPill.classList.toggle("hidden", isBlindTuningActive());
    }

    updateEvaluationBanner();
    if (!isBlindTuningActive()) updateThermalDangerFX(summary);
  }

  function updateEvaluationBanner() {
    if (!state.data) return;
    const s = state.data.summary;
    const p = state.data.params;
    if (s.boilout) {
      evalStatusPill.className = "eval-status-pill critical";
      evalStatusPill.textContent = "✕ COOLANT BOILOUT";
    } else if (s.liner_rupture) {
      evalStatusPill.className = "eval-status-pill critical";
      evalStatusPill.textContent = "✕ LINER RUPTURE";
    } else if (s.Tw_max_K > 1358) {
      evalStatusPill.className = "eval-status-pill critical";
      evalStatusPill.textContent = "✕ LINER MELT RISK";
    } else if (s.p_in_bar > 600) {
      evalStatusPill.className = "eval-status-pill critical";
      evalStatusPill.textContent = "✕ PUMP OVERLOAD";
    } else if (s.Tw_max_K > 950 || s.p_in_bar > 360 || (s.liner_stress_pct || 0) > 85) {
      evalStatusPill.className = "eval-status-pill caution";
      evalStatusPill.textContent = "▲ THERMAL / STRUCTURAL CAUTION";
    } else {
      evalStatusPill.className = "eval-status-pill optimal";
      evalStatusPill.textContent = "✓ OPTIMAL THERMAL DESIGN";
    }
    const gapDesc = p.gap_mode === "pinch"
      ? `Pinch ${p.throat_gap_mm.toFixed(1)}→${p.bell_gap_mm.toFixed(1)} mm`
      : `Gap ${p.uniform_gap_mm.toFixed(1)} mm`;
    evalSummaryText.textContent = `${state.data.fuel_name} · ${Math.round(p.pc_bar)} bar · Copper Liner ${p.liner_mm.toFixed(1)} mm · ${gapDesc}`;
    evalDeltasRow.innerHTML = [
      `<span class="eval-delta-chip">Thrust ${s.thrust_MN.toFixed(2)} MN</span>`,
      `<span class="eval-delta-chip">Impulse ${Math.round(s.isp_s)} s</span>`,
      `<span class="eval-delta-chip">Cost $${s.cost_M.toFixed(2)}M</span>`,
      `<span class="eval-delta-chip">Wall ${Math.round(s.Tw_max_K)} K</span>`,
      `<span class="eval-delta-chip">Pump ${Math.round(s.p_in_bar)} bar</span>`,
    ].join("");
  }

  // ============================================================================
  // 4-Tab Dock & Analytical Sub-Chips
  // ============================================================================
  function renderChartSubchips() {
    if (state.tab === "hotgas") {
      chartSubchips.innerHTML = `
        <button class="chart-big-chip orange ${state.hotgasMode === "pressure" ? "active" : ""}" data-sub="pressure"><span>◈</span><span>GAS STATIC PRESSURE</span></button>
        <button class="chart-big-chip ${state.hotgasMode === "mach" ? "active" : ""}" data-sub="mach"><span>✦</span><span>MACH NUMBER</span></button>
      `;
      chartSubchips.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { state.hotgasMode = b.dataset.sub; renderChartSubchips(); }));
    } else if (state.tab === "coolant") {
      chartSubchips.innerHTML = `
        <button class="chart-big-chip ${state.coolantMode === "pressure" ? "active" : ""}" data-sub="pressure"><span>◈</span><span>PRESSURE &amp; MARGIN</span></button>
        <button class="chart-big-chip ${state.coolantMode === "kinematics" ? "active" : ""}" data-sub="kinematics"><span>⚡</span><span>VELOCITY &amp; COOLING RATE</span></button>
      `;
      chartSubchips.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => { state.coolantMode = b.dataset.sub; renderChartSubchips(); }));
    } else {
      chartSubchips.innerHTML = "";
    }
  }

  function setTab(nextTab) {
    state.tab = nextTab;
    document.querySelectorAll(".dock-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === nextTab));
    const isThruster = nextTab === "thruster";
    chartStage.classList.toggle("hidden", isThruster);
    if (!isThruster) {
      state.evalMode = false;
      renderChartSubchips();
      setTimeout(() => chartsRenderer.resize(), 10);
    }
    updateModeClasses();
  }

  // ============================================================================
  // 60–120 FPS Master Loop
  // ============================================================================
  function getBlendedData(now) {
    if (isBlindTuningActive() && state.blackBoxData) return state.blackBoxData;
    const curr = state.data;
    const prev = state.prevData;
    if (!curr) return null;
    if (!state.transActive || !prev) return curr;
    const raw = (now - state.transStart) / 480;
    if (raw >= 1.0) {
      state.transActive = false;
      updateGauges(curr.summary);
      return curr;
    }
    const ease = 1 - Math.pow(1 - raw, 3);
    const lerpArr = (a, b) => (a && b && a.length === b.length ? a.map((v, i) => v + (b[i] - v) * ease) : b);
    const out = { ...curr, summary: { ...curr.summary } };
    for (const k of ["Tw_max_K", "thrust_MN", "isp_s", "flux_max_MW", "Q_MW", "T_out_K", "dp_bar", "min_margin_bar", "p_in_bar", "cost_M", "pump_power_MW", "c_star"]) {
      if (typeof prev.summary[k] === "number" && typeof curr.summary[k] === "number") {
        out.summary[k] = prev.summary[k] + (curr.summary[k] - prev.summary[k]) * ease;
      }
    }
    for (const k of ["gas_T_K", "gas_P_bar", "mach", "Tw_gas_K", "Tw_cool_K", "T_cool_K", "cool_P_bar", "cool_v", "h_c_kW", "flux_MW", "coolant_gap_mm"]) {
      out[k] = lerpArr(prev[k], curr[k]);
    }
    updateGauges(out.summary);
    return out;
  }

  let lastTs = performance.now();
  function tick(now) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    state.time += dt;

    const targetEval = state.evalMode && state.tab === "thruster" ? 1.0 : 0.0;
    state.evalBlend += (targetEval - state.evalBlend) * (1 - Math.exp(-5.4 * dt));
    if (Math.abs(targetEval - state.evalBlend) < 0.001) state.evalBlend = targetEval;
    state.xrayBlend = 1.0 - state.evalBlend;

    const blended = getBlendedData(now);
    state.blindGeometryPreview = isBlindTuningActive() && !state.misCentered && state.tab === "thruster";
    thrusterRenderer.render(blended, state);
    if (state.tab !== "thruster" && blended) {
      chartsRenderer.render(
        blended,
        state.tab,
        state.tab === "hotgas" ? state.hotgasMode : state.coolantMode,
        getChartOverlay()
      );
    }
    requestAnimationFrame(tick);
  }

  // ============================================================================
  // Event Bindings — RELEASE-ONLY Slider Recalculation (`change` event)!
  // ============================================================================
  btnSfxToggle.addEventListener("click", () => {
    const next = !SoundEngine.isEnabled();
    SoundEngine.setEnabled(next);
    progress.sfxEnabled = next;
    saveProgress(progress);
    syncSfxUI();
    if (next) SoundEngine.click();
  });

  document.querySelectorAll(".app-mode-btn").forEach((b) => b.addEventListener("click", () => {
    SoundEngine.click();
    setAppMode(b.dataset.appMode);
  }));

  btnTutConfirm.addEventListener("click", () => { state.tutCentered = false; renderTutorialStep(); });
  btnTutSkip.addEventListener("click", () => {
    state.tutCentered = false;
    briefingBackdrop.classList.add("hidden");
    unlockAllModes(true);
    setAppMode("sandbox");
  });
  btnTutNext.addEventListener("click", () => {
    if (state.tutIndex < TUTORIAL_LESSONS.length - 1) {
      state.tutIndex += 1;
      state.tutCompletedStep = false;
      state.tutTaskDone = TUTORIAL_LESSONS[state.tutIndex].tasks.map(() => false);
      state.tutCentered = true;
      setEvalMode(false);
      renderTutorialStep();
    } else {
      state.tutCentered = false;
      briefingBackdrop.classList.add("hidden");
      unlockAllModes(true);
      setAppMode("missions");
    }
  });

  document.getElementById("btn-open-missions").addEventListener("click", openMissionModal);
  document.getElementById("btn-close-missions").addEventListener("click", closeMissionModal);
  document.getElementById("btn-mis-back").addEventListener("click", openMissionModal);
  document.getElementById("btn-mis-begin").addEventListener("click", () => { state.misCentered = false; renderMissionHudState(); });
  document.getElementById("btn-open-blackbox").addEventListener("click", () => {
    const m = getActiveMission();
    setTab(m && m.blackBoxTab ? m.blackBoxTab : "temps");
  });

  btnGameEval.addEventListener("click", commitSingleShotEvaluation);

  document.getElementById("btn-sm-adjust").addEventListener("click", () => {
    SoundEngine.click();
    adjustLastBuild();
  });
  document.getElementById("btn-sm-retry").addEventListener("click", () => {
    SoundEngine.click();
    scoreModal.classList.add("hidden");
    startMission(state.activeMissionId, true);
  });
  document.getElementById("btn-sm-command").addEventListener("click", () => {
    SoundEngine.click();
    scoreModal.classList.add("hidden");
    setEvalMode(false);
    openMissionModal();
  });

  document.querySelectorAll("#fuel-chips .tron-chip").forEach((b) => {
    b.addEventListener("click", () => {
      if (state.params.fuel === b.dataset.fuel) return;
      state.params.fuel = b.dataset.fuel;
      syncControlsFromParams();
      if (!isBlindTuningActive()) pushSolve();
    });
  });

  document.querySelectorAll("#gap-mode-chips .tron-chip").forEach((b) => {
    b.addEventListener("click", () => {
      if (state.params.gap_mode === b.dataset.gapMode) return;
      state.params.gap_mode = b.dataset.gapMode;
      syncControlsFromParams();
      if (!isBlindTuningActive()) pushSolve();
    });
  });

  // RELEASE-ONLY Slider Binding: `input` updates slider visuals smoothly; `change` solves on pointer release!
  const bindSlider = (el, key, parseFn = parseFloat) => {
    el.addEventListener("pointerdown", () => {
      state.isDraggingSlider = true;
      hideInputTooltip();
    });
    el.addEventListener("input", () => {
      state.params[key] = parseFn(el.value);
      syncControlsFromParams();
    });
    el.addEventListener("change", () => {
      state.isDraggingSlider = false;
      state.params[key] = parseFn(el.value);
      syncControlsFromParams();
      if (!isBlindTuningActive()) pushSolve();
    });
  };
  window.addEventListener("pointerup", () => { state.isDraggingSlider = false; });

  // Hover Tooltip Delegation for All Input Scrollers & Controls
  inputDashboard.addEventListener("mousemove", (e) => {
    const target = e.target.closest("[data-tooltip]");
    if (target && inputDashboard.contains(target)) {
      showInputTooltip(target.dataset.tooltip, target);
    } else {
      hideInputTooltip();
    }
  });
  inputDashboard.addEventListener("mouseleave", hideInputTooltip);
  inputDashboard.addEventListener("scroll", hideInputTooltip);
  bindSlider(slPc, "pc_bar", Number);
  bindSlider(slLiner, "liner_mm", parseFloat);
  bindSlider(slUniform, "uniform_gap_mm", parseFloat);
  bindSlider(slThroat, "throat_gap_mm", parseFloat);
  bindSlider(slBell, "bell_gap_mm", parseFloat);
  bindSlider(slMpin, "manual_pin_bar", Number);

  btnModeToggle.addEventListener("click", () => {
    if (state.tab !== "thruster") setTab("thruster");
    setEvalMode(!state.evalMode);
  });

  btnPin.addEventListener("click", () => {
    if (!state.data || isBlindTuningActive()) return;
    if (state.pinnedSummary) {
      state.pinnedSummary = null;
      btnPin.classList.remove("active");
      btnPinLabel.textContent = "PIN BASELINE";
    } else {
      state.pinnedSummary = { ...state.data.summary };
      btnPin.classList.add("active");
      btnPinLabel.textContent = "PINNED ✓";
    }
    updateGauges(state.data.summary);
  });

  document.querySelectorAll(".dock-tab").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));

  // ============================================================================
  // Receive Updated Data & Gauntlet Payloads from Streamlit
  // ============================================================================
  function onRenderPayload(args) {
    if (args.gauntlet && args.gauntlet_id && args.gauntlet_id !== state.lastHandledGauntletId) {
      state.lastHandledGauntletId = args.gauntlet_id;
      state.solving = false;
      solvePill.classList.remove("solving");
      solvePillText.textContent = "4-STAGE READY";
      runGauntletSequence(args.gauntlet);
      return;
    }
    if (args.gauntlet_preview && Array.isArray(args.gauntlet_preview)) {
      state.gauntletPreview = args.gauntlet_preview;
      if (isGauntletTuningActive()) {
        renderPreFlightGauntletStrip(getActiveMission());
      }
    }
    const newData = args.data;
    if (!newData || !newData.summary) return;
    state.solving = false;
    solvePill.classList.remove("solving");
    solvePillText.textContent = `${Math.round(newData.summary.elapsed_ms)} ms`;

    if (state.captureBlackBoxNext) {
      state.captureBlackBoxNext = false;
      state.blackBoxData = newData;
      state.data = newData;
      updateThermalDangerFX(newData.summary);
      return;
    }

    if (state.pendingBlindEval) {
      state.pendingBlindEval = false;
      state.prevData = state.blackBoxData || state.data;
      state.data = newData;
      state.transStart = performance.now();
      state.transActive = true;
      finishNonGauntletEval(getActiveMission());
      return;
    }

    if (state.data) {
      firePowerUpAnimations(state.data.summary, newData.summary);
      state.prevData = state.data;
      state.data = newData;
      state.transStart = performance.now();
      state.transActive = true;
    } else {
      state.data = newData;
      state.params = { ...state.params, ...newData.params };
      syncControlsFromParams();
      updateGauges(newData.summary);
    }

    checkTutorialObjective();
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (msg && msg.type === "streamlit:render" && msg.args) onRenderPayload(msg.args);
  });

  window.addEventListener("resize", () => StreamlitBridge.setFrameHeight());

  syncSfxUI();
  syncUnlockUI();
  syncControlsFromParams();
  setAppMode(state.appMode);
  updatePinVisibility();
  updateModeClasses();
  StreamlitBridge.ready();
  requestAnimationFrame(tick);
})();
