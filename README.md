# Kimallus (Sparkly)

[![web](https://github.com/Gerlitek/kimallus-peli/actions/workflows/web.yml/badge.svg)](https://github.com/Gerlitek/kimallus-peli/actions/workflows/web.yml)
[![infra](https://github.com/Gerlitek/kimallus-peli/actions/workflows/infra.yml/badge.svg)](https://github.com/Gerlitek/kimallus-peli/actions/workflows/infra.yml)

> **Suomeksi:** Selainpeli serverless-AWS:ssä, jonka koko infrastruktuuri on koodina: Terraform, AWS CDK, GitHub Actions ja OIDC. Kulut on rajattu rakenteella, ei valvonnalla. Pelattavissa: [kimallus.gerlitek.fi](https://kimallus.gerlitek.fi).

Sparkly (Kimallus in Finnish) is a browser game on a serverless AWS stack, built and deployed entirely as code. Live at **[kimallus.gerlitek.fi](https://kimallus.gerlitek.fi)**.

## What it covers

| Area | Implementation |
|---|---|
| Infrastructure as code | Terraform for the account baseline, AWS CDK (TypeScript) for the application, with a strict boundary between them |
| CI/CD | GitHub Actions with OIDC, no stored keys; `cdk diff` and deploy approved separately |
| Least privilege | CloudFormation deploys with a scoped execution policy and a permissions boundary instead of admin rights |
| Edge and security | CloudFront with private origins (OAC), WAF rate limits, ACM, CloudFront Functions for headers and redirects |
| Cost control | Costs capped by design: flat-rate CloudFront, WAF limits, Lambda concurrency and a kill switch that needs nobody watching |
| Serverless API | Lambda Function URL behind CloudFront, DynamoDB single-table design with a GSI, TTL and conditional writes |
| Data pipeline | Nightly aggregation of the leaderboard into `stats.json` for the stats page |
| Privacy | No IP addresses, cookies, access logs or third-party analytics |
| Testing | CDK assertion tests and Vitest |
| Front end | TypeScript, Canvas 2D without a game engine, React |

## Architecture

```mermaid
flowchart TB
  subgraph iac["Infrastructure as code"]
    direction LR
    owner(["Owner"]) -- "plan, apply" --> tf["Terraform<br/>account baseline"]
    tf -- "deploy role" --> gha["GitHub Actions"]
    gha -- "OIDC" --> cdk["AWS CDK<br/>application stacks"]
  end
  %% Invisible link: the deployment chain sits above the request path.
  iac ~~~ browser

  browser(["Browser"]) -- "HTTPS" --> waf

  subgraph edge["CloudFront"]
    waf["WAF<br/>rate limits"] --> cf["Distribution"]
  end

  cf -- "/*" --> web[("S3<br/>static site")]
  cf -- "/api/*" --> api["Lambda<br/>Function URL"]
  api --> ddb[("DynamoDB")]
  sched["EventBridge<br/>nightly"] --> stats["Lambda<br/>aggregate"]
  stats -- "query" --> ddb
  stats -- "stats.json" --> web
  alarm["CloudWatch alarm<br/>calls per hour"] --> kill["Lambda<br/>kill switch"]
  kill -- "throttle to zero" --> api
  alarm -- "mail" --> sns["SNS"]
```

Region `eu-north-1`. Reasons for each choice: [`docs/architecture.md`](docs/architecture.md).

## Run locally

```bash
npm install
npm run dev     # http://localhost:5173
npm test
```

The API against DynamoDB Local (Docker): `npm run db`, `npm run dev:api` and `npm run dev:online` in three terminals. Against the live API: `npm run dev:live`.

## Repository

| Folder | Content |
|---|---|
| `infra-bootstrap/` | Terraform: budgets, OIDC deploy role, state, certificate, WAF |
| `infra/` | AWS CDK: the application stacks |
| `api/` | Lambda handler |
| `web/` | Game and stats page |
| `shared/` | Validation shared by the front and the API |
| `.github/workflows/` | Tests, deploys, uptime check |
