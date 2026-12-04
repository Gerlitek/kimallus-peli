# Kimallus

[![web](https://github.com/Gerlitek/kimallus-peli/actions/workflows/web.yml/badge.svg)](https://github.com/Gerlitek/kimallus-peli/actions/workflows/web.yml)
[![infra](https://github.com/Gerlitek/kimallus-peli/actions/workflows/infra.yml/badge.svg)](https://github.com/Gerlitek/kimallus-peli/actions/workflows/infra.yml)

> **Suomeksi:** Kimallus on pinkki selainpeli leikki-ikäisille: kissa ratsastaa yksisarvisella tähtimaailmassa ja hyppii timanttien ja sateenkaarten yli. TypeScript, Canvas 2D ja React, julkaisu AWS:ään (Terraform, CDK). Pelattavissa osoitteessa [kimallus.gerlitek.fi](https://kimallus.gerlitek.fi).

*Kimallus* ("sparkle") is a very pink browser game for young children: a cat rides a unicorn through a sparkly star world, jumping over gems and rainbows. Vector art drawn in code (Canvas 2D, no game engine), TypeScript, React for the stats page and the leaderboard. The game is in Finnish; inside the game everything is told with pictures, since the players cannot read yet.

**Status:** live at [kimallus.gerlitek.fi](https://kimallus.gerlitek.fi) on AWS: S3 and CloudFront, described in Terraform and CDK, deployed from GitHub Actions with OIDC. In development: the score API (Lambda, DynamoDB) and the nightly stats job. The score API runs locally against DynamoDB Local until then.

## Architecture

```mermaid
flowchart TB
  browser(["Browser"])

  subgraph edge["CloudFront, flat-rate Free plan"]
    waf["WAF web ACL<br/>rate limits"]
    cf["Distribution<br/>CloudFront Functions"]
  end

  browser -- "kimallus.gerlitek.fi<br/>CNAME, TLS from ACM" --> waf --> cf
  cf -- "/* (OAC)" --> web[("S3<br/>game files")]
  cf -. "/api/* (OAC)" .-> api["Lambda<br/>Function URL"]
  api -.-> ddb[("DynamoDB<br/>scores")]
  api -.-> raw[("S3<br/>raw events, 30 days")]
  sched["EventBridge Scheduler<br/>nightly"] -.-> curate["Lambda<br/>curate"]
  curate -.-> raw
  curate -.-> stats[("S3<br/>stats.json")]
  cf -. "/stats.json (OAC)" .-> stats

  subgraph delivery["Infrastructure as code"]
    gha["GitHub Actions"] -- "OIDC, no stored keys<br/>approved cdk deploy" --> cdk["CDK app<br/>kimallus-web, -api, -jobs"]
    owner(["Owner"]) -- "terraform plan, apply" --> tf["Terraform baseline<br/>budgets, deploy role,<br/>state, certificate, web ACL"]
  end
```

Solid lines are live, dashed lines are in development. The application runs in `eu-north-1`; the certificate and the web ACL are in `us-east-1`, where CloudFront needs them. Details and reasons: `docs/architecture.md`.

## Design choices

- **Two IaC tools with a clear boundary.** Terraform holds the account baseline: budgets, the GitHub OIDC role, Terraform state, the CloudFront certificate and the web ACL. CDK holds the application. A resource is never in both, and CI cannot change its own permissions.
- **No stored keys.** GitHub Actions signs in to AWS with OIDC, trusted only for this repository's `production` environment. A deploy is approved twice: first the `cdk diff`, then the deploy.
- **CloudFormation without admin rights.** CDK deploys with a limited execution policy, and every role a deploy creates carries a permissions boundary.
- **Costs capped by design, in three layers.** CloudFront's flat-rate plan has no overage charges, and WAF rate limits cap the traffic that reaches the origins. The API adds reserved concurrency, daily caps and a kill switch that throttles it to zero without anyone watching (in development).
- **Privacy from the start.** No IP addresses, cookies, access logs or third-party analytics. Player names are stored as word list indexes, never as free text.

## Development

```bash
npm install
npm run dev     # game at http://localhost:5173
npm test        # Vitest
npm run build
```

The leaderboard locally (Docker), in three terminals:

```bash
npm run db          # DynamoDB Local, empty on every start
npm run dev:api     # API at http://localhost:3001, creates the table
npm run dev:online  # game, /api forwarded to the local API
```

Example data: add `?demo` to the address of the game or the stats page (`/tilastot/?demo`).

Controls: space, arrow up, mouse or tap. Hold for a higher jump.

## Documents

- `docs/architecture.md`: architecture and decisions
- `costs.md`: cost plan
- `AWS.md`: checklist for the AWS work

## Structure

| Folder | Content |
|---|---|
| `web/` | The game (Vite, TypeScript, Canvas 2D) and the stats page (React) |
| `api/` | Score API: one Lambda handler, DynamoDB |
| `infra/` | AWS CDK app (TypeScript): S3, CloudFront, later Lambda and DynamoDB |
| `infra-bootstrap/` | Terraform: account baseline, deploy role, certificate, web ACL |
| `shared/` | Code shared by the front and the API: word lists, validation |
| `docs/` | Documents |
| `.github/workflows/` | CI: tests and build on every push; AWS deploy started by hand and approved twice (diff, deploy); uptime check twice a day |
