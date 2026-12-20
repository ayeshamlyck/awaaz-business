# Awaaz Business: step 1 (backend core, mock mode)
Needs Node 20+ and MongoDB running locally.
    npm install
    cp .env.example .env     (Windows: copy .env.example .env), then change the secrets
    npm test
    npm start
Try in Postman:
1. POST /auth/otp      {"phone":"03001234567"}  (code prints in the terminal)
2. POST /auth/verify   {"phone":"03001234567","code":"......"}  -> copy "access" as Bearer token
3. POST /commands/text {"text":"Add a new customer, Ahmed, phone number 0300-7654321"}
4. POST /commands/<id>/confirm
5. POST /commands/text {"text":"Send an invoice of Rs. 5,000 to Mr. Ahmed for the sewing machine"}
6. Confirm it, then GET /commands/invoices
