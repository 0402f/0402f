import fs from "node:fs";
import path from "node:path";

const USER = process.env.GITHUB_USER || "0402f";
const TOKEN = process.env.GITHUB_TOKEN;
if (!TOKEN) throw new Error("GITHUB_TOKEN is required");

const WIDTH = 53;
const HEIGHT = 7;
const SIZE_CELL = 16;
const SIZE_DOT = 12;
const STEP_MS = 50;
const TARGET_FILLED = 150;
const SNAKE_LEN = 4;
const START = Array.from({ length: SNAKE_LEN }, (_, i) => [i, -1]);
const DIRS = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

const PALETTES = {
  light: {
    border: "#1b1f230a",
    snake: "#8b5cf6",
    empty: "#ebedf0",
    dots: { 1: "#9be9a8", 2: "#40c463", 3: "#30a14e", 4: "#216e39" },
  },
  dark: {
    border: "#1b1f230a",
    snake: "#a78bfa",
    empty: "#161b22",
    dots: { 1: "#01311f", 2: "#034525", 3: "#0f6d31", 4: "#00c647" },
  },
};

const mulberry32 = (a) => () => {
  a |= 0;
  a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const hashString = (str) => {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

async function fetchCalendar() {
  const query = `query($login:String!){user(login:$login){contributionsCollection{contributionCalendar{weeks{contributionDays{contributionLevel weekday}}}}}}`;
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "profile-snake-generator",
    },
    body: JSON.stringify({ query, variables: { login: USER } }),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(JSON.stringify(json.errors));
  const weeks =
    json.data.user.contributionsCollection.contributionCalendar.weeks;
  const levels = new Map();
  weeks.forEach((week, x) => {
    for (const day of week.contributionDays) {
      const lv =
        { FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 }[
          day.contributionLevel
        ] || 0;
      if (lv > 0) levels.set(`${x},${day.weekday}`, lv);    }
  });
  return { width: weeks.length, levels };
}

function buildGrid(calendar) {
  const W = Math.min(WIDTH, calendar.width || WIDTH);
  const grid = new Uint8Array(W * HEIGHT);
  let filled = 0;
  for (const [k, lv] of calendar.levels) {
    const [x, y] = k.split(",").map(Number);
    if (x < W && y < HEIGHT && !grid[x * HEIGHT + y]) {
      grid[x * HEIGHT + y] = lv;
      filled++;
    }
  }
  if (filled < TARGET_FILLED) {
    const rand = mulberry32(hashString(`${USER}:snake-grid`));
    const cells = [];
    for (let x = 0; x < W; x++)
      for (let y = 0; y < HEIGHT; y++) cells.push([x, y]);
    for (let i = cells.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [cells[i], cells[j]] = [cells[j], cells[i]];
    }
    const LEVEL_POOL = [1, 1, 1, 1, 2, 2, 2, 3, 3, 4];
    for (const [x, y] of cells) {
      if (filled >= TARGET_FILLED) break;
      if (grid[x * HEIGHT + y]) continue;
      grid[x * HEIGHT + y] = LEVEL_POOL[Math.floor(rand() * LEVEL_POOL.length)];
      filled++;
    }
  }
  return { W, grid };
}

const keyOf = (snake) => snake.map(([x, y]) => `${x},${y}`).join(";");

function bfs(start, isGoal, W) {
  const startKey = keyOf(start);
  const prev = new Map([[startKey, null]]);
  const states = new Map([[startKey, start]]);
  const queue = [startKey];
  for (let qi = 0; qi < queue.length; qi++) {
    const k = queue[qi];
    const snake = states.get(k);
    if (isGoal(snake)) {
      const trail = [];
      let cur = k;
      while (cur !== startKey) {
        trail.push(states.get(cur));
        cur = prev.get(cur);
      }
      return trail.reverse();
    }
    const [hx, hy] = snake[0];
    for (const [dx, dy] of DIRS) {
      const nx = hx + dx;
      const ny = hy + dy;
      if (nx < 0 || nx >= W || ny < -1 || ny >= HEIGHT) continue;
      let blocked = false;
      for (let i = 0; i < snake.length - 1; i++) {
        if (snake[i][0] === nx && snake[i][1] === ny) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      const next = [[nx, ny], ...snake.slice(0, snake.length - 1)];
      const nk = keyOf(next);
      if (prev.has(nk)) continue;
      prev.set(nk, k);
      states.set(nk, next);
      queue.push(nk);
    }
  }
  return null;
}

function solveChain(W, grid) {
  const food = new Set();
  for (let x = 0; x < W; x++)
    for (let y = 0; y < HEIGHT; y++)
      if (grid[x * HEIGHT + y]) food.add(`${x},${y}`);

  const chain = [START.map((c) => c.slice())];
  let snake = chain[0];

  while (food.size) {
    const path = bfs(snake, (s) => food.has(`${s[0][0]},${s[0][1]}`), W);
    if (!path) throw new Error(`no route to food, remaining: ${food.size}`);
    for (const state of path) {
      chain.push(state);
      food.delete(`${state[0][0]},${state[0][1]}`);
    }
    snake = chain[chain.length - 1];
  }

  const startKey = keyOf(START);
  const back = bfs(snake, (s) => keyOf(s) === startKey, W);
  if (!back) throw new Error("no route back to start pose");
  chain.push(...back);
  return chain;
}

const pct = (t) => `${parseFloat((t * 100).toFixed(2))}%`;

function buildSvg(W, grid, chain, palette) {
  const duration = STEP_MS * chain.length;
  const css = [];
  const elements = [];

  css.push(`:root{--cb:${palette.border};--cs:${palette.snake};--ce:${palette.empty};--c1:${palette.dots[1]};--c2:${palette.dots[2]};--c3:${palette.dots[3]};--c4:${palette.dots[4]}}`);
  css.push(`.c{shape-rendering:geometricPrecision;fill:var(--ce);stroke-width:1px;stroke:var(--cb)}`);

  const remaining = Uint8Array.from(grid);
  const eatTime = new Map();
  for (let i = 0; i < chain.length; i++) {
    const [hx, hy] = chain[i][0];
    if (hx < 0 || hx >= W || hy < 0 || hy >= HEIGHT) continue;
    const idx = hx * HEIGHT + hy;
    if (remaining[idx]) {
      remaining[idx] = 0;
      eatTime.set(idx, i / chain.length);
    }
  }

  let colored = 0;
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < HEIGHT; y++) {
      const idx = x * HEIGHT + y;
      const level = grid[idx];
      let cls = "c";
      if (level) {
        const id = `e${(colored++).toString(36)}`;
        cls = `c ${id}`;
        const t = eatTime.get(idx);
        css.push(
          `@keyframes ${id}{${pct(t - 0.0001)}{fill:var(--c${level})}${pct(t + 0.0001)},100%{fill:var(--ce)}}`,
          `.c.${id}{fill:var(--c${level});animation:${id} ${duration}ms linear infinite}`,
        );
      }
      elements.push(
        `<rect class="${cls}" x="${x * SIZE_CELL + (SIZE_CELL - SIZE_DOT) / 2}" y="${y * SIZE_CELL + (SIZE_CELL - SIZE_DOT) / 2}" width="${SIZE_DOT}" height="${SIZE_DOT}" rx="2" ry="2"/>`,
      );
    }
  }

  const snakeParts = Array.from({ length: SNAKE_LEN }, (_, part) =>
    chain.map((state) => state[part]),
  );

  css.push(`.s{shape-rendering:geometricPrecision;fill:var(--cs)}`);
  snakeParts.forEach((positions, i) => {
    const dMin = SIZE_DOT * 0.8;
    const dMax = SIZE_CELL * 0.9;
    const iMax = Math.min(4, snakeParts.length);
    const u = (1 - Math.min(i, iMax) / iMax) ** 2;
    const size = dMin + (dMax - dMin) * u;
    const offset = (SIZE_CELL - size) / 2;
    const radius = Math.min(4.5, (4 * size) / SIZE_DOT);
    elements.push(
      `<rect class="s s${i}" x="${offset.toFixed(1)}" y="${offset.toFixed(1)}" width="${size.toFixed(1)}" height="${size.toFixed(1)}" rx="${radius.toFixed(1)}" ry="${radius.toFixed(1)}"/>`,
    );

    const timed = positions.map((pos, idx) => ({ pos, t: idx / positions.length }));
    const compressed = timed.filter((p, i, arr) => {
      if (i === 0 || i === arr.length - 1) return true;
      const prev = arr[i - 1].pos;
      const next = arr[i + 1].pos;
      return !(
        Math.abs((prev[0] + next[0]) / 2 - p.pos[0]) < 0.01 &&
        Math.abs((prev[1] + next[1]) / 2 - p.pos[1]) < 0.01
      );
    });
    const keyframes = compressed
      .map(
        ({ pos: [x, y], t }) =>
          `${pct(t)}{transform:translate(${x * SIZE_CELL}px,${y * SIZE_CELL}px)}`,
      )
      .join("");
    const [sx, sy] = positions[0];
    css.push(
      `@keyframes s${i}{${keyframes}}`,
      `.s.s${i}{transform:translate(${sx * SIZE_CELL}px,${sy * SIZE_CELL}px);animation:s${i} ${duration}ms linear infinite}`,
    );
  });

  const width = (W + 2) * SIZE_CELL;
  const height = (HEIGHT + 4) * SIZE_CELL;
  const viewBox = `${-SIZE_CELL} ${-2 * SIZE_CELL} ${width} ${height}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}" role="img" aria-label="${USER} contribution snake">`,
    `<desc>Contribution snake animation for ${USER}</desc>`,
    `<style>${css.join("")}</style>`,
    ...elements,
    `</svg>`,
  ].join("");
}

const calendar = await fetchCalendar();
const { W, grid } = buildGrid(calendar);
const chain = solveChain(W, grid);

const outDir = path.resolve("dist");
fs.mkdirSync(outDir, { recursive: true });
for (const [name, palette] of Object.entries(PALETTES)) {
  const svg = buildSvg(W, grid, chain, palette);
  const file = path.join(outDir, name === "light" ? "snake.svg" : "snake-dark.svg");
  fs.writeFileSync(file, svg);
  console.log(`wrote ${file} (${(svg.length / 1024).toFixed(1)} KB, ${chain.length} steps, ${STEP_MS * chain.length}ms loop)`);
}
