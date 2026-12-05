// CDK app for Kimallus. The account baseline (budget, OIDC role, certificate)
// is in Terraform (infra-bootstrap/); this app holds the application.
import { join } from 'node:path';
import { App, DefaultStackSynthesizer, Tags } from 'aws-cdk-lib';
import { ApiStack } from '../lib/api-stack';
import { JobsStack } from '../lib/jobs-stack';
import { WebStack } from '../lib/web-stack';

const app = new App();

// `cdk diff` reads the deployed stack through CDK's deploy role, not its lookup role.
// The lookup role has ReadOnlyAccess to the whole account, so the GitHub role is not
// allowed to assume it (infra-bootstrap/github-oidc.tf).
const synthesizer = () =>
  new DefaultStackSynthesizer({ lookupRoleArn: DefaultStackSynthesizer.DEFAULT_DEPLOY_ROLE_ARN });

// The account comes from the credentials in use, never from code.
const env = { account: process.env.CDK_DEFAULT_ACCOUNT, region: 'eu-north-1' };

const api = new ApiStack(app, 'kimallus-api', { env, synthesizer: synthesizer() });

const web = new WebStack(app, 'kimallus-web', {
  env,
  synthesizer: synthesizer(),
  webDistPath: join(import.meta.dirname, '../../web/dist'),
  domainName: 'kimallus.gerlitek.fi',
  // From `terraform output certificate_arn`. Without it the stack has no custom domain.
  certificateArn: process.env.CERTIFICATE_ARN || undefined,
  // From `terraform output web_acl_arn`: rate limits, required by the CloudFront Free plan.
  webAclArn: process.env.WEB_ACL_ARN || undefined,
  apiUrl: api.functionUrl,
});

new JobsStack(app, 'kimallus-jobs', { env, synthesizer: synthesizer(), table: api.table, bucket: web.bucket });

// Costs show per project in Cost Explorer.
Tags.of(app).add('project', 'kimallus');
Tags.of(app).add('managed-by', 'cdk');
