import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const profileUrl = "https://api.codolio.com/profile?userKey=sugaa.shourya";
const outputPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../assets/coding-activity.svg",
);
const dayMs = 24 * 60 * 60 * 1000;
const colors = {
  background: "#0D1117",
  panel: "#111821",
  panelRaised: "#161B22",
  border: "#273244",
  text: "#E6EDF3",
  muted: "#8B949E",
  purple: "#A78BFA",
  blue: "#38BDF8",
  green: ["#161B22", "#0E4429", "#006D32", "#26A641", "#39D353"],
};

const expectedHandles = {
  leetcode: "shourya_kumar01",
  codeforces: "sugaa.shourya",
  codechef: "wide_pine_15",
};

function assertCount(value, label) {
  const count = Number(value);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error(`Codolio returned an invalid ${label}.`);
  }
  return count;
}

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&apos;",
    };
    return entities[character];
  });
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(value);
}

function text(x, y, value, size, fill, weight = 400, extra = "") {
  return `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" font-weight="${weight}" ${extra}>${escapeXml(value)}</text>`;
}

function roundedRect(x, y, width, height, fill, stroke = "none", radius = 14) {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" stroke="${stroke}" />`;
}

function normalizeDailyCalendar(calendar, platform) {
  if (!calendar || typeof calendar !== "object" || Array.isArray(calendar)) {
    throw new Error(`Codolio returned no activity calendar for ${platform}.`);
  }

  const entries = Object.entries(calendar);
  if (entries.length === 0) {
    throw new Error(`Codolio returned an empty activity calendar for ${platform}.`);
  }

  return entries.map(([timestamp, rawCount]) => {
    const seconds = Number(timestamp);
    const count = Number(rawCount);
    const date = new Date(seconds * 1000);
    if (
      !Number.isFinite(seconds) ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      Number.isNaN(date.getTime())
    ) {
      throw new Error(`Codolio returned an invalid activity entry for ${platform}.`);
    }

    return [date.toISOString().slice(0, 10), count];
  });
}

async function loadProfile() {
  const response = await fetch(profileUrl, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Shourya-Kumar-GitHub-Profile-Dashboard",
    },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`Codolio profile request failed with HTTP ${response.status}.`);
  }

  const payload = await response.json();
  if (
    payload?.status?.success !== true ||
    !Array.isArray(payload?.data?.platformProfiles?.platformProfiles)
  ) {
    throw new Error("Codolio returned an unexpected public profile response.");
  }

  const profiles = new Map(
    payload.data.platformProfiles.platformProfiles.map((profile) => [
      profile.platform,
      profile,
    ]),
  );

  for (const [platform, expectedHandle] of Object.entries(expectedHandles)) {
    const profile = profiles.get(platform);
    if (profile?.userStats?.handle !== expectedHandle) {
      throw new Error(`Codolio profile handle is missing or changed for ${platform}.`);
    }
  }

  return profiles;
}

function readPlatform(profiles, platform) {
  const profile = profiles.get(platform);
  const userStats = profile.userStats;
  const questions = assertCount(
    profile.totalQuestionStats?.totalQuestionCounts,
    `${platform} question total`,
  );
  const contests = profile.contestActivityStats?.contestActivityList;
  if (!Array.isArray(contests)) {
    throw new Error(`Codolio returned invalid contest data for ${platform}.`);
  }

  const badges = profile.badgeStats?.badgeList;
  const calendar = normalizeDailyCalendar(
    profile.dailyActivityStatsResponse?.submissionCalendar,
    platform,
  );

  return {
    questions,
    contests: contests.length,
    badges: Array.isArray(badges) ? badges.length : 0,
    currentRating: assertCount(userStats.currentRating, `${platform} current rating`),
    maxRating: assertCount(userStats.maxRating, `${platform} best rating`),
    rank: userStats.rank ?? "",
    stars: assertCount(userStats.stars ?? 0, `${platform} stars`),
    calendar,
  };
}

