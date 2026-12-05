# Architecture and decisions

Kimallus runs on AWS at `kimallus.gerlitek.fi`. Goals: everything as code, every choice explainable, and a cost of a few dollars a month that is capped by design rather than by someone watching. Checklist: `AWS.md`.

## 1. Overview

```
Browser ── https://kimallus.gerlitek.fi
  ▼
CloudFront + WAF (flat-rate Free plan)
  │  /*            ──► S3          static site (private, OAC)
  │  /api/*        ──► Lambda Function URL (IAM auth, OAC)  ──► DynamoDB
  │                                                         ──► S3 raw/ (NDJSON, 30 days)
  │  /stats.json   ──► S3          nightly summary
EventBridge rule ──► Lambda: leaderboard (later raw/) ──► stats.json

GitHub Actions ──(OIDC)──► CDK: application stacks
Owner ──(Terraform)──────► account baseline
```

One distribution serves the site and the API under one origin: no CORS, and neither S3 nor Lambda answers past CloudFront.

**Status:** the static site is live on S3 and CloudFront, deployed from GitHub Actions. The API and its kill switch are deployed (2026-12-05), and the game sends its scores to the shared leaderboard (`VITE_API_URL` in `web/.env.production`). A nightly job counts the year's leaderboard into `stats.json` for the stats page; game events and the raw layer are planned.

## 2. Front

- **Vite, TypeScript and Canvas 2D with an own game loop** (fixed time step). No game engine: a one-button runner does not need its weight.
- **Vector art drawn in code** (`Path2D`, Bézier curves). No image files.
- **Three rules keep the code testable.** Content is data (`data/`); game rules are pure functions (`logic/`), tested with Vitest without a browser; every scene implements the same interface (`enter`, `update`, `draw`, `exit`).
- **React only where it helps:** the stats page and the leaderboard island. The leaderboard loads with a dynamic import after the first frame and reads the game's state through `useSyncExternalStore`, so the game bundle stays framework-free.
- **The network is optional.** The game never waits for the API; the API address is set at build time (`VITE_API_URL`), and without it nothing is sent.
- **No free text from players.** A player name is three indexes into word lists, validated by the same code (`shared/`) in the browser and in the API. No cookies; state is in `localStorage` and `sessionStorage`.

## 3. Edge: CloudFront, WAF, DNS

- **Private S3 origin with OAC.** No S3 website hosting: the bucket is not public, and only the distribution can read it.
- **CloudFront Functions** rewrite folder paths to `index.html`, redirect the `cloudfront.net` address to the custom domain and add the security headers (CSP, `nosniff`, `no-referrer`). Chosen over a response headers policy, which the Free plan does not allow as a custom rule.
- **Cache key without query strings, headers or cookies**, so the cache cannot be bypassed. Hashed assets are cached for a year, pages are revalidated. No access logs: they would store IP addresses.
- **Certificate and web ACL in Terraform.** CloudFront needs both in `us-east-1`, and the organization's region SCP denies CloudFormation there. Terraform calls ACM and WAF directly, which the SCP allows.
- **DNS stays with the current provider:** a CNAME to CloudFront and the ACM validation record. No Route 53 hosted zone. The zone has a wildcard record, and a record under a name hides the wildcard for that name, so a name gets its own records before anything is added under it.

## 4. API

One Lambda (Node.js 24, arm64, TypeScript bundled with esbuild) behind a Function URL. Routing in one handler, logic as pure functions.

| Route | Purpose | Limits |
|---|---|---|
| `POST /api/scores` | a round's result; the session's best stays | body at most 1 KB, validated in `shared/score.ts` |
| `GET /api/leaderboard` | top ten of the year | cached 60 s at CloudFront |
| `POST /api/events` (planned) | events to the raw layer | 50 events, 16 KB |

- **Function URL behind CloudFront, not API Gateway.** The URL is free and uses IAM auth: CloudFront signs every request (OAC), unsigned calls are refused before the code runs. AWS signing does not read the body, so the browser sends its SHA-256 in `x-amz-content-sha256`. Alternative: API Gateway HTTP API, whose free tier ends after 12 months.
- **Answers are `no-store` unless they say otherwise**, so CloudFront never keeps a 429 or a 404.
- **Plausibility checks** (maximum score, minimum score per level) stop a careless fake. The game runs in the browser, so a careful fake cannot be ruled out; the owner removes an odd row by hand.

## 5. Data

