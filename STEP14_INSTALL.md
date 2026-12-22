# Step 14 — Multilingual owner interface and voice pipeline

## Apply to your existing Step 13 project
1. Stop the running app with Ctrl+C. Extract this ZIP and copy its contents into the original awaaz-step1 folder, replacing matching files. Keep .git, .env, existing business data and node_modules.
2. In PowerShell inside awaaz-step1 run:
   - npm test
   - npm run test:api
   - npm run test:tenant
   - docker compose up -d
   - npm run test:e2e
3. Start the app with npm start and open http://localhost:3000. Log in with your existing phone; OTP appears in the development server console. Try all five languages, voice invoice and confirmation, review command history and verify existing invoice totals remain unchanged unless you confirm a new action.
4. Real voice uses your existing .env GROQ_API_KEY and STT_MODE=groq (or local Whisper). The optional TRANSLATION_MODEL variable defaults to LLM_MODEL. Mock speech stays explicitly mock, even with an API key. Translation adds a second LLM call, so rate limits and latency may increase.
5. For evaluation, set EVAL_MODE=1 in .env, restart, and open http://localhost:3000/eval.html. Record ten utterances in each of the five language categories, including the three new prompts; use consenting speakers and dummy business identifiers. Review the transcript, English, action or refusal and manually score all three. Export CSV. Keep all failures visible and do not report mock data as real language accuracy. Re-record legacy entries. Disable EVAL_MODE for deployment.
6. Before committing, check git status, git check-ignore .env, and git ls-files .env (the latter must be empty). If no secrets are staged, run:
   - git add .
   - git --no-pager diff --cached --name-only
   - git commit -m "Step 14: Multilingual UI, translation pipeline and command history"
   - git push origin main

## Verification and limitations
The unit suite passed 17/17 in the patch-building environment (mocked translation API in unit tests). The MongoDB/API, tenant and Playwright suites require the user's local services; re-run them before marking Step 14 complete. No native-speaker or live speech-accuracy claims are made. Review regional language labels with native speakers. Saraiki uses a configurable Urdu/Punjabi/auto Whisper language hint, not a dedicated Saraiki speech model. Existing saved customer/item names are preserved rather than automatically translated. The evaluation data is stored in the current browser; export it before clearing browser data. Confirmations are still mandatory for changes; the evaluation endpoint never changes business records.