function buildDashboard(profiles) {
  const leetcode = readPlatform(profiles, "leetcode");
  const codeforces = readPlatform(profiles, "codeforces");
  const codechef = readPlatform(profiles, "codechef");
  const mergedCalendar = new Map();

  for (const platform of [leetcode, codeforces, codechef]) {
    for (const [date, count] of platform.calendar) {
      mergedCalendar.set(date, (mergedCalendar.get(date) ?? 0) + count);
    }
  }

  const activeDates = [...mergedCalendar.entries()]
    .filter(([, count]) => count > 0)
    .map(([date]) => date)
    .sort();
  if (activeDates.length === 0) {
    throw new Error("Codolio returned no active days across the linked profiles.");
  }

  let bestStreak = 0;
  let streak = 0;
  let previousDate = null;
  for (const date of activeDates) {
    const currentDate = new Date(`${date}T00:00:00.000Z`);
    streak =
      previousDate && currentDate.getTime() - previousDate.getTime() === dayMs
        ? streak + 1
        : 1;
    bestStreak = Math.max(bestStreak, streak);
    previousDate = currentDate;
  }

  const topics = Object.entries(
    profiles.get("leetcode").topicAnalysisStats?.topicWiseDistribution ?? {},
  )
    .map(([name, count]) => [name, assertCount(count, `topic count for ${name}`)])
    .sort((left, right) => right[1] - left[1])
    .slice(0, 10);
  if (topics.length === 0) {
    throw new Error("Codolio returned no DSA topic analysis.");
  }

  const difficulty = profiles.get("leetcode").totalQuestionStats;
  const dsaQuestions = leetcode.questions;
  const competitiveQuestions = codeforces.questions + codechef.questions;
  const totalQuestions = dsaQuestions + competitiveQuestions;
  const totalContests = leetcode.contests + codeforces.contests + codechef.contests;
  const totalBadges = leetcode.badges + codeforces.badges + codechef.badges;
  const totalSubmissions = [...mergedCalendar.values()].reduce(
    (total, count) => total + count,
    0,
  );
  const activeDays = mergedCalendar.size;

  if (totalQuestions === 0 || totalContests === 0) {
    throw new Error("Codolio returned incomplete or inconsistent profile totals.");
  }

  const today = new Date();
  const todayUtc = Date.UTC(
    today.getUTCFullYear(),
    today.getUTCMonth(),
    today.getUTCDate(),
  );
  const firstDay = todayUtc - 364 * dayMs;
  const gridStart = firstDay - new Date(firstDay).getUTCDay() * dayMs;
  const weekCount = Math.ceil((todayUtc - gridStart + dayMs) / (7 * dayMs));
  const gridX = 129;
  const gridY = 311;
  const cellSize = 13;
  const cellGap = 4;
  const weekStep = cellSize + cellGap;
  const todayIso = new Date(todayUtc).toISOString().slice(0, 10);
  const firstDayIso = new Date(firstDay).toISOString().slice(0, 10);
  const visibleCounts = [...mergedCalendar.entries()]
    .filter(([date]) => date >= firstDayIso && date <= todayIso)
    .map(([, count]) => count);
  const maxDailySubmissions = Math.max(1, ...visibleCounts);
  const svg = [];

  svg.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1000" viewBox="0 0 1200 1000" role="img" aria-labelledby="title description">`,
    `<title id="title">Shourya Kumar coding activity dashboard</title>`,
    `<desc id="description">${formatNumber(totalQuestions)} questions solved across LeetCode, Codeforces, and CodeChef, with one combined activity calendar and current platform ratings.</desc>`,
    `<defs>
      <linearGradient id="topGlow" x1="0" y1="0" x2="1200" y2="400" gradientUnits="userSpaceOnUse">
        <stop stop-color="#A78BFA" stop-opacity=".2" />
        <stop offset="1" stop-color="#38BDF8" stop-opacity=".03" />
      </linearGradient>
      <linearGradient id="barGradient" x1="0" y1="0" x2="1" y2="0">
        <stop stop-color="${colors.purple}" />
        <stop offset="1" stop-color="${colors.blue}" />
      </linearGradient>
    </defs>`,
    `<rect width="1200" height="1000" rx="22" fill="${colors.background}" />`,
    `<rect width="1200" height="430" rx="22" fill="url(#topGlow)" />`,
    `<g font-family="Inter, Segoe UI, Arial, sans-serif">`,
    text(48, 42, "CODING ACTIVITY  /  LEETCODE + CODEFORCES + CODECHEF", 12, colors.blue, 600, 'letter-spacing="1.8"'),
    text(48, 82, "Solve. Learn. Repeat.", 34, colors.text, 700, 'letter-spacing="-1"'),
    text(49, 106, "One combined view of my public competitive-programming profiles.", 14, colors.muted),
    text(1148, 43, `SYNCED ${todayIso}`, 11, colors.muted, 500, 'text-anchor="end" letter-spacing=".8"'),
  );

  const metrics = [
    ["QUESTIONS SOLVED", totalQuestions, "across 3 platforms"],
    ["ACTIVE DAYS", activeDays, "all-time calendar"],
    ["BEST STREAK", bestStreak, "consecutive days"],
    ["SUBMISSIONS", totalSubmissions, "all-time activity"],
    ["CONTESTS", totalContests, "across 3 platforms"],
    ["AWARDS", totalBadges, "profile badges"],
  ];
  const metricX = 48;
  const metricY = 126;
  const metricWidth = 172;
  const metricGap = 12;

  metrics.forEach(([label, value, note], index) => {
    const x = metricX + index * (metricWidth + metricGap);
    svg.push(roundedRect(x, metricY, metricWidth, 86, colors.panel, colors.border, 13));
    svg.push(text(x + 13, metricY + 23, label, 9, colors.muted, 600, 'letter-spacing=".7"'));
    svg.push(text(x + 13, metricY + 56, formatNumber(value), 25, colors.text, 700));
    svg.push(text(x + 13, metricY + 74, note, 10, colors.muted));
  });

  const heatPanel = { x: 48, y: 228, width: 1104, height: 236 };
  svg.push(roundedRect(heatPanel.x, heatPanel.y, heatPanel.width, heatPanel.height, colors.panel, colors.border, 16));
  svg.push(text(70, 258, "COMBINED SUBMISSION ACTIVITY", 14, colors.text, 600, 'letter-spacing=".6"'));
  svg.push(text(70, 279, "LEETCODE + CODEFORCES + CODECHEF  /  LAST 365 DAYS", 10, colors.muted, 500, 'letter-spacing=".7"'));

  const firstMonth = new Date(firstDay);
  const lastMonth = new Date(todayUtc);
  let month = new Date(Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth(), 1));
  const skipFirstPartialMonth = firstMonth.getUTCDate() >= 22;
  while (month <= lastMonth) {
    const isFirstMonth =
      month.getUTCFullYear() === firstMonth.getUTCFullYear() &&
      month.getUTCMonth() === firstMonth.getUTCMonth();
    if (!(skipFirstPartialMonth && isFirstMonth)) {
      const column = Math.max(0, Math.floor((month.getTime() - gridStart) / (7 * dayMs)));
      svg.push(
        text(
          gridX + column * weekStep,
          gridY - 8,
          month.toLocaleString("en-US", { month: "short", timeZone: "UTC" }),
          10,
          colors.muted,
        ),
      );
    }
    month = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1));
  }

  for (const [label, row] of [
    ["Mon", 1],
    ["Wed", 3],
    ["Fri", 5],
  ]) {
    svg.push(text(70, gridY + row * weekStep + 10, label, 9, colors.muted));
  }

  for (let column = 0; column < weekCount; column += 1) {
    for (let row = 0; row < 7; row += 1) {
      const timestamp = gridStart + (column * 7 + row) * dayMs;
      if (timestamp < firstDay || timestamp > todayUtc) {
        continue;
      }

      const date = new Date(timestamp).toISOString().slice(0, 10);
      const submissions = mergedCalendar.get(date) ?? 0;
      const ratio = submissions / maxDailySubmissions;
      const level =
        submissions === 0 ? 0 : ratio <= 0.15 ? 1 : ratio <= 0.35 ? 2 : ratio <= 0.65 ? 3 : 4;
      const x = gridX + column * weekStep;
      const y = gridY + row * weekStep;
      svg.push(
        `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="3" fill="${colors.green[level]}">
          <title>${date}: ${formatNumber(submissions)} submissions</title>
        </rect>`,
      );
    }
  }

  const legendY = 439;
  svg.push(text(862, legendY, "LESS", 9, colors.muted, 500, 'letter-spacing=".5"'));
  colors.green.forEach((fill, index) => {
    svg.push(
      `<rect x="${900 + index * 17}" y="${legendY - 10}" width="12" height="12" rx="3" fill="${fill}" />`,
    );
  });
  svg.push(text(997, legendY, "MORE", 9, colors.muted, 500, 'letter-spacing=".5"'));
  svg.push(text(70, legendY, "Daily submissions combined by date", 10, colors.muted));

  const platformCards = [
    {
      label: "LEETCODE",
      color: colors.purple,
      stats: leetcode,
    },
    {
      label: "CODEFORCES",
      color: colors.blue,
      stats: codeforces,
    },
    {
      label: "CODECHEF",
      color: "#39D353",
      stats: codechef,
    },
  ];
  const platformY = 482;
  const platformWidth = 352;
  const platformGap = 24;

  platformCards.forEach(({ label, color, stats }, index) => {
    const x = 48 + index * (platformWidth + platformGap);
    svg.push(roundedRect(x, platformY, platformWidth, 134, colors.panel, colors.border, 14));
    svg.push(`<circle cx="${x + 25}" cy="${platformY + 27}" r="4" fill="${color}" />`);
    svg.push(text(x + 38, platformY + 31, label, 11, color, 700, 'letter-spacing="1"'));
    svg.push(text(x + 20, platformY + 75, formatNumber(stats.currentRating), 35, colors.text, 700));
    svg.push(text(x + 21, platformY + 96, "CURRENT RATING", 9, colors.muted, 600, 'letter-spacing=".7"'));
    svg.push(text(x + platformWidth - 19, platformY + 67, `BEST ${formatNumber(stats.maxRating)}`, 11, colors.muted, 600, 'text-anchor="end"'));
    svg.push(text(
      x + 20,
      platformY + 119,
      `${formatNumber(stats.questions)} solved  /  ${formatNumber(stats.contests)} contests`,
      10,
      colors.muted,
    ));
  });

  const breakdown = { x: 48, y: 636, width: 500, height: 286 };
  const topicsPanel = { x: 568, y: 636, width: 584, height: 286 };
  svg.push(roundedRect(breakdown.x, breakdown.y, breakdown.width, breakdown.height, colors.panel, colors.border, 14));
  svg.push(roundedRect(topicsPanel.x, topicsPanel.y, topicsPanel.width, topicsPanel.height, colors.panel, colors.border, 14));
  svg.push(text(70, 667, "QUESTION DISTRIBUTION", 13, colors.text, 600, 'letter-spacing=".5"'));
  svg.push(text(70, 692, `DSA  /  ${formatNumber(dsaQuestions)}`, 11, colors.purple, 600));

  const difficultyRows = [
    ["Easy", assertCount(difficulty.easyQuestionCounts, "easy question total"), "#39D353"],
    ["Medium", assertCount(difficulty.mediumQuestionCounts, "medium question total"), "#F0C674"],
    ["Hard", assertCount(difficulty.hardQuestionCounts, "hard question total"), "#F78166"],
  ];
  const difficultyMax = Math.max(...difficultyRows.map(([, count]) => count), 1);
  difficultyRows.forEach(([label, value, color], index) => {
    const y = 718 + index * 25;
    const barWidth = Math.round((220 * value) / difficultyMax);
    svg.push(text(72, y + 10, label, 10, colors.muted));
    svg.push(roundedRect(144, y, 220, 10, colors.panelRaised, "none", 5));
    svg.push(roundedRect(144, y, barWidth, 10, color, "none", 5));
    svg.push(text(382, y + 10, formatNumber(value), 10, colors.text, 600, 'text-anchor="end"'));
  });

  svg.push(text(70, 810, `COMPETITIVE PROGRAMMING  /  ${formatNumber(competitiveQuestions)}`, 10, colors.blue, 600, 'letter-spacing=".3"'));
  const competitiveRows = [
    ["Codeforces", codeforces.questions],
    ["CodeChef", codechef.questions],
  ];
  competitiveRows.forEach(([label, value], index) => {
    const y = 833 + index * 24;
    const barWidth = Math.round((220 * value) / Math.max(codeforces.questions, codechef.questions, 1));
    svg.push(text(72, y + 10, label, 10, colors.muted));
    svg.push(roundedRect(144, y, 220, 10, colors.panelRaised, "none", 5));
    svg.push(roundedRect(144, y, barWidth, 10, colors.blue, "none", 5));
    svg.push(text(382, y + 10, formatNumber(value), 10, colors.text, 600, 'text-anchor="end"'));
  });

  svg.push(text(590, 667, "DSA TOPICS", 13, colors.text, 600, 'letter-spacing=".5"'));
  const maxTopicCount = topics[0][1];
  topics.forEach(([name, value], index) => {
    const y = 693 + index * 21;
    const barWidth = Math.round((205 * value) / maxTopicCount);
    svg.push(text(590, y + 10, name, 10, colors.muted));
    svg.push(roundedRect(822, y, 205, 9, colors.panelRaised, "none", 5));
    svg.push(roundedRect(822, y, barWidth, 9, "url(#barGradient)", "none", 5));
    svg.push(text(1127, y + 10, formatNumber(value), 10, colors.text, 600, 'text-anchor="end"'));
  });

  svg.push(
    `<path d="M48 949H1152" stroke="${colors.border}" />`,
    text(48, 974, "SOURCE  /  CODOLIO PUBLIC PROFILE DATA", 9, colors.muted, 500, 'letter-spacing=".8"'),
    text(1152, 974, `GENERATED ${todayIso}  /  REFRESHED DAILY`, 9, colors.muted, 500, 'text-anchor="end" letter-spacing=".8"'),
    `</g></svg>`,
  );

  return svg.join("\n");
}

const profiles = await loadProfile();
const dashboard = buildDashboard(profiles);
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${dashboard}\n`, "utf8");
console.log("Updated assets/coding-activity.svg from the three linked public profiles.");
