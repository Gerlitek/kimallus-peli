// The game's static front: a private S3 bucket behind CloudFront.
// Everything is in eu-north-1 except CloudFront itself, which is global.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CfnOutput, PermissionsBoundary, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import { FunctionUrlOrigin, S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import type * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import type { Construct } from 'constructs';

export interface WebStackProps extends StackProps {
  /** The built front (web/dist). */
  webDistPath: string;
  /** Custom domain. Used only together with certificateArn. */
  domainName: string;
  /** ACM certificate in us-east-1, created in Terraform. */
  certificateArn?: string;
  /** WAF web ACL (us-east-1), created in Terraform. Required by the CloudFront Free plan. */
  webAclArn?: string;
  /** The API's Function URL (api stack), served under /api/*. */
  apiUrl?: lambda.IFunctionUrl;
}

const functionsDir = join(import.meta.dirname, '../functions');

export class WebStack extends Stack {
  /** For the jobs stack, which writes stats.json here. */
  readonly bucket: s3.IBucket;

  constructor(scope: Construct, id: string, props: WebStackProps) {
    // Every role in the stack gets the boundary from Terraform (cdk-permissions.tf).
    // Without it the deploy is refused: CloudFormation may only create bounded roles.
    super(scope, id, { ...props, permissionsBoundary: PermissionsBoundary.fromName('kimallus-app-boundary') });

    // Private bucket: only CloudFront can read it (OAC). The content is a build
    // output, so the bucket goes away with the stack (empty it first).
    const bucket = new s3.Bucket(this, 'SiteBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    this.bucket = bucket;

    // CloudFront Functions instead of a response headers policy and S3 website
    // hosting: they work with a private bucket and on every CloudFront pricing plan.
    // A function cannot read settings, so the custom domain is written into its code.
    const edgeFunction = (name: string, file: string, canonicalHost = '') =>
      new cloudfront.Function(this, name, {
        code: cloudfront.FunctionCode.fromInline(
          readFileSync(join(functionsDir, file), 'utf8').replace(
            "var CANONICAL_HOST = ''",
            `var CANONICAL_HOST = '${canonicalHost}'`,
          ),
        ),
        runtime: cloudfront.FunctionRuntime.JS_2_0,
      });

    const certificate = props.certificateArn
      ? acm.Certificate.fromCertificateArn(this, 'Certificate', props.certificateArn)
      : undefined;

    // No access logs: they would store IP addresses.
    const distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: 'kimallus web',
      defaultRootObject: 'index.html',
      domainNames: certificate ? [props.domainName] : undefined,
      certificate,
      webAclId: props.webAclArn,
      minimumProtocolVersion: certificate && cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      // The flat-rate plan serves from every edge location and sets this itself.
      // The code says the same, so a deploy never tries to change it back.
      priceClass: cloudfront.PriceClass.PRICE_CLASS_ALL,
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        // Cache key without query strings, headers or cookies.
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        functionAssociations: [
          {
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            // The redirect to the custom domain is on only when the domain is in use.
            function: edgeFunction('IndexRewrite', 'index-rewrite.js', certificate ? props.domainName : ''),
          },
          {
            eventType: cloudfront.FunctionEventType.VIEWER_RESPONSE,
            function: edgeFunction('SecurityHeaders', 'security-headers.js'),
          },
        ],
      },
      additionalBehaviors: props.apiUrl ? { '/api/*': apiBehavior(props.apiUrl) } : undefined,
    });

    // Upload the build. BucketDeployment runs a Lambda during the deploy only.
    const deployLogs = new logs.LogGroup(this, 'DeployLogs', {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    });
    const source = s3deploy.Source.asset(props.webDistPath);

    // File names in assets/ contain a hash of their content: cache for a year.
    const assets = new s3deploy.BucketDeployment(this, 'DeployAssets', {
      sources: [source],
      destinationBucket: bucket,
      exclude: ['*'],
      include: ['assets/*'],
      cacheControl: [s3deploy.CacheControl.fromString('public, max-age=31536000, immutable')],
      logGroup: deployLogs,
    });

    // Pages are always revalidated, so a new version shows up at once.
    // They go in after the assets they point to.
    const pages = new s3deploy.BucketDeployment(this, 'DeployPages', {
      sources: [source],
      destinationBucket: bucket,
      // stats.json is written by the nightly job, not the build: excluded, so the deploy does not delete it.
      exclude: ['assets/*', 'stats.json'],
      cacheControl: [s3deploy.CacheControl.noCache()],
      distribution,
      distributionPaths: ['/*'],
      logGroup: deployLogs,
    });
    pages.node.addDependency(assets);

    new CfnOutput(this, 'DistributionDomainName', { value: distribution.distributionDomainName });
    new CfnOutput(this, 'DistributionId', { value: distribution.distributionId });
  }
}

/**
 * The API under the game's own address, so the browser needs no CORS. CloudFront signs every
 * request (OAC) and the Function URL refuses anything unsigned. Only AWS managed policies,
 * as the Free plan requires.
 */
function apiBehavior(apiUrl: lambda.IFunctionUrl): cloudfront.BehaviorOptions {
  return {
    origin: FunctionUrlOrigin.withOriginAccessControl(apiUrl),
    viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
    allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
    // Cache key without query strings, headers or cookies, so the leaderboard's one-minute
    // cache cannot be bypassed. Other answers say no-store, which this policy's minimum TTL
    // turns into one second: a refusal or an error is never kept longer.
    cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
    // Forwards the browser's headers (x-amz-content-sha256 for POST) but not Host, which
    // must be the Function URL's own for the signature to match.
    originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
  };
}
