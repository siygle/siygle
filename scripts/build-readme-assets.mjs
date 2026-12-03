#!/usr/bin/env node
/**
 * Generates Omarchy-styled Hyprland tiling-WM SVG dashboard cards (dark & light)
 * for siygle's GitHub profile README. Zero external dependencies (Node built-ins only).
 *
 * Usage:
 *   node scripts/build-readme-assets.mjs          # Render SVGs from data/*.json
 *   node scripts/build-readme-assets.mjs --sync   # Refresh live GitHub telemetry first
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const ASSETS_DIR = path.join(ROOT, "assets");

const FONT_MONO =
  "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace";

/**
 * Omarchy Catppuccin Latte palette synced from siygle/emdash-theme-omarchy.
 */
const PALETTE = {
  id: "catppuccin-latte",
  desktop: "#d7d8dc",
  window: "#eff1f5",
  titlebar: "#e3e4e8",
  track: "#dce0e8",
  selection: "#ccd0da",
  activeBorder: "#1e66f5",
  inactiveBorder: "#acb0be",
  fg: "#4c4f69",
  fgBright: "#303347",
  fgMuted: "#7c7f93",
  fgSubtle: "#5c5f77",
  accent: "#1e66f5",
  red: "#d20f39",
  green: "#40a02b",
  yellow: "#df8e1d",
  orange: "#d84e2b",
  blue: "#1e66f5",
  magenta: "#8839ef",
  cyan: "#179299",
  barDim: "#9ca0b0",
  dotOpacity: "0.55",
};

