# Mongez demo: Summarize Leads

A page to try the Mongez summary: pick a sample (or paste your own facts as JSON), choose the
language and the contract (v1, the agreed contract, or the v3 proposal), and see the summary as
the CRM shows it next to the exact JSON Mongez returns.

The browser never sees a secret: the page posts to this small server, which signs the request
like the CRM (RFC 9421 HMAC, `sign.mjs`) and forwards it to Mongez.

## Run locally

```
npm ci
cp .env.example .env   # set MONGEZ_URL and DEMO_SIGNING_KEY
npm start              # http://127.0.0.1:3200
```

## Deploy on Render

`render.yaml` is a Blueprint: Render → New → Blueprint → this repo. Then set:

- `DEMO_SIGNING_KEY`: `demo:<secret>` with a new secret (`openssl rand -base64 32`). Add the same
  `demo:<secret>` to Mongez's `MONGEZ_SIGNING_KEYS`, after the CRM's key, separated by a comma.
- `DEMO_PASSWORD`: the page's password (any user name), at least 12 characters.

Every summary spends real model tokens, so share the link and password only with the team.
