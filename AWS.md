# AWS plan and checklist

Tick the items as the work goes on. Architecture and costs: `docs/architecture.md`.

## 0. Before anything else
- [x] MFA on the root user (management account, passkey); root is not used for daily work
- [x] Own access for daily work: AWS Builder ID sign-in to the member account `kimallus` (`aws login --profile kimallus`), no IAM users
- [x] Budgets: alerts at 2, 4 and 6 USD (actual spend)
- [x] Organization budget in the management account: 1 USD for the other accounts
- [x] Cost Anomaly Detection on: the default services monitor and its daily mail are in the management account, which sees every member account's costs (checked 2026-12-03)
- [x] Upgraded to the Paid plan and advanced features activated (2026-12-01). The account is now in an AWS Organization; the spend limit is gone, so the kill switch carries the cost cap.

## 1. Region and structure
- [x] Region chosen: `eu-north-1` (Stockholm)
- [x] Checked that the services used are available in the region (everything runs in `eu-north-1`; only the certificate and the web ACL are in `us-east-1`)
- [x] CloudFront certificate (ACM) in `us-east-1` for the custom domain (Terraform; issued 2026-12-03)
- [x] Domain: `kimallus.gerlitek.fi` with a CNAME at the current DNS provider, no Route 53 (a hosted zone costs 0.50 USD/month)

## 2. Terraform, CDK and deployment
- [x] Terraform baseline (`infra-bootstrap/`): state bucket, budget, OIDC; `terraform plan` reviewed before `apply` (2026-12-03)
- [x] State moved to S3 (`-migrate-state`), no `*.tfstate` files in the repo
- [x] `cdk bootstrap` done with `--cloudformation-execution-policies` (the limited policy from Terraform, not `AdministratorAccess`)
- [x] GitHub Actions OIDC, IAM role limited to this repo's `production` environment; role ARN in the environment secret `AWS_DEPLOY_ROLE_ARN`
- [x] GitHub environment `production`: owner approval required, `main` branch only
- [x] `main` protected from force pushes and deletion (repository ruleset)
- [x] The deploy role can only assume CDK's bootstrap roles
- [x] Narrowed to the two roles a deploy needs (deploy and file publishing), not the lookup role with `ReadOnlyAccess`
- [x] No permanent `AdministratorAccess` for the deploy role
- [x] `cdk diff` before every deploy (`infra.yml`: its own job, approved separately from the deploy)
- [x] No trial stacks: the account has only `kimallus-web`, `kimallus-api`, `kimallus-jobs` and `CDKToolkit` (checked 2026-12-05)
- [x] CDK stack tests (`assertions`) and Lambda tests (Vitest)

## 3. Security (the code is public)
- [x] No keys, no account ID and no `cdk.context.json` in the repo (checked 2026-12-05)
- [x] S3 Block Public Access on, delivery through CloudFront (OAC)
- [x] S3 Block Public Access for the whole account (`infra-bootstrap/account.tf`)
- [x] Dependabot alerts on; pull requests from outside contributors wait for approval before their workflows run
- [x] When the certificate is issued: `CERTIFICATE_ARN` as an environment secret, and a `test -n` guard for it next to the web ACL's in `infra.yml` (a deploy without it would remove the domain)
- [x] No CORS: the API is served under the game's own origin through CloudFront
- [x] Lambda reserved concurrency (5) and daily request caps
- [x] Input validation on the server (size, fields, name indexes, plausible score)
- [x] Least privilege in Lambda roles (only the table and bucket they need)

## 4. Privacy (a game for children)
- [x] No personal data: player names from fixed word lists, no free text
- [ ] No children's names in code, documents, commit messages or file names
- [x] `private/` in `.gitignore` before the first commit
- [ ] GitHub's noreply address as the commit author, also for merges made on github.com (Settings > Emails > Keep my email addresses private)
- [x] No IP addresses or cookies stored
- [x] Log retention 7 days
- [x] Short privacy notice

