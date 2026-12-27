/* The EV Charging screen. One element, no build step, no outside requests. */

const DOMAIN = "ev_charge_controller";
const FONT = "Figtree EV";
const THEME_KEY = "ev-charging-theme";
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DAY_MINUTES = 1440;
const STEP = 30;
const DAYS_SHOWN = 6;
const KEYS = ["status", "plan", "mode", "deadline", "target_percent", "max_cheap_rate", "hard_price_ceiling", "boost", "automatic_control", "monitoring_only", "resume"];
const REQUEST = ["mode", "target_percent", "deadline", "max_cheap_rate", "hard_price_ceiling"];

const ICONS = {
  now: "M13 3 5 14h6l-1 7 8-11h-6Z",
  plan: "M4 7h16v13H4ZM4 11h16M8 4v4M16 4v4",
  menu: "M4 7h16M4 12h16M4 17h16",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4",
  moon: "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z",
};
const TABS = [["now", "Now"], ["plan", "Plan"]];
const MODES = [["deadline", "Ready by"], ["flexible", "No rush"], ["cheap_top_up", "Cheap only"]];
const ABOUT = {
  deadline: "Uses the cheapest times before you need the car.",
  flexible: "Reaches the target whenever electricity is under your limit.",
  cheap_top_up: "Charges whenever electricity is under your limit, up to the car’s own limit.",
};
/* Statuses that mean a reading or setting is missing. Their reasons are shown in full. */
const MISSING = new Set([
  "Waiting for connection data", "Waiting for location data", "Waiting for switch data", "Vehicle data unavailable",
  "Battery data unavailable", "Boost waiting for battery data", "Boost blocked by car limit", "Price unavailable",
  "Planner unavailable", "Invalid target", "Invalid mode", "Invalid boost target",
]);
const BLUE = "var(--blue)";
const CALM = "var(--calm)";
const TEAL = "var(--teal)";
const SHADE = "var(--shade)";

/* ---------- Words and numbers ---------- */

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);
const has = (value) => typeof value === "number" && Number.isFinite(value);
const number = (value) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));
const instant = (value) => (value ? number(Date.parse(value)) : null);
const percent = (value) => (has(value) ? `${Math.round(value)}%` : "–");
const kilowatts = (value) => (has(value) ? `${value ? value.toFixed(1) : 0} kW` : "–");

/** 6.94 → "6.9p". Prices arrive in pence. */
function pence(value) {
  if (!has(value)) return "–";
  const rounded = Math.round(value * 10) / 10 || 0;
  return `${rounded < 0 ? "−" : ""}${Math.abs(rounded)}p`;
}

function pounds(value) {
  if (!has(value)) return "–";
  const text = Math.abs(value).toFixed(2);
  return `${value < 0 && text !== "0.00" ? "−" : ""}£${text}`;
}

/** Milliseconds → "3h 15m". */
function duration(length) {
  const total = Math.round(length / MINUTE);
  const [h, m] = [Math.floor(total / 60), total % 60];
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

const formats = new Map();
function format(zone, options) {
  const key = zone + JSON.stringify(options);
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options }));
  return formats.get(key);
}
const two = (value) => String(value).padStart(2, "0");
const clock = (t, zone) => format(zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);

