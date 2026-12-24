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
  panel: "#10151B",
  panelRaised: "#161B22",
  border: "#29313A",
  text: "#F0F3F6",
  muted: "#9AA4AE",
  blue: "#1683FF",
  green: ["#171C22", "#0B3D26", "#166534", "#1F8F46", "#39D353"],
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

function roundedRect(x, y, width, height, fill, stroke = "none", radius = 4) {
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
  const displayDate = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  })
    .format(today)
    .toUpperCase();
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
    `<rect width="1200" height="1000" fill="${colors.background}" />`,
    `<g font-family="Segoe UI, Arial, sans-serif">`,
    text(48, 40, "SHOURYA KUMAR  /  CODING LOG", 11, colors.blue, 600, 'letter-spacing="1.4"'),
    text(48, 81, "My coding activity", 34, colors.text, 650, 'letter-spacing="-.6"'),
    text(49, 105, "LeetCode, Codeforces & CodeChef — a year of practice in one place.", 14, colors.muted),
    text(1152, 40, `UPDATED ${displayDate}`, 10, colors.muted, 500, 'font-family="ui-monospace, SFMono-Regular, Consolas, monospace" text-anchor="end" letter-spacing=".5"'),
    `<path d="M48 119H1152" stroke="${colors.border}" />`,
  );

  const metrics = [
    ["Questions solved", totalQuestions],
    ["Active days", activeDays],
    ["Best streak", bestStreak],
    ["Submissions", totalSubmissions],
    ["Contests", totalContests],
    ["Badges", totalBadges],
  ];
  const metricX = 48;
  const metricY = 132;
  const metricWidth = 184;

  svg.push(`<rect x="${metricX}" y="${metricY}" width="${metricWidth * metrics.length}" height="72" fill="${colors.panel}" />`);
  metrics.forEach(([label, value], index) => {
    const x = metricX + index * metricWidth;
    if (index > 0) {
      svg.push(`<path d="M${x} ${metricY + 12}v48" stroke="${colors.border}" />`);
    }
    svg.push(text(x + 15, metricY + 24, label, 11, colors.muted, 500));
    svg.push(text(x + 15, metricY + 54, formatNumber(value), 24, colors.text, 650));
  });

  const heatPanel = { x: 48, y: 220, width: 1104, height: 244 };
  svg.push(roundedRect(heatPanel.x, heatPanel.y, heatPanel.width, heatPanel.height, colors.panel, colors.border, 4));
  svg.push(text(70, 250, "Daily activity", 15, colors.text, 600));
  svg.push(text(70, 271, "Combined submissions · last 365 days", 11, colors.muted, 400));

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
        `<rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="1" fill="${colors.green[level]}">
          <title>${date}: ${formatNumber(submissions)} submissions</title>
        </rect>`,
      );
    }
  }

  const legendY = 439;
  svg.push(text(862, legendY, "Less", 9, colors.muted, 500));
  colors.green.forEach((fill, index) => {
    svg.push(
      `<rect x="${900 + index * 17}" y="${legendY - 10}" width="12" height="12" rx="3" fill="${fill}" />`,
    );
  });
  svg.push(text(997, legendY, "More", 9, colors.muted, 500));
  svg.push(text(70, legendY, "Daily submissions combined by date", 10, colors.muted));

  const platformCards = [
    {
      label: "LeetCode",
      color: "#FFA116",
      stats: leetcode,
    },
    {
      label: "Codeforces",
      color: "#2F81F7",
      stats: codeforces,
    },
    {
      label: "CodeChef",
      color: "#B6814B",
      stats: codechef,
    },
  ];
  const platformY = 482;
  const platformWidth = 352;
  const platformGap = 24;

  platformCards.forEach(({ label, color, stats }, index) => {
    const x = 48 + index * (platformWidth + platformGap);
    svg.push(roundedRect(x, platformY, platformWidth, 134, colors.panel, colors.border, 4));
    svg.push(`<path d="M${x} ${platformY}H${x + platformWidth}" stroke="${color}" stroke-width="2" />`);
    svg.push(text(x + 20, platformY + 31, label, 13, color, 650));
    svg.push(text(x + 20, platformY + 78, formatNumber(stats.currentRating), 36, colors.text, 650));
    svg.push(text(x + platformWidth - 20, platformY + 72, `Peak ${formatNumber(stats.maxRating)}`, 11, colors.muted, 500, 'text-anchor="end"'));
    svg.push(text(
      x + 20,
      platformY + 111,
      `${formatNumber(stats.questions)} solved  ·  ${formatNumber(stats.contests)} contests`,
      11,
      colors.muted,
    ));
  });

  const breakdown = { x: 48, y: 636, width: 500, height: 286 };
  const topicsPanel = { x: 568, y: 636, width: 584, height: 286 };
  svg.push(roundedRect(breakdown.x, breakdown.y, breakdown.width, breakdown.height, colors.panel, colors.border, 4));
  svg.push(roundedRect(topicsPanel.x, topicsPanel.y, topicsPanel.width, topicsPanel.height, colors.panel, colors.border, 4));
  svg.push(text(70, 667, "Question difficulty", 14, colors.text, 600));
  svg.push(text(70, 692, `LeetCode DSA · ${formatNumber(dsaQuestions)} solved`, 11, colors.blue, 600));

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
    svg.push(roundedRect(144, y, 220, 10, colors.panelRaised, "none", 2));
    svg.push(roundedRect(144, y, barWidth, 10, color, "none", 2));
    svg.push(text(382, y + 10, formatNumber(value), 10, colors.text, 600, 'text-anchor="end"'));
  });

  svg.push(text(70, 810, `Codeforces + CodeChef · ${formatNumber(competitiveQuestions)} solved`, 10, colors.blue, 600));
  const competitiveRows = [
    ["Codeforces", codeforces.questions],
    ["CodeChef", codechef.questions],
  ];
  competitiveRows.forEach(([label, value], index) => {
    const y = 833 + index * 24;
    const barWidth = Math.round((220 * value) / Math.max(codeforces.questions, codechef.questions, 1));
    svg.push(text(72, y + 10, label, 10, colors.muted));
    svg.push(roundedRect(144, y, 220, 10, colors.panelRaised, "none", 2));
    svg.push(roundedRect(144, y, barWidth, 10, colors.blue, "none", 2));
    svg.push(text(382, y + 10, formatNumber(value), 10, colors.text, 600, 'text-anchor="end"'));
  });

  svg.push(text(590, 667, "Most-practiced topics", 14, colors.text, 600));
  const maxTopicCount = topics[0][1];
  topics.forEach(([name, value], index) => {
    const y = 693 + index * 21;
    const barWidth = Math.round((205 * value) / maxTopicCount);
    svg.push(text(590, y + 10, name, 10, colors.muted));
    svg.push(roundedRect(822, y, 205, 8, colors.panelRaised, "none", 2));
    svg.push(roundedRect(822, y, barWidth, 8, colors.blue, "none", 2));
    svg.push(text(1127, y + 10, formatNumber(value), 10, colors.text, 600, 'text-anchor="end"'));
  });

  svg.push(
    `<path d="M48 949H1152" stroke="${colors.border}" />`,
    text(48, 974, "Source: public Codolio profile data", 10, colors.muted, 400),
    text(1152, 974, `Updated ${displayDate} · data sync may lag`, 10, colors.muted, 400, 'text-anchor="end"'),
    `</g></svg>`,
  );

  return svg.join("\n");
}

const profiles = await loadProfile();
const dashboard = buildDashboard(profiles);
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${dashboard}\n`, "utf8");
console.log("Updated assets/coding-activity.svg from the three linked public profiles.");