## 5. Cost guards
- [x] No NAT Gateway, no VPC for Lambda
- [x] DynamoDB provisioned Standard within the always-free 25 WCU / 25 RCU (table and index 5 each), not on-demand
- [x] No EC2, RDS, ELB or X-Ray. WAF only as part of the CloudFront Free plan (0 USD); outside a plan a web ACL costs 5 USD/month
- [x] CloudFront Free plan subscribed; WAF rate limits (per IP and for all requests) attached; the per-IP limit tested (2026-12-03)
- [ ] S3 lifecycle rule for raw data (30 days), with the game events (not collected yet)
- [x] CloudFront cache key without query strings, headers or cookies, so the leaderboard cache cannot be bypassed
- [x] Function URL with IAM auth (OAC) only: direct calls are refused before the function runs (tested 2026-12-05: 403)
- [x] Lambda concurrency quota raised from 10 to 1000 (Service Quotas), so the API can reserve 5
- [x] Kill switch: a CloudWatch alarm on the API's Lambda calls per hour triggers a small Lambda that sets the API's reserved concurrency to 0. The API stays off until the owner turns it back on.
- [x] The kill switch mails the owner (SNS topic in Terraform, subscription confirmed): what was turned off, which limit was passed, how to turn it back on
- [x] Kill switch tested once on purpose, and the way back documented (`docs/architecture.md`, section 6). The game keeps working without the leaderboard. Tested 2026-12-05 with `set-alarm-state`: API throttled in 5 seconds (429), site unaffected, mail received, way back run.
- [x] Uptime check from GitHub Actions twice a day (`monitor.yml`): pages answer, certificate is renewed. A second line only: GitHub pauses schedules after 60 days without repository activity.
- [x] `monitor.yml` checked after the move to CloudFront (same address, certificate from ACM)
- [x] Find out with the API stack: does the Free plan accept a Lambda Function URL origin? Yes: the plan stayed active after the `/api/*` origin was added (2026-12-05).
- [x] No CloudFront access logs (they would store IP addresses)
- [ ] Cost Explorer checked a week after the API deploy (2026-12-12, in the owner's calendar)
- [ ] Monthly check: bill against the estimate (target under 6 USD) (on the 3rd of each month, in the owner's calendar)

## 6. Documentation
- [x] README: architecture diagram and what it covers; cost estimate and reasons in `docs/architecture.md`
- [ ] Comparison with the Azure sister project (zombie game), as a section in the README or `docs/architecture.md`
- [x] Deployment with GitHub Actions, badge in the README

## Stages
1. **Account and guards:** section 0. Done 2026-12-03.
2. **Skeleton:** Terraform baseline (budget, OIDC), `cdk bootstrap`, the first CDK stack (S3, CloudFront), OIDC deployment. Done 2026-12-03.
3. **Static game online:** sections 3 and 5 checked. On CloudFront since 2026-12-05; the web host deploy is retired.
4. **API:** Lambda, DynamoDB, daily caps, validation. Live 2026-12-05 (v1.0.0).
5. **Nightly job and data:** EventBridge, S3 raw → curated. The nightly stats from the leaderboard are live (v1.1.0); game events and the raw layer are not built.
6. **Finishing:** documents, privacy check, cost check. Privacy notice updated 2026-12-05; cost check 2026-12-12.

## Decisions
| Date | Decision | Reason |
|---|---|---|
| | CDK in TypeScript, Lambda in TypeScript | one language, fast cold start, the most widely used CDK language |
| | Vector art, own characters | does not mix with the zombie game's pixel style |
| 2026-11-23 | Front first to the Gerlitek web host (rsync), AWS later | the game online at once without costs, the same model as in the zombie game |
| 2026-11-24 | Account baseline in Terraform, application in CDK | the CI role is needed before CDK, different lifecycles, CI cannot change its own permissions |
| 2026-11-26 | Region `eu-north-1`, state bucket SSE-S3, budget alerts on actual spend | closest region; SSE-S3 is free; forecast alerts at low amounts are noise |
| 2026-11-27 | Own kill switch: full shutdown of the distribution, the switch mails the owner | request charges need a cap that works without anyone watching |
| 2026-11-27 | Leaderboard per UTC year, old scores deleted by TTL | only what is shown is kept |
| 2026-11-27 | Uptime check from GitHub Actions twice a day | free, no secrets; a second line next to the kill switch |
| 2026-12-04 | Static site to CloudFront before the kill switch | the Free plan has no overage charges and the WAF rate limits are tested; the kill switch is built with the API stack, before the API goes public |
| 2026-11-27 | Deploy role trust on `sub` (environment `production`) and `aud`; branch limit from the GitHub environment | the standard condition; GitHub already allows only `main` in `production` |
| 2026-11-27 | Cost Anomaly Detection checked by hand, not in Terraform | AWS creates a default monitor; a second one would duplicate it |
| 2026-12-03 | Everything for the game in the member account `kimallus`, not in the management account | the management account only runs the organization and billing; SCPs apply to member accounts only |
| 2026-12-03 | A second budget in the management account: 1 USD for the accounts that should cost nothing | catches costs outside the game's account without repeating its alerts |
| 2026-12-03 | Region SCP kept as AWS made it; the CloudFront certificate in Terraform (`us-east-1`) | the SCP denies CloudFormation in `us-east-1`; ACM's own API is allowed |
| 2026-12-03 | CDK deploys with a limited policy and a permissions boundary, not `AdministratorAccess` | the CI role reaches CloudFormation's rights, so those rights are the real limit |
| 2026-12-03 | Kill switch design chosen after trying the CloudFront Free plan on the real distribution | with the Free plan CloudFront cannot add cost, and the switch only watches Lambda |
| 2026-12-03 | Deploy approved in two steps; the GitHub role cannot assume CDK's lookup role | the diff is read before anything changes; the lookup role can read the whole account, the Terraform state included |
| 2026-12-05 | DNS moved to CloudFront (CNAME), web host deploy retired | everything served from AWS; the TTL was lowered to 300 s for the switch and restored afterwards |
| 2026-12-05 | A new player name is a new player: the best score, the session and the unicorn's decorations start over | each child on a shared device gets their own run; a new name never inherits an old row |
| 2026-12-05 | Stats page first from the leaderboard table (nightly Lambda, EventBridge rule); game events later | a useful page within the time limit, no new data collected |
| 2026-12-04 | Kill switch throttles the API to zero (reserved concurrency 0), alarm at 3000 calls per hour; alert topic in Terraform | refused calls are not billed and the game keeps working; the owner's address stays out of the repo |
| 2026-12-03 | Cost guards in three layers: CloudFront Free plan, WAF rate limits, Lambda guards with a kill switch | costs are prevented by design first; shutting the site down is the last resort |
