import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, Stack } from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { WebStack } from '../lib/web-stack';

function synth(certificateArn?: string, webAclArn?: string, withApi = false): Template {
  const dist = mkdtempSync(join(tmpdir(), 'kimallus-dist-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html>');
  const app = new App();
  const stack = new WebStack(app, 'test', {
    env: { account: '111111111111', region: 'eu-north-1' },
    webDistPath: dist,
    domainName: 'game.example.com',
    certificateArn,
    webAclArn,
    apiUrl: withApi ? apiFunctionUrl(app) : undefined,
  });
  return Template.fromStack(stack);
}

/** A stand-in for the api stack's Function URL, in its own stack as in the real app. */
function apiFunctionUrl(app: App): lambda.FunctionUrl {
  const stack = new Stack(app, 'api', { env: { account: '111111111111', region: 'eu-north-1' } });
  const fn = new lambda.Function(stack, 'Api', {
    runtime: lambda.Runtime.NODEJS_24_X,
    handler: 'index.handler',
    code: lambda.Code.fromInline('exports.handler = async () => ({})'),
  });
  return fn.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.AWS_IAM });
}

describe('web stack', () => {
  const template = synth();

  it('keeps the bucket private and encrypted', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      BucketEncryption: Match.anyValue(),
    });
    template.resourceCountIs('AWS::S3::Bucket', 1);
  });

  it('lets only CloudFront read the bucket (OAC)', () => {
    template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 's3:GetObject',
            Principal: { Service: 'cloudfront.amazonaws.com' },
            Condition: { StringEquals: { 'AWS:SourceArn': Match.anyValue() } },
          }),
        ]),
      },
    });
  });

  it('serves HTTPS only, in the price class of the flat-rate plan, without access logs', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        PriceClass: 'PriceClass_All',
        Logging: Match.absent(),
        DefaultCacheBehavior: { ViewerProtocolPolicy: 'redirect-to-https' },
      },
    });
  });

  it('has no resources with a fixed monthly fee', () => {
    for (const type of ['AWS::EC2::NatGateway', 'AWS::EC2::VPC', 'AWS::WAFv2::WebACL', 'AWS::Route53::HostedZone']) {
      template.resourceCountIs(type, 0);
    }
  });

  it('puts the permissions boundary on every role', () => {
    template.allResourcesProperties('AWS::IAM::Role', { PermissionsBoundary: Match.anyValue() });
  });

  it('keeps logs for 7 days', () => {
    template.allResourcesProperties('AWS::Logs::LogGroup', { RetentionInDays: 7 });
  });

  it('leaves stats.json alone on deploy: the nightly job writes it, not the build', () => {
    template.hasResourceProperties('Custom::CDKBucketDeployment', {
      Exclude: ['assets/*', 'stats.json'],
      Prune: true,
    });
  });

  it('attaches the web ACL when one is given', () => {
    const acl = 'arn:aws:wafv2:us-east-1:111111111111:global/webacl/site/abc';
    synth(undefined, acl).hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: { WebACLId: acl },
    });
  });

  it('serves the API under /api/* with signed requests and managed policies only', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: { CacheBehaviors: Match.absent() },
    });
    const withApi = synth(undefined, undefined, true);
    withApi.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        CacheBehaviors: [
          Match.objectLike({
            PathPattern: '/api/*',
            ViewerProtocolPolicy: 'https-only',
            AllowedMethods: Match.arrayWith(['POST']),
            CachePolicyId: '658327ea-f89d-4fab-a63d-7e88639e58f6', // Managed-CachingOptimized
            OriginRequestPolicyId: 'b689b0a8-53d0-40ab-baf2-68738e2966ac', // Managed-AllViewerExceptHostHeader
            FunctionAssociations: Match.absent(), // the index rewrite would redirect /api/leaderboard
          }),
        ],
      },
    });
    withApi.resourceCountIs('AWS::CloudFront::OriginAccessControl', 2);
    withApi.hasResourceProperties('AWS::Lambda::Permission', {
      Action: 'lambda:InvokeFunctionUrl',
      Principal: 'cloudfront.amazonaws.com',
    });
  });

  it('uses the custom domain only with a certificate', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: { Aliases: Match.absent() },
    });
    template.hasResourceProperties('AWS::CloudFront::Function', {
      FunctionCode: Match.stringLikeRegexp("CANONICAL_HOST = ''"),
    });
    const arn = 'arn:aws:acm:us-east-1:111111111111:certificate/abc';
    const withDomain = synth(arn);
    withDomain.hasResourceProperties('AWS::CloudFront::Function', {
      FunctionCode: Match.stringLikeRegexp("CANONICAL_HOST = 'game.example.com'"),
    });
    withDomain.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        Aliases: ['game.example.com'],
        ViewerCertificate: { AcmCertificateArn: arn, MinimumProtocolVersion: 'TLSv1.2_2021' },
      },
    });
  });
});

// CloudFront Functions are plain scripts without exports: load the handler from the file.
function edgeHandler(file: string, canonicalHost = ''): (event: any) => any {
  const code = readFileSync(join(import.meta.dirname, '../functions', file), 'utf8').replace(
    "var CANONICAL_HOST = ''",
    `var CANONICAL_HOST = '${canonicalHost}'`,
  );
  return new Function(`${code}; return handler;`)();
}

describe('edge functions', () => {
  const rewrite = edgeHandler('index-rewrite.js');

  it('serves folders from their index page', () => {
    expect(rewrite({ request: { uri: '/' } }).uri).toBe('/index.html');
    expect(rewrite({ request: { uri: '/tilastot/' } }).uri).toBe('/tilastot/index.html');
    expect(rewrite({ request: { uri: '/assets/main-abc.js' } }).uri).toBe('/assets/main-abc.js');
  });

  it('redirects a folder without the trailing slash', () => {
    const response = rewrite({ request: { uri: '/tilastot' } });
    expect(response.statusCode).toBe(301);
    expect(response.headers.location.value).toBe('/tilastot/');
  });

  it('never redirects to another site', () => {
    for (const uri of ['//other.example/x', '///other.example/x', '/\\other.example/x']) {
      expect(rewrite({ request: { uri } }).headers.location.value).toBe('/other.example/x/');
    }
  });

  it('sends other addresses to the custom domain when it is in use', () => {
    const withDomain = edgeHandler('index-rewrite.js', 'game.example.com');
    const request = (host: string) => ({ request: { uri: '/tilastot/', headers: { host: { value: host } } } });

    const response = withDomain(request('d111.cloudfront.net'));
    expect(response.statusCode).toBe(301);
    expect(response.headers.location.value).toBe('https://game.example.com/tilastot/');

    expect(withDomain(request('game.example.com')).uri).toBe('/tilastot/index.html');
  });

  it('adds the security headers', () => {
    const response = edgeHandler('security-headers.js')({ response: { headers: {} } });
    expect(response.headers['content-security-policy'].value).toContain("default-src 'self'");
    expect(response.headers['x-content-type-options'].value).toBe('nosniff');
    expect(response.headers['referrer-policy'].value).toBe('no-referrer');
  });
});
