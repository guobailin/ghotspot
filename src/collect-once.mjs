import { config } from './config.mjs';
import { createGitHubClient } from './github.mjs';
import { openDb } from './db.mjs';
import { runOnce } from './scheduler.mjs';

const db = openDb(config.dbPath);
const gh = createGitHubClient({ token: config.githubToken });

await runOnce(db, gh, config);
db.close();