/** The date and minute of the day that a clock in the home's time zone shows. */
function wall(t, zone) {
  const parts = Object.fromEntries(format(zone, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(t).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** The moment a clock in the home's time zone shows this date and minute. */
function moment(date, minute, zone) {
  const wanted = Date.parse(`${date}T00:00:00Z`) + minute * MINUTE;
  let t = wanted;
  for (let i = 0; i < 2; i += 1) {
    const shown = wall(t, zone);
    t += wanted - (Date.parse(`${shown.date}T00:00:00Z`) + shown.minute * MINUTE);
  }
  return t;
}
const addDays = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
/** "2026-01-14" → "Wednesday 14 January", or whatever parts are asked for. */
const dateText = (date, options = { weekday: "long", day: "numeric", month: "long" }) =>
  format("UTC", options).format(Date.parse(`${date}T12:00:00Z`)).replace(",", "");
const minuteText = (minute) => `${two(Math.floor(minute / 60))}:${two(minute % 60)}`;

/* ---------- What is on the screen ---------- */

function intervals(list) {
  return (Array.isArray(list) ? list : []).slice(0, 400)
    .map((item) => ({ start: instant(item?.start), end: instant(item?.end), price: number(item?.price_pence), energy: number(item?.grid_energy_kwh) }))
    .filter((item) => has(item.start) && has(item.end) && item.end > item.start && has(item.price))
    .sort((a, b) => a.start - b.start);
}

/** Join charging slots that follow straight on from each other. */
function joined(slots) {
  const periods = [];
  for (const slot of slots) {
    const cost = has(slot.energy) ? slot.energy * slot.price / 100 : null;
    const last = periods.at(-1);
    if (last && slot.start - last.end < 1000) {
      last.end = slot.end;
      last.cost = has(last.cost) && has(cost) ? last.cost + cost : null;
      last.low = Math.min(last.low, slot.price);
      last.high = Math.max(last.high, slot.price);
    } else {
      periods.push({ start: slot.start, end: slot.end, cost, low: slot.price, high: slot.price });
    }
  }
  return periods;
}

/** Everything the page shows, from Home Assistant's states and any taps not confirmed yet. */
function readData(state, changes, zone, now) {
  const status = state("status")?.attributes ?? {};
  const plan = state("plan")?.attributes ?? {};
  const on = (key) => changes[key] ?? (state(key)?.state === "on");
  const mode = changes.mode ?? state("mode")?.state;
  const deadline = changes.deadline ? moment(changes.deadline.slice(0, 10), Number(changes.deadline.slice(11, 13)) * 60 + Number(changes.deadline.slice(14, 16)), zone)
    : instant(state("deadline")?.state);
  const limit = number(status.car_limit);
  const target = changes.target_percent ?? number(state("target_percent")?.state);
  const slots = intervals(plan.forecast_schedule).filter((slot) => slot.end > now);
  return {
    zone, now, mode, deadline, target, slots,
    today: wall(now, zone).date,
    goal: mode === "cheap_top_up" ? limit : target,
    rate: changes.max_cheap_rate ?? number(state("max_cheap_rate")?.state),
    ceiling: on("hard_price_ceiling"), auto: on("automatic_control"), boost: on("boost"), watch: on("monitoring_only"),
    status: String(state("status")?.state ?? "").replace(/^Monitoring: /, ""),
    reason: String(status.reason ?? "").split(" Price coverage: ")[0].replace(/^Monitoring only; (no command|would \w+): /, ""),
    soc: number(status.soc), limit, amps: number(status.current_amps), power: number(status.power_kw),
    price: status.price_valid ? number(status.price_pence) : null,
    charging: status.observed_charging ?? null, connected: status.connected ?? null, home: status.home ?? null,
    managed: status.managed_tariff !== false, held: instant(status.manual_hold_until),
    periods: joined(slots),
    rates: intervals(plan.rates).filter((slot) => slot.end > now),
    series: (Array.isArray(plan.forecast_series) ? plan.forecast_series : []).slice(0, 400)
      .map((point) => [instant(point?.time), number(point?.soc)]).filter(([t, soc]) => has(t) && has(soc)).sort((a, b) => a[0] - b[0]),
    reach: number(plan.forecast_soc), cost: number(plan.forecast_cost), energy: number(plan.forecast_grid_energy_kwh),
    short: number(plan.forecast_shortfall_kwh), done: instant(plan.forecast_completion),
    basis: String(plan.forecast_basis ?? ""), early: plan.rates_complete === false,
  };
}

/** The forecast battery level at a moment, between the points it is given at. */
function levelAt(series, t) {
  if (!series.length) return null;
  if (t <= series[0][0]) return series[0][1];
  for (let i = 1; i < series.length; i += 1) {
    const [[a, from], [b, to]] = [series[i - 1], series[i]];
    if (t <= b) return b === a ? to : from + (to - from) * (t - a) / (b - a);
  }
  return series.at(-1)[1];
}

/** What the same energy would cost if charging started now, or null when prices run out first. */
function costFromNow({ rates, energy, power, now }) {
  if (!has(energy) || !(power > 0)) return null;
  let [left, cost, at] = [energy, 0, now];
  for (const slot of rates) {
    if (left <= 1e-6) break;
    if (slot.start - at > 1000) return null;
    const used = Math.min(left, Math.max(0, slot.end - at) / HOUR * power);
    cost += used * slot.price / 100;
    left -= used;
    at = slot.end;
  }
  return left <= 1e-6 ? cost : null;
}

const when = (t, { zone, today }) => {
  const { date } = wall(t, zone);
  const day = date === today ? "" : date < addDays(today, 7) && date > today ? `${dateText(date, { weekday: "short" })} ` : `${dateText(date, { day: "numeric", month: "short" })} `;
  return day + clock(t, zone);
};
const reached = (data) => has(data.soc) && has(data.goal) && data.soc >= data.goal;
const overdue = (data) => data.mode === "deadline" && !reached(data) && !(data.deadline > data.now);
/** A finished request stays finished, even if the battery drops, until it is set again. */
const finished = (data) => data.mode === "deadline" && has(data.soc) && !reached(data) && data.basis.startsWith("The deadline request is complete");

/** What the car is doing, in a few words. */
function statusText(data) {
  if (data.connected === false) return "Unplugged";
  if (data.home === false) return "Away from home";
  if (data.boost) return data.charging ? "Boosting" : data.watch ? "Not charging" : "Boost starting";
  if (data.held > data.now) return `${data.charging ? "Started" : "Stopped"} by hand until ${when(data.held, data)}`;
  if (data.charging) return "Charging now";
  if (!data.auto) return "Paused";
  if (!data.managed) return "Off for this tariff";
  if (data.status === "Command failed") return "Not charging";
  if (data.status === "Charging requested") return "Starting";
  if (data.status === "Stop requested") return "Stopping";
  if (reached(data)) return `Charged to ${percent(data.soc)}`;
  const next = data.periods[0];
  if (!next) return "Nothing planned";
  const verb = data.watch ? "Would charge" : "Charging";
  return next.start <= data.now ? `${verb} soon` : `${verb} at ${when(next.start, data)}`;
}

/* ---------- Drawing helpers ---------- */

const pct = (share) => `${(share * 100).toFixed(2)}%`;
const icon = (path) =>
  `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"></path></svg>`;
const swatch = (color, tall = true) => `<i style="background:${color}${tall ? ";height:14px" : ""}"></i>`;
const read = (name, value, { first = false, color = "" } = {}) =>
  `<div><span>${color ? swatch(color, false) : ""}${name}</span><b${first ? ' class="first"' : ""}>${value}</b></div>`;
const choose = (label, action, options, chosen, disabled = false) =>
  `<div class="seg" role="group" aria-label="${label}">${options.map(([value, name]) =>
    `<button data-do="${action}" data-value="${value}" aria-pressed="${String(value) === String(chosen)}" ${disabled ? "disabled" : ""}>${name}</button>`).join("")}</div>`;
const nudge = (action, label, sign, by, disabled = false) =>
  `<button class="sq" aria-label="${label}" data-do="${action}" data-by="${by}" ${disabled ? "disabled" : ""}>${sign}</button>`;
const toggle = (key, label, on, disabled) =>
  `<button class="sw" role="switch" aria-checked="${on}" aria-label="${label}" data-do="toggle" data-value="${key}" ${disabled ? "disabled" : ""}><i><i></i></i></button>`;
/** Two amounts as bars, on one scale. */
function bars(rows) {
  const most = Math.max(...rows.map((row) => (has(row.value) ? row.value : 0)));
  return `<div class="bars">${rows.map(({ name, value, text, color }) =>
    `<span>${name}</span><span>${has(value) ? `<i style="width:${pct(most > 0 ? Math.max(0, value) / most : 0)};background:${color}"></i>` : ""}</span><strong>${text}</strong>`).join("")}</div>`;
}
const figure = (value, note = "") => `<div class="fig"><b>${value}</b>${note ? `<span class="q">${note}</span>` : ""}</div>`;
const tipAt = (share, lines) => {
  const [first, ...rest] = lines.filter(Boolean);
  return `<div class="tip" style="left:${pct(share)};transform:${share > 0.6 ? "translateX(calc(-100% - 10px))" : "translateX(10px)"}"><b>${first}</b>${rest.map((line) => `<span>${line}</span>`).join("")}</div>`;
};
const scale = (ticks, lane = false) =>
  `<div class="scale${lane ? " lane" : ""}">${ticks.map(([top, text]) => `<span style="top:${pct(top)}">${text}</span>`).join("")}</div>`;
const box = (a, b, top, bottom) => `M${a.toFixed(1)} ${top.toFixed(1)}H${b.toFixed(1)}V${bottom.toFixed(1)}H${a.toFixed(1)}Z`;

/* ---------- Top of the page ---------- */

function topView(data, ui) {
  const mode = ui.dark ? "light" : "dark";
  const controls = !data ? "" : `
    ${choose("Automatic charging", "auto", [["true", "Auto"], ["false", "Paused"]], data.auto, !ui.can("automatic_control"))}
    <button class="boost${data.boost ? " on" : ""}" data-do="toggle" data-value="boost" ${!ui.can("boost") || (data.connected === false && !data.boost) ? "disabled" : ""}>${
      data.boost ? `<span>Stop boost</span>${has(data.limit) ? `<small>to ${percent(data.limit)}</small>` : ""}` : "Boost"}</button>`;
  return `${ui.groups.length > 1 ? `<label class="which"><span class="q">Car</span><select data-controller>${ui.groups.map(({ id, name }) =>
    `<option value="${esc(id)}" ${id === ui.selected ? "selected" : ""}>${esc(name)}</option>`).join("")}</select></label>` : ""}
  <div class="top">
    ${ui.menuButton ? `<button class="menu" data-do="sidebar" aria-label="Menu">${icon(ICONS.menu)}</button>` : ""}
    <div class="tabs">${choose("Pages", "tab", TABS, ui.tab)}</div>
    <div class="controls">${controls}
      <button class="theme" data-do="theme" aria-label="Switch to ${mode} mode" title="Switch to ${mode} mode">${icon(ui.dark ? ICONS.sun : ICONS.moon)}</button></div>
  </div>`;
}

/** The one thing worth saying above the page, if there is one. */
function messageView(data, ui) {
  const note = (title, text, button = "") => `<div class="card note" role="status"><div><strong>${title}</strong>${text}</div>${button}</div>`;
  if (data.status === "Command failed") {
    return `<div class="card alert" role="alert"><div><strong>The car didn’t respond</strong>${esc(data.reason)}</div><button class="fix" data-do="resume" ${ui.can("resume") ? "" : "disabled"}>Try again</button></div>`;
  }
  if (MISSING.has(data.status)) return note(esc(data.status), esc(data.reason));
  if (data.watch) return note("Watching only", "The plan is shown, but charging is never switched on or off, even by Boost.", '<button class="soft" data-do="toggle" data-value="monitoring_only">Turn off</button>');
  if (data.boost) return "";
  if (!data.managed) return note("Off for this tariff", esc(data.reason));
  if (overdue(data)) {
    return note("Choose when you next need the car", has(data.deadline) ? `The last ready-by time was ${dateText(wall(data.deadline, data.zone).date, { day: "numeric", month: "long" })}, so nothing is planned.` : "Nothing is planned until you do.",
      ui.tab === "plan" ? "" : '<button class="soft" data-do="tab" data-value="plan">Set a time</button>');
  }
  if (finished(data)) return note("The last charge is finished", "Nothing more is planned until you ask for another.", '<button class="soft" data-do="again">Plan another</button>');
  if (data.mode !== "cheap_top_up" && has(data.limit) && data.target > data.limit) {
    return note(`The car stops at ${percent(data.limit)}`, "That limit is set in the car’s own app. Raise it there, or lower your target.");
  }
  if (data.short > 0.05 && has(data.reach)) {
    const title = `Planned to ${percent(data.reach)} so far`;
    if (data.early) return note(title, "The rest is added when more prices come out.");
    if (data.mode === "deadline") return note(title, data.ceiling ? "Not enough electricity is under your price limit. Raise the limit or lower the target." : "There isn’t time to reach the target. Allow longer or lower it.");
    if (data.mode === "flexible") return note(title, "More is added when prices drop under your limit.");
  }
  return "";
}

/* ---------- Now ---------- */

function hourMarks(start, end, zone) {
  const marks = ['<span class="ink" style="left:0">Now</span>'];
  for (let t = Math.ceil(start / (HOUR / 2)) * (HOUR / 2); t < end; t += HOUR / 2) {
    const [text, at] = [clock(t, zone), (t - start) / (end - start)];
    const hour = Number(text.slice(0, 2));
    if (!text.endsWith(":00") || hour % 3 || at < 0.055 || at > 0.97) continue;
    marks.push(`<span class="${hour % 6 || at < 0.16 ? "minor" : ""}" style="left:${pct(at)};transform:translateX(-50%)">${text}</span>`);
  }
  return marks.join("");
}

function chargeChart(data, hover) {
  const { now: start, zone, periods, rates, series, goal } = data;
  const end = start + DAY;
  const share = (t) => Math.max(0, Math.min(1, (t - start) / DAY));
  const X = (t) => share(t) * 1000;
  const y = (value) => (108 - value) / 108;
  const ticks = [100, 75, 50, 25];
  const inside = rates.filter((slot) => slot.start < end);
  const known = Math.min(end, rates.at(-1)?.end ?? start);
  const last = Math.min(end, series.at(-1)[0]);
  const points = [start, ...series.map(([t]) => t).filter((t) => t > start && t < last), Math.max(start, last)];
  const line = points.map((t, i) => `${i ? "L" : "M"}${X(t).toFixed(1)} ${(y(levelAt(series, t)) * 300).toFixed(1)}`).join("");
  const shown = periods.filter((p) => p.start < end);
  const [most, least] = [Math.max(1, ...inside.map((s) => s.price)), Math.min(0, ...inside.map((s) => s.price))];
  const level = (price) => 7 + (most - price) / (most - least) * 65;
  const lane = (cheap) => inside.filter((s) => (has(data.rate) && s.price <= data.rate) === cheap)
    .map((s) => box(X(s.start), X(s.end), Math.min(level(Math.max(s.price, 0)), level(0) - 2), Math.max(level(Math.min(s.price, 0)), level(0)))).join("");
  const range = (p) => `${clock(p.start, zone)}–${clock(p.end, zone)}`;
  const labels = shown.filter((p) => share(p.end) - share(p.start) >= 0.13)
    .map((p) => `<span class="tag${share(p.end) - share(p.start) < 0.3 ? " long" : ""}" style="left:${pct(share(p.start))};${goal > 90 ? "bottom:34px" : "top:10px"}">${range(p)}</span>`).join("");
  const by = data.mode === "deadline" && data.deadline > start && data.deadline < end ? share(data.deadline) : null;
  let tip = "";
  if (hover !== null) {
    const t = start + hover * DAY;
    const slot = inside.find((s) => s.start <= t && t < s.end);
    tip = `<div class="cursor" style="left:${pct(hover)};bottom:-88px"></div>${tipAt(hover, [
      clock(t, zone), t <= last && `Battery ${percent(levelAt(series, t))}`, slot ? `Electricity ${pence(slot.price)}` : "Prices not out yet",
      shown.some((p) => p.start <= t && t < p.end) && "Charging"])}`;
  }
  return `<div class="chart">
    ${scale(ticks.map((value) => [y(value), `${value}%`]))}
    <div class="plot" data-plot><svg viewBox="0 0 1000 300" preserveAspectRatio="none" role="img" aria-label="Battery from ${percent(data.soc)} to ${percent(data.reach)}. ${shown.length ? `Charging ${shown.map(range).join(", ")}.` : "No charging planned."}">
      <path d="${shown.map((p) => box(X(p.start), Math.max(X(p.end), X(p.start) + 2), 0, 300)).join("")}" fill="${SHADE}"></path>
      <path d="${ticks.map((value) => `M0 ${(y(value) * 300).toFixed(1)}H1000`).join("")}" class="grid"></path>
      <path d="${has(goal) ? `M0 ${(y(goal) * 300).toFixed(1)}H${by === null ? 1000 : (by * 1000).toFixed(1)}` : ""}" class="dash"></path>
      <path d="${by === null ? "" : `M${(by * 1000).toFixed(1)} 0V300`}" class="by-line"></path>
      <path d="${line}" class="line" stroke="${BLUE}"></path></svg>
      ${labels}${has(goal) ? `<span class="tag ink${goal > 90 ? " long" : ""}" style="left:0;top:calc(${pct(y(goal))} + ${goal > 90 ? 8 : -26}px)">${data.mode === "cheap_top_up" ? "Car’s limit" : "Target"} ${percent(goal)}</span>` : ""}
      ${by === null ? "" : `<span class="tag ink" style="${by > 0.55 ? `right:calc(${pct(1 - by)} + 8px)` : `left:${pct(by)}`};bottom:10px">Ready by ${clock(data.deadline, zone)}</span>`}${tip}</div>
    ${scale(inside.length ? [[level(most) / 72, pence(Math.round(most))], [Math.min(0.9, level(0) / 72), "0p"]] : [], true)}
    <div class="lane"><svg viewBox="0 0 1000 72" preserveAspectRatio="none" role="img" aria-label="Electricity price${inside.length ? `, ${pence(Math.min(...inside.map((s) => s.price)))} to ${pence(Math.max(...inside.map((s) => s.price)))}` : ""}">
      <path d="${lane(false)}" fill="var(--price)"></path><path d="${lane(true)}" fill="${TEAL}"></path></svg>
      ${share(known) < 0.75 ? `<span class="tag soon" style="left:${pct(share(known))}">Prices not out yet</span>` : ""}</div>
    <span></span><div class="hours">${hourMarks(start, end, zone)}</div>
  </div>`;
}

function listView(data) {
  if (!data.periods.length) return '<div class="list"><div><span class="q">No charging planned.</span></div></div>';
  return `<div class="list">${data.periods.map((p) => {
    const [low, high] = [pence(p.low), pence(p.high)];
    return `<div><div><b>${when(p.start, data)} – ${clock(p.end, data.zone)}</b><span class="q">${percent(levelAt(data.series, p.start))} to ${percent(levelAt(data.series, p.end))}, at ${low === high ? low : `${low}–${high}`}</span></div><strong>${duration(p.end - p.start)}</strong><em>${pounds(p.cost)}</em></div>`;
  }).join("")}</div>`;
}

const targetNudges = (data, ui) => {
  const off = !ui.can("target_percent") || !has(data.target);
  return nudge("target", "Lower target", "−", -5, off || data.target <= 5) + nudge("target", "Raise target", "+", 5, off || data.target >= 100);
};

function nowView(data, ui) {
  const cheap = data.mode === "cheap_top_up";
  const full = !(data.short > 0.05);
  const target = `<div><span>${cheap ? "Car’s limit" : "Target"}</span><div class="set"><b class="aim">${percent(data.goal)}</b>${cheap ? "" : targetNudges(data, ui)}</div></div>`;
  const label = data.boost ? "Charging, without boost" : data.connected === false ? "Charging, if plugged in" : data.home === false ? "Charging, if at home" : !data.auto || !data.managed ? "Charging, if on Auto" : "Charging";
  const planned = data.periods.length > 0;
  const other = planned && full ? costFromNow(data) : null;
  const spare = full && data.mode === "deadline" && has(data.done) ? data.deadline - data.done : 0;
  const arrival = reached(data) ? "Reached" : !full || !has(data.done) ? percent(data.reach) : when(data.done, data);
  const place = data.home === false ? "Away" : data.connected === false ? "Unplugged" : data.connected ? "Plugged in" : "–";
  const body = ui.view === "list" ? listView(data) : data.series.length ? chargeChart(data, ui.hover)
    : `<div class="empty tall" role="status">${esc(data.basis || "Waiting for the first plan.")}</div>`;
  return `<div class="card big">
    <div class="row head"><div class="reads">${read("Battery", percent(data.soc), { first: true, color: BLUE })}${target}${read("Electricity", pence(data.price))}${read("Charger", data.charging === null ? "–" : kilowatts(data.charging ? data.power : 0))}</div>
      <div class="side"><div class="status" role="status">${data.charging ? swatch("var(--active)") : ""}${statusText(data)}${data.held > data.now && !data.boost ? `<button class="soft" data-do="resume" ${ui.can("resume") ? "" : "disabled"}>Resume</button>` : ""}</div>${choose("Show as", "view", [["chart", "Chart"], ["list", "List"]], ui.view)}</div></div>
    <div class="row"><strong class="lead">${ui.view === "list" ? "Planned charging" : "Next 24 hours"}</strong>${ui.view === "chart" && data.series.length ? `<div class="key"><span>${swatch(SHADE)}${label}</span>${has(data.rate) ? `<span>${swatch(TEAL)}${pence(data.rate)} or less</span>` : ""}</div>` : ""}</div>
    ${body}</div>
  <div class="cards">
    <div class="card"><div class="q">Cost to charge</div>${figure(planned ? pounds(data.cost) : "–", planned ? `for ${Math.round(data.energy)} kWh` : "nothing planned")}${has(other) ? bars([
      { name: "This plan", value: data.cost, text: pounds(data.cost), color: BLUE },
      { name: "Starting now", value: other, text: pounds(other), color: CALM }]) : ""}</div>
    <div class="card"><div class="q">${reached(data) || (full && has(data.done)) ? `Reaches ${percent(data.goal)}` : "Planned so far"}</div>${figure(arrival, !reached(data) && spare >= MINUTE ? `${duration(spare)} to spare` : "")}${has(data.soc) && has(data.reach) ? bars([
      { name: "Now", value: data.soc, text: percent(data.soc), color: CALM },
      { name: "Planned", value: data.reach, text: percent(data.reach), color: BLUE }]) : ""}</div>
    <div class="card"><div class="q">Car</div>${figure(place)}<dl class="facts"><div><dt>Charging speed</dt><dd>${has(data.amps) ? `${Math.round(data.amps)} A, ` : ""}${kilowatts(data.power)}</dd></div><div><dt>Car’s limit</dt><dd>${percent(data.limit)}</dd></div></dl></div>
  </div>`;
}

/* ---------- Plan ---------- */

/** A ready-by time moved by half-hour steps, or null when that is already past. */
function laterBy(data, by) {
  const { date, minute } = wall(data.deadline, data.zone);
  const next = by > 0 ? Math.floor(minute / STEP) * STEP + STEP : Math.ceil(minute / STEP) * STEP - STEP;
  return ready(addDays(date, Math.floor(next / DAY_MINUTES)), (next + DAY_MINUTES) % DAY_MINUTES, data);
}

/** The same ready-by time on another day. Today, that may have to be later. */
function onDay(data, date) {
  const minute = has(data.deadline) ? wall(data.deadline, data.zone).minute : 8 * 60;
  const now = wall(data.now, data.zone).minute;
  return ready(date, minute, data) ?? ready(date, Math.min(DAY_MINUTES - STEP, Math.ceil((now + 60) / STEP) * STEP), data);
}

function ready(date, minute, { now, zone }) {
  return moment(date, minute, zone) > now ? `${date}T${minuteText(minute)}` : null;
}

function planView(data, ui) {
  const { zone, now, today } = data;
  const dated = data.mode === "deadline";
  const chosen = dated && data.deadline > now ? wall(data.deadline, zone) : null;
  const locked = !ui.can("mode");
  const place = (minute) => pct(minute / DAY_MINUTES);
  const known = data.rates.at(-1)?.end ?? now;
  /** The part of a stretch of time that falls on one day, in minutes of that day. */
  const onRow = (from, to, start, end) => {
    if (to <= start || from >= end) return null;
    return [from <= start ? 0 : wall(from, zone).minute, to >= end ? DAY_MINUTES : wall(to, zone).minute];
  };
  const rows = Array.from({ length: DAYS_SHOWN }, (_, i) => addDays(today, i)).map((date) => {
    const [start, end] = [moment(date, 0, zone), moment(addDays(date, 1), 0, zone)];
    const cheap = data.rates.filter((slot) => has(data.rate) && slot.price <= data.rate).map((slot) => onRow(slot.start, slot.end, start, end)).filter(Boolean)
      .map(([a, b]) => `<i style="left:${place(a)};width:calc(${place(b - a)} + 1px)"></i>`).join("");
    const blocks = data.periods.map((p) => ({ p, part: onRow(p.start, p.end, start, end) })).filter(({ part }) => part)
      .map(({ part: [a, b] }) => `<span style="left:${place(a)};width:${place(b - a)}"><em class="long">${b - a >= 150 ? `${minuteText(a)}–${minuteText(b % DAY_MINUTES)}` : ""}</em></span>`).join("");
    const isToday = date === today;
    const isChosen = chosen?.date === date;
    const full = dateText(date);
    const off = locked || !dated || !onDay(data, date) ? "disabled" : "";
    return `<div class="day"><button class="name" data-do="day" data-value="${date}" tabindex="-1" aria-hidden="true" ${off}>${isToday ? "Today" : dateText(date, { weekday: "short" })} <span class="long">${isToday ? "" : dateText(date, { day: "numeric" })}</span></button>
      <button class="l24" data-do="day" data-value="${date}" aria-pressed="${isChosen}" aria-label="${dated ? `Ready by ${full}` : full}" ${off}>${isToday ? `<span class="past" style="width:${place(wall(now, zone).minute)}"></span>` : ""}${cheap}${
        start >= known ? `<span class="none"${isChosen && chosen.minute < DAY_MINUTES / 2 ? ` style="left:calc(${place(chosen.minute)} + 14px)"` : ""}>Prices not out yet</span>` : ""}${blocks}${isChosen ? `<span class="by" style="left:${place(chosen.minute)}"></span>` : ""}</button></div>`;
  }).join("");
  const edge = !chosen ? '<span class="q">Tap the day you next need the car.</span>'
    : `<div class="edge"><span class="q">Ready by</span>${nudge("by", "Earlier", "−", -1, locked || !laterBy(data, -1))}<b>${minuteText(chosen.minute)}</b>${nudge("by", "Later", "+", 1, locked)}</div>`;
  const summary = reached(data) ? `Charged to ${percent(data.soc)}` : data.periods.length ? `Reaches ${percent(data.reach)} at ${when(data.periods.at(-1).end, data)}` : "Nothing planned";
  const noRate = !ui.can("max_cheap_rate") || !has(data.rate);
  return `<div class="card wk">
    <div class="mode">${choose("How to charge", "mode", MODES, data.mode, locked)}<span class="q">${ABOUT[data.mode] ?? ""}</span></div>
    <div class="day" aria-hidden="true"><span class="name"></span><div class="ruler"><span style="left:0">00</span><span class="mid" style="left:25%">06</span><span class="mid" style="left:50%">12</span><span class="mid" style="left:75%">18</span><span style="right:0">24</span></div></div>
    ${rows}
    <div class="edit"><strong>${!dated ? summary : chosen ? dateText(chosen.date) : "No day chosen"}</strong>${dated ? edge : ""}
      <div class="key last"><span>${swatch("var(--fill)")}Charging</span>${has(data.rate) ? `<span>${swatch("var(--cheap-key)")}${pence(data.rate)} or less</span>` : ""}</div></div>
  </div>
  <div class="four">
    ${data.mode === "cheap_top_up" ? `<div class="card temp"><span class="q">Charge to</span><b>${percent(data.limit)}</b><div class="read-only q">The car’s own limit</div><span class="q sm">Change it in the car’s app</span></div>`
      : `<div class="card temp"><span class="q">Charge to</span><b>${percent(data.target)}</b><div class="set">${targetNudges(data, ui)}</div><span class="q sm">Now ${percent(data.soc)}, car’s limit ${percent(data.limit)}</span></div>`}
    <div class="card temp"><span class="q">Price limit</span><b>${pence(data.rate)}</b><div class="set">${nudge("rate", "Lower price limit", "−", -0.5, noRate || data.rate <= -100)}${nudge("rate", "Raise price limit", "+", 0.5, noRate || data.rate >= 200)}</div><span class="q sm">${!dated || data.ceiling ? "Never charges above this" : "Shows what counts as cheap"}</span></div>
    ${dated ? `<div class="card temp"><span class="q">Stick to the limit</span><b>${data.ceiling ? "Always" : "If possible"}</b><div class="set">${toggle("hard_price_ceiling", "Never charge above the price limit", data.ceiling, !ui.can("hard_price_ceiling"))}</div><span class="q sm">${data.ceiling ? "May not be ready in time" : "Pays more if needed to be ready"}</span></div>`
      : `<div class="card temp"><span class="q">Charging speed</span><b>${has(data.amps) ? `${Math.round(data.amps)} A` : "–"}</b><div class="read-only q">${kilowatts(data.power)}</div><span class="q sm">Change it in the car’s app</span></div>`}
    <div class="card temp"><span class="q">Watch only</span><b>${data.watch ? "On" : "Off"}</b><div class="set">${toggle("monitoring_only", "Watch only", data.watch, !ui.can("monitoring_only"))}</div><span class="q sm">Shows the plan without charging</span></div>
  </div>`;
}

/* ---------- The page ---------- */

function pageView(data, ui) {
  return `<div class="page">${topView(data, ui)}
    ${data ? messageView(data, ui) + (ui.tab === "plan" ? planView : nowView)(data, ui)
      : `<div class="card empty tall" role="status"><div><strong class="lead">${esc(ui.waiting[0])}</strong><br>${esc(ui.waiting[1])}</div>${ui.waiting[2] ? '<button class="soft" data-do="retry">Try again</button>' : ""}</div>`}
    ${ui.problem ? `<div class="toast" role="alert">${esc(ui.problem)}</div>` : ""}
    <nav class="foot" aria-label="Pages">${TABS.map(([key, name]) => `<button data-do="tab" data-value="${key}" aria-pressed="${key === ui.tab}">${icon(ICONS[key])}${name}</button>`).join("")}</nav>
  </div>`;
}

/* ---------- Style ---------- */

const inset = (side) => `var(--safe-area-inset-${side},env(safe-area-inset-${side},0px))`;
const STYLE = `
:host{color-scheme:light;--bg:#EEF2F1;--soft:#EEF2F1;--card:#fff;--ink:#14211F;--muted:#4A5956;--seg:#DFE7E5;--past:#DFE7E5;--lift:#fff;--strong:#14211F;--on-strong:#fff;--line:#DCE4E2;
  --blue:#1F5FCC;--fill:#1F5FCC;--here:#1D55B8;--tag:#17418F;--shade:#CFE0FB;--active:#9CBFF5;--calm:#A9B8B4;--teal:#00897B;--cheap:#CBE6E1;--cheap-key:#9FD3CB;--price:#D3DDDA;--off:#7C8E8A;--note:#DCE8FB;--note-button:#fff;--focus:#2F6FDB}
:host([dark]){color-scheme:dark;--bg:#0F1817;--soft:#2A3836;--card:#1B2725;--ink:#EAF1EF;--muted:#A9B8B4;--seg:#263331;--past:#1F2B29;--lift:#465853;--strong:#EAF1EF;--on-strong:#14211F;--line:#33423F;
  --blue:#6FA3F5;--fill:#356FD2;--here:#8DB4F7;--tag:#C3D8FC;--shade:#24416F;--active:#6FA3F5;--calm:#667874;--teal:#35B5A5;--cheap:#23574F;--cheap-key:#23574F;--price:#465853;--off:#667874;--note:#1D3257;--note-button:#36528A;--focus:#8DB4F7}
:host{display:block;container-type:inline-size;min-height:100vh;min-height:100dvh;background:var(--bg);color:var(--ink);
  font:400 16px/1.35 "${FONT}",system-ui,sans-serif;-webkit-text-size-adjust:100%;-webkit-font-smoothing:antialiased}
*{box-sizing:border-box}
.page{max-width:1240px;margin:0 auto;display:flex;flex-direction:column;gap:20px;min-height:100vh;min-height:100dvh;
  padding:calc(24px + ${inset("top")}) calc(32px + ${inset("right")}) 32px calc(32px + ${inset("left")})}
button{font:inherit;color:inherit;border:0;background:none;cursor:pointer;min-height:44px;padding:0 16px;border-radius:12px;-webkit-tap-highlight-color:transparent;touch-action:manipulation}
button:disabled{opacity:.35;cursor:default}button:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.q{color:var(--muted);font-weight:500}.sm{font-size:14px}.lead{font-size:18px}.ink{color:var(--ink)}
.card{background:var(--card);border-radius:22px;padding:24px;min-width:0;display:flex;flex-direction:column;gap:16px}.big{gap:20px}
.empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;min-height:160px;text-align:center;color:var(--muted);padding:24px}.empty.tall{min-height:392px}
.top{display:flex;align-items:center;gap:12px}.menu{display:grid;place-items:center;width:44px;padding:0;flex:none}
.controls{display:flex;gap:12px;margin-left:auto;position:relative;min-width:0}
.seg{display:flex;gap:4px;padding:4px;background:var(--seg);border-radius:16px}.seg button{color:var(--muted);font-weight:600}.seg button[aria-pressed=true]{background:var(--lift);color:var(--ink);box-shadow:0 1px 3px #14211f26}
.boost{min-height:52px;background:var(--strong);color:var(--on-strong);font-weight:600;border-radius:16px;display:flex;align-items:center;justify-content:center;gap:10px;flex:none}
.boost.on{color:#fff;background:var(--fill);flex-direction:column;gap:0;line-height:1.2;font-variant-numeric:tabular-nums}.boost small{font-size:14px;font-weight:500}
.row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 16px}.head{align-items:flex-end;gap:16px}
.reads{display:flex;flex-wrap:wrap;align-items:flex-end;gap:14px 36px;font-variant-numeric:tabular-nums}.reads span{display:flex;align-items:center;gap:8px;color:var(--muted);font-weight:500}
.reads i,.key i{width:20px;height:4px;border-radius:2px;flex:none}.reads b{display:block;font-size:34px;font-weight:600;line-height:1.15}.reads .first{font-size:64px;font-weight:700;line-height:1;letter-spacing:-.03em}
.side{display:flex;flex-wrap:wrap;align-items:center;gap:12px}.status{display:flex;align-items:center;gap:8px;font-weight:600;padding-right:8px}.status>i{width:14px;height:14px;border-radius:4px;flex:none}
.soft{background:var(--soft);font-weight:600}.sq{width:44px;padding:0;background:var(--soft);font-size:22px;flex:none}.set{display:flex;align-items:center;gap:8px;min-height:44px}.reads .set{height:39px;min-height:0}.aim{min-width:74px}
.key{display:flex;flex-wrap:wrap;gap:6px 18px;color:var(--muted)}.key span{display:flex;align-items:center;gap:8px}.last{margin-left:auto}
.chart{display:grid;grid-template-columns:38px minmax(0,1fr);font-size:14px;color:var(--muted);font-variant-numeric:tabular-nums}.plot{position:relative;height:300px;touch-action:pan-y;user-select:none;-webkit-user-select:none}.lane{position:relative;height:72px;margin-top:16px}
.chart svg{display:block;width:100%;height:100%;border-radius:12px}.chart path{vector-effect:non-scaling-stroke}.scale{position:relative}.scale span{position:absolute;left:0;transform:translateY(-50%)}
.grid{stroke:var(--line);fill:none}.line{stroke-width:3.5;stroke-linejoin:round;fill:none}.dash{stroke:var(--ink);stroke-width:2;stroke-dasharray:6 5;fill:none}
.tag{position:absolute;padding-left:8px;font-weight:600;white-space:nowrap;pointer-events:none;color:var(--tag)}.tag.ink{color:var(--ink)}.tag.soon{top:26px;color:var(--muted);font-weight:500}
.cursor{position:absolute;top:0;bottom:0;border-left:2px solid var(--ink);pointer-events:none}.tip{position:absolute;top:8px;background:var(--strong);color:var(--on-strong);border-radius:12px;padding:10px 14px;pointer-events:none;white-space:nowrap;z-index:2;display:flex;flex-direction:column}
.hours{position:relative;height:20px;margin-top:8px}.hours span{position:absolute;white-space:nowrap}
.list>div{display:grid;grid-template-columns:minmax(0,1fr) auto 64px;align-items:center;gap:16px;padding:16px 0;border-top:1px solid var(--line);font-variant-numeric:tabular-nums}.list b{display:block;font-size:22px;font-weight:600}.list em{font-style:normal;text-align:right;color:var(--muted)}
.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;font-variant-numeric:tabular-nums}.fig{display:flex;align-items:baseline;gap:8px}.fig b{font-size:40px;font-weight:700;line-height:1;letter-spacing:-.02em}
.bars{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center}.bars strong{text-align:right}.bars i{display:block;height:18px;border-radius:6px;min-width:3px}
.wk{gap:10px}.day{display:flex;align-items:center;gap:12px}.name{width:104px;flex:none;font-weight:600;text-align:left;padding:0}.l24{position:relative;flex:1;height:48px;background:var(--soft);border-radius:12px;overflow:hidden;padding:0;min-width:0}
.l24 i{position:absolute;top:0;bottom:0;background:var(--cheap)}.l24 span{position:absolute;top:4px;bottom:4px;border-radius:9px;background:var(--fill);color:#fff;font-weight:600;display:grid;place-items:center;overflow:hidden}.l24 em{font-style:normal}
.ruler{position:relative;flex:1;height:20px;font-size:14px;color:var(--muted)}.ruler span{position:absolute}.mid{transform:translateX(-50%)}
.sw{padding:0;width:52px;flex:none;display:grid;place-items:center}.sw>i{display:block;width:52px;height:32px;padding:4px;border-radius:16px;background:var(--off);transition:background .15s}.sw>i>i{display:block;width:24px;height:24px;border-radius:50%;background:white;transition:transform .15s}.sw[aria-checked=true]>i{background:var(--fill)}.sw[aria-checked=true]>i>i{transform:translateX(20px)}
.edit{display:flex;flex-wrap:wrap;align-items:center;gap:12px 28px;padding-top:16px;margin-top:6px;border-top:1px solid var(--line);min-height:61px}.edit>strong{font-size:18px;min-width:200px}.edge{display:flex;align-items:center;gap:6px;font-variant-numeric:tabular-nums}.edge b{font-size:22px;min-width:66px;text-align:center}
.four{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:20px}.temp{gap:10px;padding:20px}.temp b{font-size:32px;line-height:1.1;font-variant-numeric:tabular-nums}
.alert{flex-direction:row;align-items:center;justify-content:space-between;background:#8A2F08;color:#fff;flex-wrap:wrap;gap:14px}.alert strong{font-size:20px;display:block}.fix{background:white;color:#8A2F08;font-weight:600}.alert button:focus-visible{outline-color:#fff}
.toast{position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);background:var(--strong);color:var(--on-strong);border-radius:14px;padding:14px 18px;z-index:9;width:max-content;max-width:min(520px,calc(100% - 32px));font-weight:500}
.foot{display:none}
@container (max-width:980px){.four{grid-template-columns:repeat(2,minmax(0,1fr))}.cards{grid-template-columns:repeat(2,minmax(0,1fr))}.cards>:last-child{grid-column:1/-1}}
@container (max-width:760px){
  .page{gap:12px;padding:calc(12px + ${inset("top")}) calc(12px + ${inset("right")}) 0 calc(12px + ${inset("left")})}
  .tabs,.minor,.long{display:none}.top{gap:4px}.controls{flex:1;gap:8px}.controls .seg{flex:1}.controls .seg button{flex:1;padding:0 6px}
  .card{padding:18px;border-radius:18px}.head{gap:14px}.reads{gap:12px 24px}.reads .first{font-size:48px}.reads b{font-size:26px}.reads .set{height:30px}
  .side{width:100%;justify-content:space-between}.side .seg button{padding:0 12px}.status{padding:0}.plot{height:230px}
  .cards{grid-template-columns:minmax(0,1fr);gap:12px}
  .four{gap:12px}.temp{padding:14px}.temp b{font-size:28px}.temp .sq{flex:1}
  .day{gap:8px}.name{width:50px}.wk{padding:14px 12px 18px 14px}.edit>strong{flex:1 1 100%}.edge{flex:1;gap:2px}.edge b{font-size:20px;min-width:54px;flex:1}
  .key{font-size:14px}.empty.tall{min-height:300px}
  .foot{display:flex;position:sticky;bottom:0;z-index:4;margin:auto calc(-12px - ${inset("right")}) 0 calc(-12px - ${inset("left")});background:var(--card);border-top:1px solid var(--line);padding:6px 8px calc(6px + ${inset("bottom")})}
  .foot button{flex:1;padding:0;min-height:56px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-size:14px;font-weight:600;color:var(--muted)}.foot button[aria-pressed=true]{color:var(--here)}
  .toast{bottom:calc(88px + env(safe-area-inset-bottom,0px))}
}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
.l24[aria-pressed=true]{box-shadow:inset 0 0 0 2px var(--ink)}
.l24 .by,.l24[aria-pressed=true] .by{left:auto;top:0;bottom:0;width:4px;border-radius:0;background:var(--ink)}
.l24 .none{background:none;color:var(--muted);font-weight:500;left:16px;display:flex;align-items:center}
.l24 .past{background:var(--past);border-radius:0;top:0;bottom:0;left:0}
.facts{display:grid;gap:10px;margin:0}.facts div{display:flex;justify-content:space-between;gap:12px}.facts dt{color:var(--muted);font-weight:500}.facts dd{margin:0;font-weight:700;text-align:right}
.note{flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 20px;padding:18px 24px;background:var(--note)}.note strong{display:block;font-size:18px}
.note .soft{background:var(--note-button)}.mode{display:flex;flex-wrap:wrap;align-items:center;gap:12px 20px;padding-bottom:10px}
.temp .set{min-height:44px}.read-only{min-height:44px;display:flex;align-items:center}
.theme{width:52px;min-height:52px;padding:0;display:grid;place-items:center;flex:none;background:var(--seg);border-radius:16px}
@container (max-width:760px){.controls .boost{padding:0 14px}}
.by-line{stroke:var(--ink);stroke-width:2;fill:none}.name:disabled,.l24:disabled{opacity:1}
.which{display:flex;align-items:center;gap:12px}.which select{font:inherit;font-weight:600;color:var(--ink);background:var(--card);border:0;border-radius:12px;min-height:44px;padding:0 12px;min-width:0;max-width:100%}
.which select:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
@container (max-width:760px){.note{padding:16px 18px}.mode .seg{width:100%}.mode .seg button{flex:1;padding:0 4px}.wk .l24 .none{left:10px;font-size:14px}}
@container (max-width:350px){.controls{gap:4px}.controls .boost{padding:0 8px}.controls .seg button{padding:0 4px}.menu{width:36px}.theme{width:44px}}
`;

/* ---------- The element ---------- */

/** Change the page to match new markup, keeping focus and touches alive. */
function morph(from, to) {
  const [old, fresh] = [[...from.childNodes], [...to.childNodes]];
  fresh.forEach((node, i) => {
    const current = old[i];
    if (!current) { from.append(node); return; }
    if (current.nodeType !== node.nodeType || current.nodeName !== node.nodeName) { current.replaceWith(node); return; }
    if (node.nodeType !== 1) {
      if (current.data !== node.data) current.data = node.data;
      return;
    }
    for (const { name } of [...current.attributes]) if (!node.hasAttribute(name)) current.removeAttribute(name);
    for (const { name, value } of node.attributes) if (current.getAttribute(name) !== value) current.setAttribute(name, value);
    morph(current, node);
  });
  old.slice(fresh.length).forEach((node) => node.remove());
}

let fontLoaded = false;
function loadFont() {
  if (fontLoaded || typeof FontFace === "undefined") return;
  fontLoaded = true;
  const face = new FontFace(FONT, `url(${new URL("figtree.woff2", import.meta.url)})`, { weight: "300 900", display: "swap" });
  face.load().then((font) => document.fonts.add(font), () => { fontLoaded = false; });
}

function savedTheme() {
  try {
    const theme = localStorage.getItem(THEME_KEY);
    return theme === "dark" || theme === "light" ? theme : null;
  } catch { return null; }
}

class EVChargePanel extends HTMLElement {
  constructor() {
    super();
    this._ui = { tab: "now", view: "chart", hover: null, problem: null, menuButton: false };
    this._groups = [];
    this._registry = null;
    this._registryError = "";
    this._epoch = 0;
    this._changes = {};
    this._sent = {};
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${STYLE}</style><div></div>`;
    this._body = root.lastElementChild;
    root.addEventListener("click", (event) => this._click(event));
    root.addEventListener("change", (event) => { if (event.target.matches("[data-controller]")) this._select(event.target.value); });
    for (const name of ["pointerdown", "pointermove"]) root.addEventListener(name, (event) => this._scrub(event));
    root.addEventListener("pointerout", (event) => {
      if (this._ui.hover !== null && !event.relatedTarget?.closest?.("[data-plot]")) this._set({ hover: null });
    });
    this._otherTab = (event) => { if (event.key === THEME_KEY) this._render(); };
  }

  connectedCallback() {
    this._connected = true;
    this._registry = null;
    this._registryError = "";
    loadFont();
    window.addEventListener("storage", this._otherTab);
    // The chart starts at "now", so it has to move along between updates.
    this._tick = setInterval(() => { if (!document.hidden) this._render(); }, MINUTE);
    this._connect();
    this._render();
  }

  disconnectedCallback() {
    this._save();
    this._connected = false;
    clearInterval(this._tick);
    window.removeEventListener("storage", this._otherTab);
    this._disconnect();
  }

  set hass(hass) {
    const old = this._hass?.connection;
    this._hass = hass;
    this._updateMenuButton();
    if (old && old !== hass?.connection) {
      this._disconnect();
      this._registry = null;
      this._registryError = "";
    }
    this._connect();
    this._refresh();
  }

  get hass() { return this._hass; }

  set narrow(value) { this._narrow = value; this._updateMenuButton(); }

  _updateMenuButton() {
    const show = Boolean(this._narrow || this._hass?.dockedSidebar === "always_hidden");
    if (show !== this._ui.menuButton) this._set({ menuButton: show });
  }

  /* ----- Finding the controllers ----- */

  _disconnect() {
    this._epoch += 1;
    this._loading = false;
    this._unsubscribe?.();
    this._unsubscribe = null;
    this._subscribedConnection = null;
    this._subscriptionTask = null;
    clearTimeout(this._registryTimer);
    this._registryTimer = null;
    this._registryRefreshPending = false;
  }

  async _connect() {
    if (!this._connected || !this._hass?.callWS || this._loading) return;
    const { connection } = this._hass;
    const epoch = this._epoch;
    if (connection?.subscribeMessage && this._subscribedConnection !== connection) {
      this._subscribedConnection = connection;
      // Subscribe before the first snapshot so a registry change during the
      // request queues a fresh snapshot instead of disappearing in a race.
      this._subscriptionTask = Promise.resolve().then(() => connection.subscribeMessage(
        () => this._scheduleRegistry(), { type: "subscribe_events", event_type: "entity_registry_updated" },
      )).then((unsubscribe) => {
        if (!this._connected || epoch !== this._epoch) unsubscribe();
        else this._unsubscribe = unsubscribe;
      }).catch(() => {
        // State updates and the first discovery still work without this.
      });
    }
    await this._subscriptionTask;
    if (this._connected && epoch === this._epoch && this._registry === null && !this._registryError) await this._loadRegistry();
  }

  _scheduleRegistry() {
    if (!this._connected) return;
    this._registryRefreshPending = true;
    if (this._loading || this._registryTimer) return;
    this._registryTimer = setTimeout(() => {
      this._registryTimer = null;
      this._loadRegistry();
    }, 200);
  }

  async _loadRegistry() {
    if (!this._connected) return;
    if (this._loading) { this._registryRefreshPending = true; return; }
    clearTimeout(this._registryTimer);
    this._registryTimer = null;
    this._registryRefreshPending = false;
    this._loading = true;
    const epoch = this._epoch;
    try {
      const registry = await this._hass.callWS({ type: "config/entity_registry/list" });
      if (!this._connected || epoch !== this._epoch) return;
      if (!Array.isArray(registry)) throw new Error("The entity registry response was invalid.");
      this._registry = registry;
      const grouped = new Map();
      for (const item of registry) {
        if (item.platform !== DOMAIN || !item.config_entry_id || item.disabled_by) continue;
        const key = KEYS.find((name) => item.unique_id === `${item.config_entry_id}_${name}`);
        if (!key) continue;
        if (!grouped.has(item.config_entry_id)) grouped.set(item.config_entry_id, { id: item.config_entry_id, entities: {} });
        grouped.get(item.config_entry_id).entities[key] = item.entity_id;
      }
      this._groups = [...grouped.values()].filter((group) => group.entities.status);
      this._registryError = "";
      if (!this._groups.some((group) => group.id === this._selected)) this._select(this._groups[0]?.id);
    } catch (error) {
      if (epoch === this._epoch) this._registryError = error?.message || String(error);
    } finally {
      if (epoch === this._epoch) {
        this._loading = false;
        this._refresh(true);
        if (this._registryRefreshPending) this._scheduleRegistry();
      }
    }
  }

  _select(id) {
    this._save();
    this._selected = id;
    this._changes = {};
    this._sent = {};
    this._refresh(true);
  }

  _group() { return this._groups.find((group) => group.id === this._selected); }
  _state(key) { return this._hass?.states?.[this._group()?.entities[key]]; }
  _zone() { return this._hass?.config?.time_zone || "UTC"; }
  _can(key) {
    const state = this._state(key);
    // A button's state is "unknown" until it is first pressed.
    return Boolean(state) && state.state !== "unavailable" && (key === "resume" || state.state !== "unknown");
  }

  /* ----- Drawing ----- */

  /** Draw again when something this page shows has changed. */
  _refresh(force = false) {
    if (!this._hass) return;
    const refs = [...KEYS.map((key) => this._state(key)), this._zone(), this._hass.themes?.darkMode, this._selected];
    if (!force && this._refs && refs.every((value, i) => value === this._refs[i])) return;
    this._refs = refs;
    for (const key of Object.keys(this._sent)) if (this._confirmed(key)) this._forget(key);
    this._render();
  }

  _data() {
    return readData((key) => this._state(key), this._changes, this._zone(), Date.now());
  }

  _waiting() {
    if (this._registryError) return ["The controller couldn’t be loaded", this._registryError, true];
    if (this._registry === null) return ["Loading…", "", false];
    if (!this._group()) return ["No EV Charge Controller found", "Add it in Settings, under Devices & services.", true];
    if (!this._can("status")) return ["Charging data is unavailable", "The controller is starting, or needs a look in Settings.", false];
    return null;
  }

  _dark() {
    const saved = savedTheme() ?? this._theme;
    return saved ? saved === "dark" : this._hass?.themes?.darkMode ?? matchMedia("(prefers-color-scheme: dark)").matches;
  }

  _set(changes) {
    Object.assign(this._ui, changes);
    this._render();
  }

  _render() {
    if (!this._hass) return;
    const waiting = this._waiting();
    const dark = this._dark();
    this.toggleAttribute("dark", dark);
    const template = document.createElement("template");
    template.innerHTML = pageView(waiting ? null : this._data(), {
      ...this._ui, dark, waiting, selected: this._selected, can: (key) => this._can(key),
      groups: this._groups.map(({ id, entities }) => ({ id, name: (this._hass.states?.[entities.status]?.attributes?.friendly_name || "EV Charge Controller").replace(/\s+Status$/i, "") })),
    });
    morph(this._body, template.content);
    const select = this._body.querySelector("[data-controller]");
    if (select) select.value = this._selected;
  }

  _complain(problem) {
    clearTimeout(this._complaint);
    this._set({ problem });
    this._complaint = setTimeout(() => this._set({ problem: null }), 6000);
  }

  /* ----- Changes: shown at once, then kept until Home Assistant confirms them ----- */

  _confirmed(key) {
    const [state, value] = [this._state(key)?.state, this._changes[key]];
    if (key === "mode") return state === value;
    if (key === "deadline") {
      const t = instant(state);
      if (!has(t)) return false;
      const { date, minute } = wall(t, this._zone());
      return `${date}T${minuteText(minute)}` === value;
    }
    return typeof value === "boolean" ? (state === "on") === value : number(state) === value;
  }

  _forget(key) {
    clearTimeout(this._sent[key]);
    delete this._sent[key];
    delete this._changes[key];
  }

  _change(changes) {
    for (const key of Object.keys(changes)) this._forget(key);
    Object.assign(this._changes, changes);
    this._render();
  }

  /** Change the charging request. Saved in one go when the tapping stops. */
  _edit(changes) {
    this._change(changes);
    clearTimeout(this._saving);
    this._saving = setTimeout(() => this._save(), 700);
  }

  _save() {
    clearTimeout(this._saving);
    const waiting = REQUEST.filter((key) => this._changes[key] !== undefined && !this._sent[key]);
    // "Ready by" means nothing without a time, so it waits for one.
    if (!waiting.length || (this._changes.mode === "deadline" && !this._data().deadline)) return;
    this._send(waiting, DOMAIN, "set_request", { config_entry_id: this._selected, ...Object.fromEntries(waiting.map((key) => [key, this._changes[key]])) });
  }

  async _send(keys, domain, service, data) {
    const [group, asked] = [this._selected, keys.map((key) => [key, this._changes[key]])];
    const each = (act) => {
      if (this._selected !== group) return false;
      const same = asked.filter(([key, value]) => this._changes[key] === value);
      same.forEach(([key]) => act(key));
      return same.length > 0 || !asked.length;
    };
    each((key) => { this._sent[key] = -1; });
    try {
      await this._hass.callService(domain, service, data);
      each((key) => {
        if (this._confirmed(key)) { this._forget(key); return; }
        this._sent[key] = setTimeout(() => {
          this._forget(key);
          this._complain("Home Assistant didn’t confirm that change.");
        }, 10000);
      });
      this._render();
    } catch (error) {
      each((key) => this._forget(key));
      this._complain(error?.message || "That didn’t reach Home Assistant. Try again.");
    }
  }

  /* ----- Taps ----- */

  _click(event) {
    const button = event.target.closest?.("[data-do]");
    if (!button || button.disabled) return;
    const { do: action, value, by } = button.dataset;
    this[`_do_${action}`]({ value, by: Number(by) });
  }

  _do_sidebar() { this.dispatchEvent(new Event("hass-toggle-menu", { bubbles: true, composed: true })); }
  _do_tab({ value }) {
    this._set({ tab: value, hover: null });
    (this.ownerDocument.scrollingElement ?? this).scrollTo?.(0, 0);
  }
  _do_view({ value }) { this._set({ view: value, hover: null }); }
  _do_retry() { this._registryError = ""; this._loadRegistry(); this._render(); }

  _do_theme() {
    this._theme = this._dark() ? "light" : "dark";
    try { localStorage.setItem(THEME_KEY, this._theme); } catch { /* Storage is blocked: it lasts for this visit. */ }
    this._render();
  }

  _switch(key, on) {
    if (!this._can(key)) return;
    this._change({ [key]: on });
    this._send([key], "switch", on ? "turn_on" : "turn_off", { entity_id: this._group().entities[key] });
  }

  _do_auto({ value }) {
    const on = value === "true";
    if (on !== this._data().auto) this._switch("automatic_control", on);
  }

  _do_toggle({ value }) {
    const now = { boost: "boost", monitoring_only: "watch", hard_price_ceiling: "ceiling" }[value];
    const on = !this._data()[now];
    if (value === "hard_price_ceiling") this._edit({ [value]: on });
    else this._switch(value, on);
  }

  _do_resume() { if (this._can("resume")) this._send([], "button", "press", { entity_id: this._group().entities.resume }); }

  /** Asking again for the same target starts a finished request afresh. */
  _do_again() { this._send([], DOMAIN, "set_request", { config_entry_id: this._selected, target_percent: this._data().target }); }

  _do_mode({ value }) { if (value !== this._data().mode) this._edit({ mode: value }); }

  _do_target({ by }) {
    const { target } = this._data();
    const next = by > 0 ? Math.floor(target / by) * by + by : Math.ceil(target / -by) * -by + by;
    this._edit({ target_percent: Math.max(5, Math.min(100, next)) });
  }

  _do_rate({ by }) {
    const { rate } = this._data();
    this._edit({ max_cheap_rate: Math.max(-100, Math.min(200, Math.round((rate + by) * 10) / 10)) });
  }

  _do_day({ value }) {
    const deadline = onDay(this._data(), value);
    if (deadline) this._edit({ deadline });
  }

  _do_by({ by }) {
    const deadline = laterBy(this._data(), by);
    if (deadline) this._edit({ deadline });
  }

  /* ----- Reading the chart ----- */

  _scrub(event) {
    const plot = event.target.closest?.("[data-plot]");
    if (!plot) return;
    const area = plot.getBoundingClientRect();
    this._set({ hover: Math.max(0, Math.min(0.9999, (event.clientX - area.left) / area.width)) });
  }
}

if (!customElements.get("ev-charge-panel")) customElements.define("ev-charge-panel", EVChargePanel);