function esc(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function roleColor(palette, role) {
  return palette[role] || palette.accent;
}

function formatDateUTC8(date = new Date()) {
  const tw = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return tw.toISOString().slice(0, 10);
}

/**
 * Optional live GitHub sync (--sync):
 * Fetches recent commits by `siygle` via GitHub Search API, updates:
 *  - hourly UTC+8 distribution in data/chart.json (when chart uses hourly-pulse)
 *  - trailer-detected agent commit counts (preserving manual floor/overrides)
 */
async function syncFromGitHub(agentsData, chartData) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "siygle-omarchy-profile-builder",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const commits = [];
  for (let page = 1; page <= 4; page++) {
    const url = `https://api.github.com/search/commits?q=author:siygle&sort=author-date&order=desc&per_page=100&page=${page}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      console.warn(`GitHub API page ${page} returned ${res.status}; keeping cached data.`);
      break;
    }
    const json = await res.json();
    if (!json.items || json.items.length === 0) break;
    commits.push(...json.items);
  }

  if (commits.length === 0) {
    console.warn("No commits fetched; skipping data mutation.");
    return;
  }

  // 1. Update hourly pulse chart if configured for hourly-pulse
  if (chartData.command && chartData.command.includes("hourly-pulse")) {
    const hours = new Array(24).fill(0);
    for (const item of commits) {
      const iso = item?.commit?.author?.date;
      if (!iso) continue;
      const d = new Date(iso);
      const twHour = (d.getUTCHours() + 8) % 24;
      hours[twHour]++;
    }
    chartData.values = hours;
    const total = hours.reduce((a, b) => a + b, 0) || 1;
    let peakHour = 0;
    for (let i = 1; i < 24; i++) {
      if (hours[i] > hours[peakHour]) peakHour = i;
    }
    const nightOwl = hours[22] + hours[23] + hours[0] + hours[1];
    const nightPct = Math.round((nightOwl / total) * 100);
    if (Array.isArray(chartData.metrics) && chartData.metrics.length >= 2) {
      chartData.metrics[0].value = `${String(peakHour).padStart(2, "0")}:00`;
      chartData.metrics[0].sub = `${hours[peakHour]} commits`;
      chartData.metrics[1].value = `${nightPct}%`;
      if (chartData.metrics.length >= 3 && chartData.metrics[2].label === "SAMPLE") {
        chartData.metrics[2].value = String(total);
      }
    }
    fs.writeFileSync(
      path.join(DATA_DIR, "chart.json"),
      JSON.stringify(chartData, null, 2) + "\n",
      "utf8",
    );
  }

  // 2. Count trailer-attributed commits (only overrides drivers with `autoSync: true`)
  const detected = Object.create(null);
  for (const item of commits) {
    const msg = (item?.commit?.message || "").toLowerCase();
    for (const driver of agentsData.drivers) {
      if (!driver.matchers || driver.isManual) continue;
      if (driver.matchers.some((m) => msg.includes(m.toLowerCase()))) {
        detected[driver.id] = (detected[driver.id] || 0) + 1;
        break;
      }
    }
  }
  let changed = false;
  for (const driver of agentsData.drivers) {
    if (driver.autoSync && typeof detected[driver.id] === "number") {
      driver.count = detected[driver.id];
      changed = true;
    }
  }
  if (changed) {
    fs.writeFileSync(
      path.join(DATA_DIR, "agents.json"),
      JSON.stringify(agentsData, null, 2) + "\n",
      "utf8",
    );
  }
}

function renderChartSVG(chart, p) {
  const values = chart.values || [];
  const maxVal = Math.max(...values, 1);
  // Nice rounded ceiling for y-axis
  const ceilMax = maxVal <= 10 ? 10 : Math.ceil(maxVal / 10) * 10;
  const midVal = Math.round(ceilMax / 2);

  const px = 572;
  const py = 160;
  const pw = 274;
  const ph = 98;
  const bottomY = py + ph;

  const parts = [];

  // Chart frame background
  parts.push(
    `<rect x="540" y="138" width="314" height="146" fill="${p.titlebar}" stroke="${p.selection}" stroke-width="1"/>`,
  );

  // Legend top-right inside chart box (uses tspan square so alignment is font-metric independent)
  if (chart.highlightLabel) {
    parts.push(
      `<text x="846" y="150" font-size="9" fill="${p.fgMuted}" text-anchor="end"><tspan fill="${p.cyan}">■</tspan> ${esc(chart.highlightLabel)}</text>`,
    );
  }

  // Horizontal dashed gridlines + Y labels
  const gridLevels = [
    { val: ceilMax, y: py },
    { val: midVal, y: py + ph / 2 },
    { val: 0, y: bottomY },
  ];
  for (const g of gridLevels) {
    parts.push(
      `<line x1="${px}" y1="${g.y}" x2="${px + pw}" y2="${g.y}" stroke="${p.selection}" stroke-width="1" ${g.val === 0 ? "" : 'stroke-dasharray="2,3"'}/>`,
      `<text x="${px - 6}" y="${g.y + 3}" font-size="9" fill="${p.fgMuted}" text-anchor="end">${g.val}</text>`,
    );
  }

  const highlights = new Set(chart.highlightIndices || []);

  if (chart.type === "sparkline" && values.length > 1) {
    const stepX = pw / (values.length - 1);
    const pts = values.map((v, i) => {
      const x = (px + i * stepX).toFixed(1);
      const y = (bottomY - (v / ceilMax) * ph).toFixed(1);
      return `${x},${y}`;
    });
    const areaPts = `${px},${bottomY} ${pts.join(" ")} ${(px + pw).toFixed(1)},${bottomY}`;
    parts.push(
      `<polygon points="${areaPts}" fill="${p.accent}" fill-opacity="0.16"/>`,
      `<polyline points="${pts.join(" ")}" fill="none" stroke="${p.accent}" stroke-width="2"/>`,
    );
    values.forEach((v, i) => {
      if (highlights.has(i)) {
        const x = (px + i * stepX).toFixed(1);
        const y = (bottomY - (v / ceilMax) * ph).toFixed(1);
        parts.push(`<rect x="${Number(x) - 2.5}" y="${Number(y) - 2.5}" width="5" height="5" fill="${p.cyan}"/>`);
      }
    });
  } else {
    // Crisp Omarchy bar histogram (zero radius)
    const n = Math.max(values.length, 1);
    const slotW = pw / n;
    const barW = Math.max(3, Math.floor(slotW - 3));
    const offset = (slotW - barW) / 2;

    values.forEach((v, i) => {
      const h = v > 0 ? Math.max(2, Math.round((v / ceilMax) * ph)) : 0;
      const bx = (px + i * slotW + offset).toFixed(1);
      const by = bottomY - h;
      const isPeak = v === maxVal && v > 0;
      const isHi = highlights.has(i);
      const fill = isPeak ? p.accent : isHi ? p.cyan : p.barDim;
      if (h > 0) {
        parts.push(`<rect x="${bx}" y="${by}" width="${barW}" height="${h}" fill="${fill}"/>`);
      } else {
        // Tiny baseline tick for zero values
        parts.push(`<rect x="${bx}" y="${bottomY - 1}" width="${barW}" height="1" fill="${p.selection}"/>`);
      }
    });
  }

  // X-axis ticks
  const n = Math.max(values.length, 1);
  const slotW = pw / n;
  for (const tick of chart.xTicks || []) {
    const tx =
      chart.type === "sparkline" && n > 1
        ? px + (tick.index / (n - 1)) * pw
        : px + tick.index * slotW + slotW / 2;
    parts.push(
      `<text x="${tx.toFixed(1)}" y="${bottomY + 14}" font-size="9" fill="${p.fgMuted}" text-anchor="middle">${esc(tick.label)}</text>`,
    );
  }

  // 3 KPI tiles underneath chart
  const metrics = (chart.metrics || []).slice(0, 3);
  const tileW = 98;
  const tileGap = 10;
  metrics.forEach((m, idx) => {
    const tx = 540 + idx * (tileW + tileGap);
    const ty = 296;
    const valColor = roleColor(p, m.colorRole);
    parts.push(
      `<rect x="${tx}" y="${ty}" width="${tileW}" height="62" fill="${p.titlebar}" stroke="${p.selection}" stroke-width="1"/>`,
      `<text x="${tx + 10}" y="${ty + 17}" font-size="9" font-weight="600" letter-spacing="0.4" fill="${p.fgMuted}">${esc(m.label)}</text>`,
      `<text x="${tx + 10}" y="${ty + 39}" font-size="16" font-weight="700" fill="${valColor}">${esc(m.value)}</text>`,
      `<text x="${tx + 10}" y="${ty + 53}" font-size="9" fill="${p.fgSubtle}">${esc(m.sub || "")}</text>`,
    );
  });

  // Footer source hint
  if (chart.footerNote) {
    parts.push(
      `<text x="540" y="385" font-size="9.5" fill="${p.fgMuted}"><tspan fill="${p.green}">❯</tspan> ${esc(chart.footerNote)}</text>`,
    );
  }

  return parts.join("\n    ");
}

function renderDashboardSVG(agentsData, chartData, updatedDate) {
  const p = PALETTE;
  const W = 880;
  const H = 456;

  // Separate AI drivers and final manual row (manual is always pinned last!)
  const aiDrivers = agentsData.drivers.filter((d) => !d.isManual);
  const manualDriver =
    agentsData.drivers.find((d) => d.isManual) || {
      id: "manual",
      name: "manual",
      label: "human",
      colorRole: "red",
      count: 0,
      isManual: true,
      funTag: "artisanal · hand-typed",
    };

  const allDrivers = [...aiDrivers, manualDriver];
  const totalCommits = allDrivers.reduce((sum, d) => sum + (d.count || 0), 0) || 1;
  const aiTotal = aiDrivers.reduce((sum, d) => sum + (d.count || 0), 0);
  const manualTotal = manualDriver.count || 0;
  const aiPct = ((aiTotal / totalCommits) * 100).toFixed(1);
  const humanPct = ((manualTotal / totalCommits) * 100).toFixed(1);
  const maxDriverCount = Math.max(...allDrivers.map((d) => d.count || 0), 1);

  // Render Agent rows
  const barX = 152;
  const barW = 224;
  const barH = 10;
  const rowStartY = 152;
  const rowStep = 29;

  const agentRows = [];
  aiDrivers.forEach((d, idx) => {
    const y = rowStartY + idx * rowStep;
    const fill = roleColor(p, d.colorRole);
    const pct = ((d.count / totalCommits) * 100).toFixed(1);
    const fillW = d.count > 0 ? Math.max(4, Math.round((d.count / maxDriverCount) * barW)) : 0;

    agentRows.push(
      `<!-- Driver: ${esc(d.name)} -->`,
      `<rect x="26" y="${y - 8}" width="8" height="8" fill="${fill}"/>`,
      `<text x="42" y="${y}" font-size="11.5" font-weight="600" fill="${p.fgBright}">${esc(d.name)}</text>`,
      `<rect x="${barX}" y="${y - 9}" width="${barW}" height="${barH}" fill="${p.track}"/>`,
      // Subtle 25/50/75 TUI tick marks inside bar track
      `<line x1="${barX + barW * 0.25}" y1="${y - 9}" x2="${barX + barW * 0.25}" y2="${y + 1}" stroke="${p.window}" stroke-width="1" stroke-opacity="0.5"/>`,
      `<line x1="${barX + barW * 0.5}" y1="${y - 9}" x2="${barX + barW * 0.5}" y2="${y + 1}" stroke="${p.window}" stroke-width="1" stroke-opacity="0.5"/>`,
      `<line x1="${barX + barW * 0.75}" y1="${y - 9}" x2="${barX + barW * 0.75}" y2="${y + 1}" stroke="${p.window}" stroke-width="1" stroke-opacity="0.5"/>`,
      fillW > 0 ? `<rect x="${barX}" y="${y - 9}" width="${fillW}" height="${barH}" fill="${fill}"/>` : "",
      `<text x="434" y="${y}" font-size="11.5" font-weight="600" fill="${p.fg}" text-anchor="end">${d.count}</text>`,
      `<text x="496" y="${y}" font-size="10.5" fill="${p.fgMuted}" text-anchor="end">${pct}%</text>`,
    );
  });

  // Dashed divider before the final manual row
  const divY = rowStartY + aiDrivers.length * rowStep - 6;
  const manualY = divY + 24;
  const manualColor = roleColor(p, manualDriver.colorRole);
  const manualFillW =
    manualDriver.count > 0 ? Math.max(4, Math.round((manualDriver.count / maxDriverCount) * barW)) : 0;

  agentRows.push(
    `<line x1="26" y1="${divY}" x2="496" y2="${divY}" stroke="${p.selection}" stroke-width="1" stroke-dasharray="3,3"/>`,
    `<!-- Final row: manual (for fun) -->`,
    `<rect x="26" y="${manualY - 8}" width="8" height="8" fill="${manualColor}"/>`,
    `<text x="42" y="${manualY}" font-size="11.5" font-weight="700" fill="${manualColor}">${esc(manualDriver.name)}</text>`,
    `<rect x="${barX}" y="${manualY - 9}" width="${barW}" height="${barH}" fill="${p.track}"/>`,
    manualFillW > 0
      ? `<rect x="${barX}" y="${manualY - 9}" width="${manualFillW}" height="${barH}" fill="${manualColor}"/>`
      : "",
    `<text x="434" y="${manualY}" font-size="11.5" font-weight="700" fill="${manualColor}" text-anchor="end">${manualDriver.count}</text>`,
    `<text x="496" y="${manualY}" font-size="10.5" fill="${manualColor}" text-anchor="end">${humanPct}%</text>`,
    `<text x="${barX}" y="${manualY + 15}" font-size="9.5" fill="${p.fgMuted}">← ${esc(manualDriver.funTag || "artisanal · hand-typed")}</text>`,
  );

  const chartSvg = renderChartSVG(chartData, p);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="siygle Omarchy profile dashboard (${p.id})">
  <defs>
    <pattern id="omarchy-dots" width="18" height="18" patternUnits="userSpaceOnUse">
      <circle cx="1" cy="1" r="1" fill="${p.inactiveBorder}" fill-opacity="${p.dotOpacity}"/>
    </pattern>
  </defs>

  <style>
    text { font-family: ${FONT_MONO}; }
  </style>

  <!-- Desktop background + dot grid (Omarchy wm.css) -->
  <rect x="0" y="0" width="${W}" height="${H}" fill="${p.desktop}"/>
  <rect x="0" y="0" width="${W}" height="${H}" fill="url(#omarchy-dots)"/>

  <!-- Top Waybar -->
  <g id="waybar">
    <rect x="10" y="10" width="860" height="30" fill="${p.window}" stroke="${p.inactiveBorder}" stroke-width="2"/>
    <!-- Workspaces (pure Hyprland indicator, no misleading clickable tab labels) -->
    <rect x="18" y="15" width="22" height="20" fill="${p.accent}"/>
    <text x="29" y="29" font-size="11" font-weight="700" fill="${p.window}" text-anchor="middle">1</text>
    <text x="54" y="29" font-size="11" fill="${p.fgMuted}" text-anchor="middle">2</text>
    <text x="74" y="29" font-size="11" fill="${p.fgMuted}" text-anchor="middle">3</text>
    <text x="94" y="29" font-size="11" fill="${p.fgMuted}" text-anchor="middle">4</text>

    <!-- Center hostname -->
    <text x="440" y="29" font-size="11.5" font-weight="700" fill="${p.fgBright}" text-anchor="middle">siygle@omarchy</text>

    <!-- Right status modules (generous gap from center across macOS/Windows/Linux monospace fonts) -->
    <text x="858" y="29" font-size="10.5" fill="${p.fgSubtle}" text-anchor="end"><tspan fill="${p.green}">●</tspan> UTC+8  <tspan fill="${p.selection}">│</tspan>  sylee.dev  <tspan fill="${p.selection}">│</tspan>  #WebWorker #CoffeeLover</text>
  </g>

  <!-- Left Hyprland Window Pane (Focused / Active Border) -->
  <g id="pane-agents">
    <rect x="10" y="50" width="504" height="358" fill="${p.window}" stroke="${p.activeBorder}" stroke-width="2"/>
    <!-- Window title strip -->
    <rect x="11" y="51" width="502" height="27" fill="${p.titlebar}"/>
    <line x1="11" y1="78" x2="513" y2="78" stroke="${p.selection}" stroke-width="1"/>
    <text x="24" y="69" font-size="11.5" font-weight="700" fill="${p.accent}">~/agents/commit-record</text>
    <text x="500" y="69" font-size="10" fill="${p.fgMuted}" text-anchor="end">focused · ${esc(agentsData.window || "90d")}</text>

    <!-- Shell prompt header -->
    <text x="26" y="104" font-size="13" font-weight="700" fill="${p.fgBright}"><tspan fill="${p.green}">❯</tspan> agent-commits --by-driver</text>
    <text x="26" y="122" font-size="10" fill="${p.fgMuted}">${esc(agentsData.subtitle || "commits attributed by coding agent")}</text>

    <!-- Agent rows + final manual row -->
    ${agentRows.join("\n    ")}

    <!-- Pane bottom KPI summary strip -->
    <line x1="26" y1="354" x2="496" y2="354" stroke="${p.selection}" stroke-width="1"/>
    <text x="26" y="372" font-size="9" font-weight="600" letter-spacing="0.4" fill="${p.fgMuted}">AI-DRIVEN</text>
    <text x="26" y="391" font-size="14" font-weight="700" fill="${p.green}">${aiPct}% <tspan font-size="10" font-weight="400" fill="${p.fgMuted}">(${aiTotal})</tspan></text>

    <line x1="186" y1="362" x2="186" y2="394" stroke="${p.selection}" stroke-width="1"/>
    <text x="200" y="372" font-size="9" font-weight="600" letter-spacing="0.4" fill="${p.fgMuted}">HUMAN SURVIVAL</text>
    <text x="200" y="391" font-size="14" font-weight="700" fill="${p.red}">${humanPct}% <tspan font-size="10" font-weight="400" fill="${p.fgMuted}">(${manualTotal})</tspan></text>

    <line x1="366" y1="362" x2="366" y2="394" stroke="${p.selection}" stroke-width="1"/>
    <text x="380" y="372" font-size="9" font-weight="600" letter-spacing="0.4" fill="${p.fgMuted}">DRIVERS</text>
    <text x="380" y="391" font-size="14" font-weight="700" fill="${p.accent}">${aiDrivers.length} <tspan font-size="10" font-weight="400" fill="${p.fgMuted}">+ 1 human</tspan></text>
  </g>

  <!-- Right Hyprland Window Pane (Specific Chart / Data Slot) -->
  <g id="pane-telemetry">
    <rect x="524" y="50" width="346" height="358" fill="${p.window}" stroke="${p.inactiveBorder}" stroke-width="2"/>
    <!-- Window title strip -->
    <rect x="525" y="51" width="344" height="27" fill="${p.titlebar}"/>
    <line x1="525" y1="78" x2="869" y2="78" stroke="${p.selection}" stroke-width="1"/>
    <text x="538" y="69" font-size="11.5" font-weight="700" fill="${p.accent}">${esc(chartData.windowTitle || "~/data/telemetry.plot")}</text>
    <text x="856" y="69" font-size="10" fill="${p.fgMuted}" text-anchor="end">${esc(chartData.windowMeta || "custom slot")}</text>

    <!-- Shell prompt header -->
    <text x="540" y="104" font-size="13" font-weight="700" fill="${p.fgBright}"><tspan fill="${p.green}">❯</tspan> ${esc(chartData.command || "plot --custom")}</text>
    <text x="540" y="122" font-size="10" fill="${p.fgMuted}">${esc(chartData.subtitle || "pluggable data area")}</text>

    ${chartSvg}
  </g>

  <!-- Bottom Statusline Bar (Omarchy wm.css .statusline-bar) -->
  <g id="statusline">
    <rect x="10" y="418" width="860" height="28" fill="${p.window}" stroke="${p.inactiveBorder}" stroke-width="2"/>
    <text x="22" y="436" font-size="10.5" fill="${p.fgSubtle}"><tspan fill="${p.green}">●</tspan> <tspan fill="${p.green}" font-weight="600">online</tspan>  <tspan fill="${p.selection}">│</tspan>  palette: ${esc(p.id)}  <tspan fill="${p.selection}">│</tspan>  omarchy · hyprland</text>
    <text x="858" y="436" font-size="10.5" fill="${p.fgMuted}" text-anchor="end">synced ${esc(updatedDate)}  <tspan fill="${p.selection}">│</tspan>  github.com/siygle</text>
  </g>
</svg>
`;
}

async function main() {
  const shouldSync = process.argv.includes("--sync");
  const agentsData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "agents.json"), "utf8"));
  const chartData = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "chart.json"), "utf8"));

  if (shouldSync) {
    await syncFromGitHub(agentsData, chartData);
  }

  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  const updatedDate = formatDateUTC8();

  const svg = renderDashboardSVG(agentsData, chartData, updatedDate);
  const outPath = path.join(ASSETS_DIR, "omarchy-dashboard.svg");
  fs.writeFileSync(outPath, svg, "utf8");
  console.log(`Wrote ${path.relative(ROOT, outPath)} (${svg.length} bytes)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