| Store | Content | Lifecycle |
|---|---|---|
| DynamoDB, provisioned 5 RCU / 5 WCU, one GSI | scores, daily counters | scores expire at year end, counters the day after (TTL) |
| S3 `raw/` | events as NDJSON by day | deleted after 30 days |
| S3 `stats.json` | nightly summary of the year's leaderboard for the stats page | replaced every night |

- **Single table.** A score row is `SESSION#<id>` and holds the session's best. The write is one conditional `UpdateItem`, so a lower score never replaces a higher one and parallel requests cannot race.
- **GSI `leaderboard`:** partition key the UTC year, sort key the score, projection only the shown fields. The top ten is one Query, never a Scan. Counter rows have no year attribute, so the index is sparse.
- **Daily counters** use atomic `ADD` with a condition `n < max`: 2000 scores and 5000 leaderboard reads a day, then 429.
- **Provisioned, not on-demand:** within the always-free 25 RCU / 25 WCU, and the capacity is also a ceiling. The classic `Table` construct, since `TableV2` always autoscales writes.
- **Nightly stats** (`kimallus-jobs`, `api/src/stats.ts`): an EventBridge rule calls a Lambda at 01:00 UTC. It reads the year's rows with one paged Query on the GSI, only `score`, `level` and `home`, and writes `stats.json` (players, got home, best and median score, highest level) to the site bucket. Players are counted as score rows: one per name and its session. Its role may only query the table and put that one file. An EventBridge rule rather than EventBridge Scheduler: the rule calls the function through the function's resource policy, while Scheduler needs a role of its own, which the permissions boundary would have to allow. The site deploy leaves `stats.json` out of its prune, so a deploy does not delete it.
- **Privacy:** no IP addresses, no player names in events or in `stats.json`. The session id changes when the tab closes.

## 6. Costs and their guards

Budget 6 USD a month, alerts at 2, 4 and 6 USD on actual spend. A budget only notifies, and billing data arrives hours late, so costs are capped by design in three layers. None of them needs anyone watching.

1. **CloudFront flat-rate Free plan:** 0 USD, no overage charges, WAF included. The subscription is the one resource made outside the code (console or `aws pricing-plan-manager`). The Free plan allows only AWS managed cache and origin request policies, five cache behaviors and some WAF statement types (no byte match).
2. **WAF rate limits** (`infra-bootstrap/waf.tf`): one per IP address and one for all requests. They block and release by themselves. The global limit trades availability for cost: a flood takes the site down for a while instead of running up a bill. It also caps Lambda at roughly 8 to 9 million calls a month, a dollar or two.
3. **Lambda guards**: reserved concurrency 5, daily caps, JSON logs at level WARN (no per-call START, END and REPORT lines), and the kill switch:
   - A CloudWatch alarm in `eu-north-1` counts the API's calls per hour. Above 3000 (real play is a few hundred) it calls a small Lambda that sets the API's reserved concurrency to 0. Throttled calls are not billed; the game goes on without the leaderboard.
   - The alarm mails the owner through an SNS topic kept in Terraform (`alerts.tf`), so the address stays out of the repo. The mail includes the command that turns the API back on.
   - The way back is by hand, and a deploy does not undo the switch, since CloudFormation changes only what the template changes. First check that the alarm is back in `OK` (`aws cloudwatch describe-alarms --alarm-name-prefix kimallus-api --query 'MetricAlarms[].StateValue'`), usually one to two hours after the flood: the switch acts only on a change to `ALARM`, so an API turned on while the alarm still shows `ALARM` is not turned off again. Then `aws lambda put-function-concurrency --function-name <api function> --reserved-concurrent-executions 5`; the alarm mail gives the function's name.
   - Reserved concurrency needs a Lambda concurrency quota above the default 10 of a new account (AWS keeps 100 unreserved). Raised to 1000 (2026-12-05).
   - Tested on purpose (2026-12-05): `aws cloudwatch set-alarm-state --state-value ALARM` runs the alarm's real actions. The API was throttled within 5 seconds and answered 429, the site kept working, the mail arrived, and the way back above turned the API on again. The threshold itself is checked by the stack tests.

| Part | Cost |
|---|---|
| CloudFront, WAF | 0 USD (Free plan) |
| S3 | cents |
| Lambda, Function URL | within 1 million free calls a month |
| DynamoDB | within the always-free capacity |
| Terraform state, SNS | cents |

