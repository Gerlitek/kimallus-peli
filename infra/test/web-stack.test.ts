import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { WebStack } from '../lib/web-stack';

function synth(certificateArn?: string): Template {
  const dist = mkdtempSync(join(tmpdir(), 'kimallus-dist-'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html>');
  const stack = new WebStack(new App(), 'test', {
    env: { account: '111111111111', region: 'eu-north-1' },
    webDistPath: dist,
    domainName: 'game.example.com',
    certificateArn,
  });
  return Template.fromStack(stack);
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

  it('serves HTTPS only, in the cheapest price class, without access logs', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        PriceClass: 'PriceClass_100',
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

  it('uses the custom domain only with a certificate', () => {
    template.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: { Aliases: Match.absent() },
    });
    const arn = 'arn:aws:acm:us-east-1:111111111111:certificate/abc';
    synth(arn).hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: {
        Aliases: ['game.example.com'],
        ViewerCertificate: { AcmCertificateArn: arn, MinimumProtocolVersion: 'TLSv1.2_2021' },
      },
    });
  });
});

// CloudFront Functions are plain scripts without exports: load the handler from the file.
function edgeHandler(file: string): (event: any) => any {
  const code = readFileSync(join(import.meta.dirname, '../functions', file), 'utf8');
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

  it('adds the security headers', () => {
    const response = edgeHandler('security-headers.js')({ response: { headers: {} } });
    expect(response.headers['content-security-policy'].value).toContain("default-src 'self'");
    expect(response.headers['x-content-type-options'].value).toBe('nosniff');
    expect(response.headers['referrer-policy'].value).toBe('no-referrer');
  });
});
