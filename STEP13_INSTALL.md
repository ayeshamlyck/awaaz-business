# Step 13 — verified for awaaz-step1.rar

This replacement bundle is built for the user-provided awaaz-step1 archive.
All project-owned tracked files matched the GitHub Step 12 snapshot. The patch was
applied to a separate clean copy and npm test passed 13/13 tests.
The live MongoDB, Kafka and Playwright suites still need to be executed locally.

## Install

1. Stop the running application (Ctrl+C).
2. Extract this ZIP and copy its contents into the existing awaaz-step1 project
   folder. Merge the folders and replace matching files.
3. Keep the existing private .env (including API key), .git folder, and Python venv.
   Do not upload the original RAR to GitHub: it contains a private configuration file.
4. Run npm install, npm test, npm run test:api, npm run test:tenant.
5. With Kafka/Redis running and the normal app stopped, run
   npx playwright install chromium
   npm run test:e2e
6. Run npm start.

For exact GitHub commands and test requirements see README.md.
The archived .git HEAD was Step 6 while its working files matched Step 12.
Use the current GitHub-synced project folder for installation. Do not replace its
.git directory with the archived .git. If using an older extracted copy, check
git log -1 --oneline and git status before committing; do not force-push.

The patch does not include private .env, .git, node_modules, Python venv, or any
user business data.
