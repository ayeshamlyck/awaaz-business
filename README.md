# Awaaz Business

A voice-first small-business web application (CSC337 Advanced Web Technologies). This version builds on the Step 12 Kafka and Redis integration.

## Local start

Requirements: Node.js 20.19+ (prefer Node.js 22 or 24), MongoDB running locally, Docker Desktop and a modern browser. Install dependencies using `npm install`. For a new installation copy `.env.example` to `.env`; **never overwrite an existing .env**. Set two different random JWT secrets. Do not commit `.env` or API keys.

```powershell
docker compose up -d
npm start
```

Open http://localhost:3000. OTPs are printed to the local development console with masked phone numbers. No paid SMS is sent. A deployed production system needs a real OTP delivery provider and HTTPS.

- Set `STT_MODE=mock` and remove the Groq key only if you deliberately want offline voice/interpretation mocks; no real voice interpretation happens in mock mode.
- Keep your existing Groq model and speech settings for your evaluation.
- `npm run check-llm` tests model availability, and `npm run explain` prints index evidence.
- In development the Redis and Kafka failure fallbacks remain available.

## Step 13 verification (Windows PowerShell)

Install the update over the existing repository, retaining its .git folder and private .env. Stop the normal application with Ctrl+C before starting tests. MongoDB must be running. Leave Kafka and Redis containers running for the browser test.

```powershell
npm install
npm test
npm run test:api
npm run test:tenant
npx playwright install chromium
npm run test:e2e
```

The unit suite and HTTP smoke test run without a live MongoDB, broker, Redis, Groq key or paid services. The Supertest and tenant suites connect to local MongoDB and create **randomly named test databases** which are dropped after each run. They do not use your existing `awaaz` database. Set MONGO_TEST_URL in the terminal if MongoDB is not at the local default. Never point tests at production.

API tests authenticate users using an in-process OTP sender, validate the seven action types, exercise confirmation/cancellation, customer access and tenant separation, and test the upload limit. The dedicated tenant suite has seven checks. The Playwright test launches a separate application on port 3012 with an isolated MongoDB and mock audio, exercising the actual Kafka pipeline. The regular server must be stopped so its consumers cannot take the test events; Kafka must be running. Only development Kafka should be used. The browser test also does not spend Groq quota.

After testing:

```powershell
npm start
git status
git check-ignore .env
git ls-files .env
git add .
git diff --cached --name-only
git commit -m "Step 13: Security hardening and automated tests"
git push origin main
```

Check staged filenames before committing. If .env is tracked or secrets appear in staged changes, stop and remove them from the Git index safely before pushing.

## Security / retention notes

- OTPs expire in five minutes, are HMAC-hashed at rest, allow five attempts and can be consumed only once. OTP request rate limits apply by phone and IP. JWT access and refresh tokens carry distinct token kinds; previous sessions must log in again.
- Tenant scope is derived from verified JWTs (and internal events), never from client-provided headers. The tenant plugin rejects missing or malformed scope and tenant reassignment. Customer cross-tenant access is restricted to the customer's verified phone.
- Helmet, CORS origin allowlist, request size limits, request rate limits, schema validation and masked development OTP messages are in place. API request logs contain a request ID, method, status and latency, without raw bodies or phone numbers. Errors do not log arbitrary error messages.
- Audio uploads retain raw audio only temporarily. The worker normally deletes a recording after processing; the server periodically removes leftover command audio older than 15 minutes. Audio uploaded for speech recognition uses a 1 MB limit, WebM header checking and a 15-second browser recording cap. The current header check is not a full media decoder/duration validator.
- Commands are atomically claimed before execution to prevent concurrent execution of the same command. A process crash during execution may still need manual recovery; DB changes and event publication are not a distributed transaction.
- No ZAP scan result, live integration test result, or language evaluation accuracy is claimed until actually collected.


### Step 14: multilingual interface and command evaluation

The owner interface uses Urdu, Pakistani Punjabi, Pashto, Sindhi and Saraiki labels. Real voice commands pass through transcription, a separate English translation stage, strict interpretation and owner confirmation. Recent commands are scoped to the authenticated business. The evaluation page (when EVAL_MODE=1) records original text, English translation, model provenance, latency and manual accuracy grades without executing actions. See STEP14_INSTALL.md for installation, evidence collection and limitations.