Avoided on purpose: NAT Gateway and Lambda in a VPC, EC2, RDS, load balancers, Route 53 hosted zone, KMS customer keys (SSE-S3 instead), X-Ray, long log retention (7 days). Every resource is tagged `project=kimallus` for Cost Explorer.

## 7. Infrastructure as code

| Layer | Tool | Content | Run by |
|---|---|---|---|
| Account baseline | Terraform (`infra-bootstrap/`) | budgets, GitHub OIDC provider and deploy role, state bucket, certificate, web ACL, alert topic, CDK permissions | the owner, after `terraform plan` |
| Application | CDK in TypeScript (`infra/`) | S3, CloudFront, Lambda, DynamoDB, nightly job | GitHub Actions, after approval |

Why two tools: the CI role must exist before CDK can deploy (chicken and egg); the baseline changes rarely, the application often; and CI cannot change its own permissions, because they live in Terraform, which CI does not run. A resource is never in both. Alternative: everything in CDK, which would put the deploy role in the stack it deploys.

**Terraform**
- Two accounts in an AWS Organization: the application in the member account `kimallus`, an organization budget in the management account. One provider per account with `allowed_account_ids`, so a plan against the wrong account stops.
- State in S3 with versioning, TLS only, `prevent_destroy` and S3's own lock file (no DynamoDB lock table). `terraform.tfvars`, `backend.hcl` and state are not in the repo.
- S3 Block Public Access for the whole account.

**CDK deploys without admin rights**
- `cdk bootstrap` uses the policy `kimallus-cdk-cfn-exec` instead of `AdministratorAccess`: only the services the application uses, S3 and IAM only on resources named after the application's stacks.
- Every role a deploy creates must carry the permissions boundary `kimallus-app-boundary`. A new stack or service needs a line in `cdk-permissions.tf` first.
- Account and region come from the environment, never from code. Stack tests (`aws-cdk-lib/assertions`) check the guards: private buckets, OAC, provisioned capacity, concurrency, boundaries, 7-day logs, no VPC.

## 8. CI/CD

| Workflow | Steps |
|---|---|
| `web.yml` | type check, Vitest, build |
| `infra.yml` | stack tests and `cdk synth` without AWS access; started by hand on `main`: OIDC sign-in, `cdk diff`, then `cdk deploy`, each approved separately in `production`. The diff is shown on the run page, and removals or replacements raise a warning there (page uploads excepted) |
| `bootstrap.yml` | `terraform fmt` and `validate`, no AWS credentials |
| `monitor.yml` | twice a day: pages answer, the certificate has 14 days left |

- **OIDC, no stored keys.** The deploy role trusts only this repo's `production` environment, matched with GitHub's immutable owner and repository IDs, so a renamed or re-registered name cannot take over. `production` requires approval and allows only `main`.
- **The deploy role can only assume CDK's deploy and publishing roles**, not the lookup role with account-wide `ReadOnlyAccess`.
- **ARNs are environment secrets**, not variables, so the account ID never appears in public logs.
- Actions pinned to commit SHAs; a running deploy is never cancelled; `main` cannot be force-pushed or deleted.

## 9. Decisions

| Decision | Reason |
|---|---|
| Canvas 2D without a game engine | light and explainable |
| React for the DOM parts only (2026-11-26) | ordinary UI benefits from components; the game loop does not |
| CDK in TypeScript, Lambda on Node.js | one language for the application and its infrastructure |
| Account baseline in Terraform, application in CDK (2026-11-24) | the CI role before CDK, different lifecycles, CI cannot change its own permissions |
| Region `eu-north-1`, SSE-S3, budget alerts on actual spend (2026-11-26) | closest region; SSE-S3 is free; forecast alerts at low amounts are noise |
| Front first on a web host, then S3 and CloudFront (2026-11-23) | the game online at once; the AWS work did not delay publishing |
| Cost guards in three layers (2026-12-03) | costs prevented by design; nobody has to react |
| CDK deploys with a limited policy and a boundary (2026-12-03) | the CI role reaches CloudFormation's rights, so those rights are the real limit |
| Static site to CloudFront before the kill switch (2026-12-04) | the Free plan has no overage charges and the WAF limits are tested; the kill switch guards Lambda and comes before the API goes public |
| Kill switch throttles the API to zero (2026-12-04) | refused calls are not billed and the game keeps working |
| Stats from the leaderboard table first, game events later (2026-12-05) | a useful stats page without collecting new data; an EventBridge rule needs no extra role |
| Leaderboard starts over every UTC year (2026-11-27) | only what is shown is kept; the table stays small |
