// Fetches public GitHub data for the profile cards and saves it to profile/data/github.json.
// Without GITHUB_TOKEN it prints a message and exits without an error, so cards fall back to sample data.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const outPath = path.join(here, 'data', 'github.json');

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('GITHUB_TOKEN is not set. Skipping fetch. Cards will use sample data.');
  process.exit(0);
}

const query = `
  query ($login: String!) {
    user(login: $login) {
      followers { totalCount }
      pullRequests { totalCount }
      issues { totalCount }
      repositories(
        first: 100
        ownerAffiliations: OWNER
        isFork: false
        privacy: PUBLIC
        orderBy: { field: STARGAZERS, direction: DESC }
      ) {
        totalCount
        nodes {
          name
          url
          description
          stargazerCount
          primaryLanguage { name }
          languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
            edges { size node { name } }
          }
        }
      }
      contributionsCollection {
        totalCommitContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays { date contributionCount weekday }
          }
        }
      }
    }
  }
`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'User-Agent': `${config.username}-profile-cards`,
  },
  body: JSON.stringify({ query, variables: { login: config.username } }),
});

if (!res.ok) {
  console.error(`GitHub API request failed: ${res.status} ${res.statusText}`);
  process.exit(1);
}

const payload = await res.json();
if (payload.errors?.length) {
  console.error('GitHub API errors:', payload.errors.map((e) => e.message).join('; '));
  process.exit(1);
}

const user = payload.data.user;
const repos = user.repositories.nodes;

const languages = new Map();
for (const repo of repos) {
  for (const edge of repo.languages.edges) {
    const name = edge.node.name;
    languages.set(name, (languages.get(name) || 0) + edge.size);
  }
}

const days = [];
user.contributionsCollection.contributionCalendar.weeks.forEach((week, weekIndex) => {
  for (const day of week.contributionDays) {
    days.push({ date: day.date, count: day.contributionCount, weekday: day.weekday, week: weekIndex });
  }
});

const data = {
  fetchedAt: new Date().toISOString(),
  username: config.username,
  followers: user.followers.totalCount,
  stats: {
    totalContributions: user.contributionsCollection.contributionCalendar.totalContributions,
    prs: user.pullRequests.totalCount,
    issues: user.issues.totalCount,
    stars: repos.reduce((sum, r) => sum + r.stargazerCount, 0),
    repos: user.repositories.totalCount,
  },
  languages: [...languages.entries()]
    .map(([name, size]) => ({ name, size }))
    .sort((a, b) => b.size - a.size),
  contributions: {
    total: user.contributionsCollection.contributionCalendar.totalContributions,
    days,
  },
  repos: repos.map((r) => ({
    name: r.name,
    url: r.url,
    description: r.description || '',
    stars: r.stargazerCount,
    language: r.primaryLanguage?.name || null,
  })),
};

await mkdir(path.dirname(outPath), { recursive: true });
await writeFile(outPath, JSON.stringify(data, null, 2) + '\n');
console.log(`Saved GitHub data to ${path.relative(process.cwd(), outPath)} (${days.length} days, ${languages.size} languages).`);
