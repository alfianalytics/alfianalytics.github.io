/* global L, Chart */
(() => {
  const STATE = {
    data: null,
    kabGeo: null,
    kecGeo: null,
    region: "ALL",
    kab: "ALL",
    budget: "ALL",
    mapMetric: "med_m2",
    sortCol: "med_m2",
    sortAsc: false,
  };

  const COLORS = {
    mint: "#6EE7B7",
    sky: "#38BDF8",
    coral: "#FF6350",
    amber: "#FBBF24",
    indigo: "#818CF8",
    grid: "#1E293B",
    border: "#334155",
    text: "#F8FAFC",
    muted: "#94A3B8",
  };

  const PALETTE_STOPS = [
    [0.0, [20, 41, 61]],
    [0.2, [21, 94, 117]],
    [0.45, [45, 212, 191]],
    [0.68, [251, 191, 36]],
    [0.86, [255, 99, 80]],
    [1.0, [225, 29, 72]],
  ];

  let map, kecLayer, kabLayer;
  let charts = {};
  const kecPolygonBounds = {};

  Chart.defaults.color = COLORS.muted;
  Chart.defaults.font.family = "'Archivo', sans-serif";

  function median(arr) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  function quantile(arr, q) {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    const pos = (s.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    return s[base + 1] !== undefined ? s[base] + rest * (s[base + 1] - s[base]) : s[base];
  }

  function fmtPrice(m) {
    if (m == null || isNaN(m)) return "—";
    if (m >= 1) return `Rp ${m.toFixed(2).replace(".", ",")} M`;
    return `Rp ${Math.round(m * 1000)} Jt`;
  }

  function fmtIdr(val) {
    if (val >= 1e9) return `Rp ${(val / 1e9).toFixed(2).replace(".", ",")} M`;
    return `Rp ${(val / 1e6).toFixed(2).replace(".", ",")} Jt`;
  }

  function fmtNum(n) {
    return new Intl.NumberFormat("id-ID").format(Math.round(n));
  }

  function interpColor(t) {
    const clamped = Math.max(0, Math.min(1, t));
    for (let i = 0; i < PALETTE_STOPS.length - 1; i++) {
      const [t0, c0] = PALETTE_STOPS[i];
      const [t1, c1] = PALETTE_STOPS[i + 1];
      if (clamped >= t0 && clamped <= t1) {
        const f = (clamped - t0) / (t1 - t0);
        const r = Math.round(c0[0] + f * (c1[0] - c0[0]));
        const g = Math.round(c0[1] + f * (c1[1] - c0[1]));
        const b = Math.round(c0[2] + f * (c1[2] - c0[2]));
        return `rgb(${r},${g},${b})`;
      }
    }
    return "rgb(225,29,72)";
  }

  function kprMonthly(priceIdr, dpPct, annualRatePct, years) {
    const principal = priceIdr * (1 - dpPct / 100);
    const r = (annualRatePct / 100) / 12;
    const n = years * 12;
    if (r === 0) return principal / n;
    return principal * (r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);
  }

  function getRegionOfKab(kabName) {
    const row = STATE.data.kab_summary.find((k) => k.kab === kabName);
    return row ? row.reg : "";
  }

  function getFilteredListings() {
    const { kab_names, listings } = STATE.data;
    let bMin = 0, bMax = 1e9;
    if (STATE.budget !== "ALL") {
      const [a, b] = STATE.budget.split("-").map(Number);
      bMin = a;
      bMax = b;
    }
    return listings.filter((row) => {
      const kabName = kab_names[row[0]];
      const reg = getRegionOfKab(kabName);
      if (STATE.region !== "ALL" && reg !== STATE.region) return false;
      if (STATE.kab !== "ALL" && kabName !== STATE.kab) return false;
      const p = row[2];
      if (p < bMin || p >= bMax) return false;
      return true;
    });
  }

  function populateDropdowns() {
    const kabSelect = document.getElementById("kabSelect");
    const simKab = document.getElementById("simKab");
    const sortedKabs = [...STATE.data.kab_summary].sort((a, b) => a.kab.localeCompare(b.kab));

    kabSelect.innerHTML = '<option value="ALL">Semua Kab/Kota</option>';
    simKab.innerHTML = "";
    sortedKabs.forEach((k) => {
      const opt = document.createElement("option");
      opt.value = k.kab;
      opt.textContent = `${k.kab} (${k.reg})`;
      kabSelect.appendChild(opt);

      const sopt = document.createElement("option");
      sopt.value = k.kab;
      sopt.textContent = `${k.kab} — UMK Rp ${(k.umk / 1e6).toFixed(2)} Jt`;
      if (k.kab === "Klaten") sopt.selected = true;
      simKab.appendChild(sopt);
    });
  }

  function updateKabSelectVisibility() {
    const kabSelect = document.getElementById("kabSelect");
    Array.from(kabSelect.options).forEach((opt) => {
      if (opt.value === "ALL") return;
      const reg = getRegionOfKab(opt.value);
      opt.hidden = STATE.region !== "ALL" && reg !== STATE.region;
    });
    if (STATE.kab !== "ALL" && STATE.region !== "ALL" && getRegionOfKab(STATE.kab) !== STATE.region) {
      STATE.kab = "ALL";
      kabSelect.value = "ALL";
    }
  }

  // -------------------------------------------------------------------------
  // 1. KPI Strip
  // -------------------------------------------------------------------------
  function renderKPIs(rows) {
    const n = rows.length;
    document.getElementById("kpiN").textContent = fmtNum(n);

    let scopeTxt = "DIY + Solo Raya";
    if (STATE.kab !== "ALL") scopeTxt = STATE.kab;
    else if (STATE.region !== "ALL") scopeTxt = STATE.region;
    document.getElementById("kpiNSub").textContent = `${scopeTxt}${STATE.budget !== "ALL" ? " (Terfilter)" : ""}`;

    if (!n) {
      ["kpiMedP", "kpiMedM2", "kpiPct500", "kpiSpecs"].forEach((id) => {
        document.getElementById(id).textContent = "—";
      });
      return;
    }

    const prices = rows.map((r) => r[2]);
    const m2s = rows.map((r) => r[5]).filter((v) => v != null);
    const lts = rows.map((r) => r[3]).filter((v) => v != null);
    const lbs = rows.map((r) => r[4]).filter((v) => v != null);

    const medP = median(prices);
    const p25P = quantile(prices, 0.25);
    const p75P = quantile(prices, 0.75);
    const medM2 = median(m2s);
    const pct500 = (prices.filter((p) => p < 0.5).length / n) * 100;

    document.getElementById("kpiMedP").textContent = fmtPrice(medP);
    document.getElementById("kpiP25P75").textContent = `IQR: ${fmtPrice(p25P)} – ${fmtPrice(p75P)}`;
    document.getElementById("kpiMedM2").textContent = medM2 ? `Rp ${medM2.toFixed(1).replace(".", ",")} Jt` : "—";
    document.getElementById("kpiPct500").textContent = `${pct500.toFixed(1)}%`;
    document.getElementById("kpiSpecs").textContent = `${Math.round(median(lts) || 0)} / ${Math.round(median(lbs) || 0)} m²`;
  }

  // -------------------------------------------------------------------------
  // 2. Interactive Leaflet Map
  // -------------------------------------------------------------------------
  function getMetricConfig() {
    if (STATE.mapMetric === "med_p") {
      return {
        title: "MEDIAN HARGA RUMAH (Rp Miliar)",
        min: 0.4,
        max: 4.5,
        ticks: ["0.4M", "1.4M", "2.5M", "3.5M", "4.5M+"],
        fmt: (v) => fmtPrice(v),
        reverse: false,
      };
    }
    if (STATE.mapMetric === "pct_500") {
      return {
        title: "PORSI RUMAH < Rp 500 JUTA (%)",
        min: 0,
        max: 60,
        ticks: ["0%", "15%", "30%", "45%", "60%+"],
        fmt: (v) => `${v.toFixed(1)}%`,
        reverse: true,
      };
    }
    return {
      title: "MEDIAN HARGA / m² TANAH (Rp Juta)",
      min: 2.5,
      max: 16.0,
      ticks: ["2.5", "6", "9", "12.5", "16+ jt"],
      fmt: (v) => `Rp ${v.toFixed(1)} Jt/m²`,
      reverse: false,
    };
  }

  function initMap() {
    map = L.map("map", { zoomControl: true, attributionControl: true }).setView([-7.73, 110.62], 10);

    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap | GADM 4.1",
      className: "dark-osm-tiles",
      maxZoom: 16,
      minZoom: 8,
    }).addTo(map);

    kecLayer = L.geoJSON(STATE.kecGeo, {
      style: styleKecFeature,
      onEachFeature: (feature, layer) => {
        const key = `${feature.properties.kab}__${feature.properties.kec}`;
        kecPolygonBounds[key] = layer.getBounds();
        layer.on({
          mouseover: (e) => {
            e.target.setStyle({ weight: 2.0, color: "#F8FAFC", fillOpacity: 0.92 });
            updateInspector(feature.properties);
          },
          mouseout: (e) => {
            kecLayer.resetStyle(e.target);
          },
          click: (e) => {
            map.fitBounds(e.target.getBounds(), { padding: [30, 30], maxZoom: 13 });
            updateInspector(feature.properties);
          },
        });
      },
    }).addTo(map);

    kabLayer = L.geoJSON(STATE.kabGeo, {
      style: (f) => ({
        color: f.properties.region_group === "DIY" ? "rgba(110,231,183,0.65)" : "rgba(56,189,248,0.65)",
        weight: 1.6,
        fillOpacity: 0,
        interactive: false,
      }),
    }).addTo(map);

    // Jogja - Klaten - Solo corridor line
    L.polyline(
      [
        [-7.7829, 110.3670],
        [-7.7520, 110.4910],
        [-7.7050, 110.6020],
        [-7.5560, 110.7420],
        [-7.5714, 110.8286],
      ],
      { color: COLORS.amber, weight: 2, dashArray: "6 5", opacity: 0.85 }
    ).addTo(map);

    renderMapLegend();
  }

  function styleKecFeature(feature) {
    const p = feature.properties;
    const cfg = getMetricConfig();
    const inRegion = STATE.region === "ALL" || p.reg === STATE.region;
    const inKab = STATE.kab === "ALL" || p.kab === STATE.kab;

    if (!inRegion || !inKab) {
      return { fillColor: "#0F172A", fillOpacity: 0.25, color: "#1E293B", weight: 0.5 };
    }

    const val = p[STATE.mapMetric];
    if (p.n < 3 || val == null) {
      return { fillColor: "#172033", fillOpacity: 0.55, color: "#27354D", weight: 0.6 };
    }

    let t = (val - cfg.min) / (cfg.max - cfg.min);
    if (cfg.reverse) t = 1 - t;
    return {
      fillColor: interpColor(t),
      fillOpacity: 0.78,
      color: "#0F172A",
      weight: 0.8,
    };
  }

  function refreshMapStyles() {
    if (!kecLayer) return;
    kecLayer.setStyle(styleKecFeature);
    renderMapLegend();

    if (STATE.kab !== "ALL") {
      const targetLayer = kabLayer.getLayers().find((l) => l.feature.properties.std_name === STATE.kab);
      if (targetLayer) map.fitBounds(targetLayer.getBounds(), { padding: [20, 20] });
    } else if (STATE.region === "DIY") {
      map.setView([-7.84, 110.40], 10);
    } else if (STATE.region === "Solo Raya") {
      map.setView([-7.65, 110.82], 10);
    } else {
      map.setView([-7.73, 110.62], 10);
    }
  }

  function renderMapLegend() {
    const cfg = getMetricConfig();
    document.getElementById("legendTitle").textContent = cfg.title;
    const bar = document.getElementById("legendBar");
    const stops = cfg.reverse
      ? "linear-gradient(90deg, #E11D48, #FF6350, #FBBF24, #2DD4BF, #155E75)"
      : "linear-gradient(90deg, #155E75, #2DD4BF, #FBBF24, #FF6350, #E11D48)";
    bar.style.background = stops;
    document.getElementById("legendTicks").innerHTML = cfg.ticks.map((t) => `<span>${t}</span>`).join("");
  }

  function updateInspector(p) {
    const el = document.getElementById("mapInspector");
    const kabRow = STATE.data.kab_summary.find((k) => k.kab === p.kab);
    const umkM = kabRow ? kabRow.umk / 1e6 : 2.5;
    const badgeCls = p.reg === "DIY" ? "text-mint" : "text-sky";

    if (p.n < 3 || p.med_m2 == null) {
      el.innerHTML = `
        <div class="mono ${badgeCls}" style="font-size:10px;font-weight:700;">${p.kab.toUpperCase()}</div>
        <div style="font-size:14px;font-weight:700;margin:2px 0;">Kec. ${p.kec}</div>
        <div style="color:var(--text-sec);font-size:11.5px;">Sampel terbatas (n = ${p.n} listing)</div>
      `;
      return;
    }

    const blnPerM2 = (p.med_m2 / umkM).toFixed(1);
    el.innerHTML = `
      <div class="mono ${badgeCls}" style="font-size:10px;font-weight:700;">${p.kab.toUpperCase()} &bull; n=${p.n}</div>
      <div style="font-size:14.5px;font-weight:700;margin:2px 0 6px;">Kec. ${p.kec}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 10px;font-size:11.5px;">
        <span style="color:var(--text-sec);">Harga/m² LT:</span><strong class="mono text-amber">Rp ${p.med_m2.toFixed(1)} Jt</strong>
        <span style="color:var(--text-sec);">Median Total:</span><strong class="mono">${fmtPrice(p.med_p)}</strong>
        <span style="color:var(--text-sec);">&lt; Rp 500 Jt:</span><strong class="mono text-mint">${p.pct_500.toFixed(0)}%</strong>
        <span style="color:var(--text-sec);">Beban UMK/m²:</span><strong class="mono text-coral">${blnPerM2} bln</strong>
      </div>
    `;
  }

  function renderSideRankings() {
    let elig = STATE.data.kec_summary.filter((r) => r.n >= 15 && r.med_m2 != null);
    if (STATE.region !== "ALL") elig = elig.filter((r) => r.reg === STATE.region);
    if (STATE.kab !== "ALL") elig = elig.filter((r) => r.kab === STATE.kab);

    if (!elig.length) {
      elig = STATE.data.kec_summary.filter((r) => r.n >= 3 && r.med_m2 != null && (STATE.kab === "ALL" || r.kab === STATE.kab));
    }

    const sorted = [...elig].sort((a, b) => b.med_m2 - a.med_m2);
    const maxV = sorted.length ? sorted[0].med_m2 : 16;

    const renderList = (elId, items, barColor) => {
      document.getElementById(elId).innerHTML = items
        .map((r, i) => {
          const pct = Math.min(100, (r.med_m2 / maxV) * 100);
          const colReg = r.reg === "DIY" ? COLORS.mint : COLORS.sky;
          return `
            <div class="rank-row" data-kab="${r.kab}" data-kec="${r.kec}">
              <span class="rank-num mono">${String(i + 1).padStart(2, "0")}</span>
              <div>
                <div class="rank-name">${r.kec}</div>
                <div class="rank-meta" style="color:${colReg}">${r.kab} &bull; n=${r.n}</div>
              </div>
              <div class="mini-bar-bg"><div class="mini-bar-fill" style="width:${pct}%;background:${barColor}"></div></div>
              <div class="rank-val mono">Rp ${r.med_m2.toFixed(1)} Jt</div>
            </div>
          `;
        })
        .join("");

      document.querySelectorAll(`#${elId} .rank-row`).forEach((el) => {
        el.addEventListener("click", () => {
          const b = kecPolygonBounds[`${el.dataset.kab}__${el.dataset.kec}`];
          if (b && map) map.fitBounds(b, { padding: [30, 30], maxZoom: 13 });
        });
      });
    };

    renderList("topKecList", sorted.slice(0, 8), COLORS.coral);
    renderList("botKecList", sorted.slice(-5).reverse(), COLORS.mint);
  }

  // -------------------------------------------------------------------------
  // 3. Simulator Kopi vs UMK vs KPR
  // -------------------------------------------------------------------------
  function runSimulator() {
    const kabName = document.getElementById("simKab").value;
    const baseIncome = Number(document.getElementById("simIncome").value);
    const isDual = document.getElementById("simDual").checked;
    const effIncome = isDual ? baseIncome * 2 : baseIncome;
    const coffeeDay = Number(document.getElementById("simCoffee").value);
    const dp = Number(document.getElementById("simDp").value) || 0;
    const tenor = Number(document.getElementById("simTenor").value) || 20;
    const rate = Number(document.getElementById("simRate").value) || 7.5;

    document.getElementById("lblIncome").textContent = `${fmtIdr(baseIncome)}${isDual ? ` (2× = ${fmtIdr(effIncome)})` : ""}`;
    document.getElementById("lblCoffee").textContent = `Rp ${fmtNum(coffeeDay)}`;

    const kabInfo = STATE.data.kab_summary.find((k) => k.kab === kabName);
    const kabIdx = STATE.data.kab_names.indexOf(kabName);
    const rows = STATE.data.listings.filter((r) => r[0] === kabIdx);

    const medP_idr = kabInfo.med_p * 1e9;
    const p25P_idr = kabInfo.p25_p * 1e9;
    const medM2_idr = kabInfo.med_m2 * 1e6;

    const pirMed = medP_idr / (effIncome * 12);
    const pirP25 = p25P_idr / (effIncome * 12);
    document.getElementById("simPirVal").textContent = `${pirMed.toFixed(1)} thn`;
    document.getElementById("simPirNote").textContent = `Rumah median ${fmtPrice(kabInfo.med_p)} • Kuartil bawah P25 (${fmtPrice(kabInfo.p25_p)}) = ${pirP25.toFixed(1)} thn gaji`;

    const coffeeYear = coffeeDay * 30 * 12;
    const yrsCoffee = medP_idr / coffeeYear;
    const cups1m2 = Math.round(medM2_idr / coffeeDay);
    document.getElementById("simCoffeeVal").textContent = `${Math.round(yrsCoffee)} thn`;
    document.getElementById("simCoffeeNote").textContent = `Puasa ngopi untuk rumah median • 1 m² tanah = ${fmtNum(cups1m2)} gelas kopi (Rp ${(medM2_idr / 1e6).toFixed(1)} Jt/m²)`;

    const maxSafeMonthly = effIncome * 0.30;
    let safeCount = 0;
    rows.forEach((r) => {
      const m = kprMonthly(r[2] * 1e9, dp, rate, tenor);
      if (m <= maxSafeMonthly) safeCount++;
    });
    const safePct = rows.length ? (safeCount / rows.length) * 100 : 0;
    const kprP25 = kprMonthly(p25P_idr, dp, rate, tenor);

    document.getElementById("simKprShare").textContent = `${safePct.toFixed(1)}%`;
    document.getElementById("simKprNote").textContent = `${fmtNum(safeCount)} dari ${fmtNum(rows.length)} rumah lolos batas aman Rp ${(maxSafeMonthly / 1e6).toFixed(2)} Jt/bln • Cicilan P25 = ${fmtIdr(kprP25)}/bln`;
  }

  // -------------------------------------------------------------------------
  // 4. Charts (Chart.js)
  // -------------------------------------------------------------------------
  function renderUmkChart() {
    const sorted = [...STATE.data.kab_summary].sort((a, b) => b.pir - a.pir);
    const ctx = document.getElementById("chartUmk");
    if (charts.umk) charts.umk.destroy();
    charts.umk = new Chart(ctx, {
      type: "bar",
      data: {
        labels: sorted.map((k) => k.kab.replace("Kota ", "Kt. ")),
        datasets: [
          {
            label: "Rumah P25 (25% Termurah)",
            data: sorted.map((k) => k.pir_p25),
            backgroundColor: sorted.map((k) => (k.reg === "DIY" ? "rgba(110,231,183,0.45)" : "rgba(56,189,248,0.45)")),
            borderColor: sorted.map((k) => (k.reg === "DIY" ? COLORS.mint : COLORS.sky)),
            borderWidth: 1,
          },
          {
            label: "Rumah Median",
            data: sorted.map((k) => k.pir),
            backgroundColor: sorted.map((k) => (k.reg === "DIY" ? COLORS.mint : COLORS.sky)),
          },
        ],
      },
      options: {
        indexAxis: "y",
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: COLORS.muted, boxWidth: 12 } },
          tooltip: {
            callbacks: {
              label: (c) => `${c.dataset.label}: ${c.raw.toFixed(1)} tahun gaji UMK 2026`,
            },
          },
        },
        scales: {
          x: {
            grid: { color: COLORS.grid },
            title: { display: true, text: "Tahun Gaji UMK Penuh (100% ditabung)", color: COLORS.muted },
          },
          y: { grid: { display: false }, ticks: { color: COLORS.text, font: { size: 11 } } },
        },
      },
    });
  }

  function renderTwinPeakChart() {
    const t = STATE.data.transect;
    const ctx = document.getElementById("chartTwinPeak");
    if (charts.twin) charts.twin.destroy();
    charts.twin = new Chart(ctx, {
      type: "line",
      data: {
        labels: t.map((x) => `${x.lng.toFixed(2)}°BT`),
        datasets: [
          {
            label: "P75 (Atas)",
            data: t.map((x) => x.p75),
            borderColor: "transparent",
            backgroundColor: "rgba(251,191,36,0.14)",
            pointRadius: 0,
            fill: "+2",
            tension: 0.3,
          },
          {
            label: "Median Harga / m² LT",
            data: t.map((x) => x.med),
            borderColor: COLORS.amber,
            backgroundColor: COLORS.amber,
            borderWidth: 2.5,
            pointRadius: 3.5,
            tension: 0.3,
          },
          {
            label: "P25 (Bawah)",
            data: t.map((x) => x.p25),
            borderColor: "transparent",
            pointRadius: 0,
            fill: false,
            tension: 0.3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            labels: {
              filter: (item) => item.text === "Median Harga / m² LT",
              color: COLORS.text,
            },
          },
          tooltip: {
            callbacks: {
              afterTitle: (items) => {
                const lng = t[items[0].dataIndex].lng;
                if (Math.abs(lng - 110.37) < 0.05) return "📍 Zona Puncak Jogja";
                if (Math.abs(lng - 110.60) < 0.07) return "📍 Lembah Harga Klaten";
                if (Math.abs(lng - 110.83) < 0.05) return "📍 Zona Puncak Solo";
                return "";
              },
              label: (c) => `${c.dataset.label}: Rp ${c.raw.toFixed(1)} Jt/m²`,
            },
          },
        },
        scales: {
          x: {
            grid: { color: COLORS.grid },
            ticks: { maxTicksLimit: 8 },
            title: { display: true, text: "Barat (Kulon Progo) → Jogja (110.37°) → Klaten (110.60°) → Solo (110.83°) → Timur", color: COLORS.muted, font: { size: 11 } },
          },
          y: {
            grid: { color: COLORS.grid },
            beginAtZero: true,
            title: { display: true, text: "Rp Juta / m² Tanah", color: COLORS.muted },
          },
        },
      },
    });
  }

  function renderVfmChart(filteredRows) {
    const { kab_names } = STATE.data;
    const byKab = {};
    filteredRows.forEach((r) => {
      const k = kab_names[r[0]];
      if (!byKab[k]) byKab[k] = { lts: [], lbs: [] };
      if (r[3] != null) byKab[k].lts.push(r[3]);
      if (r[4] != null) byKab[k].lbs.push(r[4]);
    });

    const stats = Object.entries(byKab)
      .map(([kab, obj]) => ({
        kab,
        reg: getRegionOfKab(kab),
        n: obj.lts.length,
        medLt: median(obj.lts),
        medLb: median(obj.lbs),
      }))
      .filter((x) => x.n >= 10 && x.medLt != null)
      .sort((a, b) => b.medLt - a.medLt);

    const bTxt = document.getElementById("budgetSelect").selectedOptions[0].textContent;
    document.getElementById("vfmTitle").textContent = `Uji Daya Beli (${bTxt}): Dapat Luas Berapa m²?`;
    document.getElementById("vfmSub").textContent = `Median LT vs LB per kab/kota dengan sampel n ≥ 10 (${stats.length} kab/kota tampil)`;

    const ctx = document.getElementById("chartVfm");
    if (charts.vfm) charts.vfm.destroy();
    charts.vfm = new Chart(ctx, {
      type: "bar",
      data: {
        labels: stats.map((s) => s.kab.replace("Kota ", "Kt. ")),
        datasets: [
          {
            label: "Median Luas Tanah (m²)",
            data: stats.map((s) => Math.round(s.medLt)),
            backgroundColor: stats.map((s) => (s.reg === "DIY" ? COLORS.mint : COLORS.sky)),
          },
          {
            label: "Median Luas Bangunan (m²)",
            data: stats.map((s) => Math.round(s.medLb || 0)),
            backgroundColor: stats.map((s) => (s.reg === "DIY" ? "rgba(110,231,183,0.38)" : "rgba(56,189,248,0.38)")),
            borderColor: COLORS.text,
            borderWidth: 0.7,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { labels: { color: COLORS.muted, boxWidth: 12 } },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: COLORS.text, font: { size: 11 } } },
          y: { grid: { color: COLORS.grid }, beginAtZero: true, title: { display: true, text: "Luas (m²)", color: COLORS.muted } },
        },
      },
    });
  }

  function renderKabRankChart() {
    let list = [...STATE.data.kab_summary];
    if (STATE.region !== "ALL") list = list.filter((k) => k.reg === STATE.region);
    list.sort((a, b) => b.med_m2 - a.med_m2);

    const ctx = document.getElementById("chartKabRank");
    if (charts.kabRank) charts.kabRank.destroy();
    charts.kabRank = new Chart(ctx, {
      type: "bar",
      data: {
        labels: list.map((k) => `${k.kab} (n=${k.n})`),
        datasets: [
          {
            label: "Median Harga / m² Tanah (Rp Jt)",
            data: list.map((k) => k.med_m2),
            backgroundColor: list.map((k) => (k.reg === "DIY" ? COLORS.mint : COLORS.sky)),
            yAxisID: "y",
          },
          {
            label: "Porsi Rumah < Rp 500 Jt (%)",
            data: list.map((k) => k.pct_500),
            type: "line",
            borderColor: COLORS.amber,
            backgroundColor: COLORS.amber,
            borderWidth: 2.5,
            pointRadius: 4.5,
            yAxisID: "y1",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { labels: { color: COLORS.text, boxWidth: 14 } } },
        scales: {
          x: { grid: { display: false }, ticks: { color: COLORS.text, font: { size: 11 } } },
          y: {
            position: "left",
            grid: { color: COLORS.grid },
            title: { display: true, text: "Median Harga / m² (Rp Juta)", color: COLORS.muted },
          },
          y1: {
            position: "right",
            grid: { drawOnChartArea: false },
            min: 0,
            max: 60,
            title: { display: true, text: "% Listing < Rp 500 Jt", color: COLORS.amber },
          },
        },
      },
    });
  }

  // -------------------------------------------------------------------------
  // 5. Searchable & Sortable Kecamatan Table
  // -------------------------------------------------------------------------
  function renderKecTable() {
    const q = document.getElementById("kecSearch").value.trim().toLowerCase();
    const min10 = document.getElementById("kecMinSample").checked;

    let rows = STATE.data.kec_summary.filter((r) => {
      if (STATE.region !== "ALL" && r.reg !== STATE.region) return false;
      if (STATE.kab !== "ALL" && r.kab !== STATE.kab) return false;
      if (min10 && r.n < 10) return false;
      if (q && !r.kec.toLowerCase().includes(q) && !r.kab.toLowerCase().includes(q)) return false;
      return true;
    });

    rows.sort((a, b) => {
      const av = a[STATE.sortCol] ?? -1;
      const bv = b[STATE.sortCol] ?? -1;
      if (typeof av === "string") return STATE.sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      return STATE.sortAsc ? av - bv : bv - av;
    });

    document.getElementById("kecCountInfo").textContent = `${rows.length} kecamatan ditampilkan`;
    document.getElementById("kecTableBody").innerHTML = rows
      .map((r) => {
        const badge = r.reg === "DIY" ? '<span class="badge badge-diy">DIY</span>' : '<span class="badge badge-solo">SOLO</span>';
        return `
          <tr style="cursor:pointer;" data-kab="${r.kab}" data-kec="${r.kec}">
            <td><strong>${r.kec}</strong></td>
            <td>${r.kab}</td>
            <td>${badge}</td>
            <td class="num">${r.n}</td>
            <td class="num text-amber"><strong>${r.med_m2 != null ? `Rp ${r.med_m2.toFixed(1)} Jt` : "—"}</strong></td>
            <td class="num">${fmtPrice(r.med_p)}</td>
            <td class="num">${r.med_lt != null ? `${r.med_lt} m²` : "—"}</td>
            <td class="num">${r.med_lb != null ? `${r.med_lb} m²` : "—"}</td>
            <td class="num text-mint">${r.pct_500.toFixed(1)}%</td>
          </tr>
        `;
      })
      .join("");

    document.querySelectorAll("#kecTableBody tr").forEach((tr) => {
      tr.addEventListener("click", () => {
        const b = kecPolygonBounds[`${tr.dataset.kab}__${tr.dataset.kec}`];
        if (b && map) {
          document.getElementById("map").scrollIntoView({ behavior: "smooth", block: "center" });
          map.fitBounds(b, { padding: [30, 30], maxZoom: 13 });
        }
      });
    });
  }

  function updateAllViews() {
    const filtered = getFilteredListings();
    renderKPIs(filtered);
    refreshMapStyles();
    renderSideRankings();
    renderVfmChart(filtered);
    renderKabRankChart();
    renderKecTable();
  }

  function wireEvents() {
    document.querySelectorAll("#regionPills .pill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#regionPills .pill-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        STATE.region = btn.dataset.region;
        updateKabSelectVisibility();
        updateAllViews();
      });
    });

    document.getElementById("kabSelect").addEventListener("change", (e) => {
      STATE.kab = e.target.value;
      updateAllViews();
    });

    document.getElementById("budgetSelect").addEventListener("change", (e) => {
      STATE.budget = e.target.value;
      updateAllViews();
    });

    document.querySelectorAll("#mapMetricPills .pill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#mapMetricPills .pill-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        STATE.mapMetric = btn.dataset.metric;
        refreshMapStyles();
      });
    });

    // Simulator events
    ["simKab", "simIncome", "simDual", "simCoffee", "simDp", "simTenor", "simRate"].forEach((id) => {
      document.getElementById(id).addEventListener("input", () => {
        if (id === "simKab") {
          const info = STATE.data.kab_summary.find((k) => k.kab === document.getElementById("simKab").value);
          if (info) document.getElementById("simIncome").value = info.umk;
        }
        runSimulator();
      });
    });

    document.getElementById("btnUseUmk").addEventListener("click", () => {
      const info = STATE.data.kab_summary.find((k) => k.kab === document.getElementById("simKab").value);
      if (info) {
        document.getElementById("simIncome").value = info.umk;
        runSimulator();
      }
    });

    // Table search & sort
    document.getElementById("kecSearch").addEventListener("input", renderKecTable);
    document.getElementById("kecMinSample").addEventListener("change", renderKecTable);
    document.querySelectorAll("thead th[data-sort]").forEach((th) => {
      th.addEventListener("click", () => {
        const col = th.dataset.sort;
        if (STATE.sortCol === col) STATE.sortAsc = !STATE.sortAsc;
        else {
          STATE.sortCol = col;
          STATE.sortAsc = col === "kec" || col === "kab" || col === "reg";
        }
        renderKecTable();
      });
    });
  }

  async function init() {
    const [dataRes, kabRes, kecRes] = await Promise.all([
      fetch("./data.json"),
      fetch("./kabkota.geojson"),
      fetch("./kecamatan.geojson"),
    ]);
    STATE.data = await dataRes.json();
    STATE.kabGeo = await kabRes.json();
    STATE.kecGeo = await kecRes.json();

    populateDropdowns();
    initMap();
    renderUmkChart();
    renderTwinPeakChart();
    wireEvents();
    updateAllViews();
    runSimulator();
  }

  init().catch((err) => {
    console.error(err);
    document.getElementById("kpiNSub").textContent = "Gagal memuat data dashboard.";
  });
})();
