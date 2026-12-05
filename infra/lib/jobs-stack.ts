// The nightly job: counts this year's leaderboard into stats.json, which the stats page draws.
// The table is in the api stack and the site bucket in the web stack; this stack only reads and writes them.
import { join } from 'node:path';
import { Duration, PermissionsBoundary, Stack, type StackProps } from 'aws-cdk-lib';
import type * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import type * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';
import { quietLogs } from './api-stack';

export interface JobsStackProps extends StackProps {
  table: dynamodb.ITable;
  bucket: s3.IBucket;
}

const repoRoot = join(import.meta.dirname, '../..');

export class JobsStack extends Stack {
  constructor(scope: Construct, id: string, props: JobsStackProps) {
    // Every role in the stack gets the boundary from Terraform (cdk-permissions.tf).
    super(scope, id, { ...props, permissionsBoundary: PermissionsBoundary.fromName('kimallus-app-boundary') });

    const stats = new NodejsFunction(this, 'Stats', {
      entry: join(repoRoot, 'api/src/stats.ts'),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'package-lock.json'),
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.minutes(1),
      // One run at a time is all it ever needs.
      reservedConcurrentExecutions: 1,
      environment: { TABLE_NAME: props.table.tableName, BUCKET_NAME: props.bucket.bucketName },
      bundling: { format: OutputFormat.ESM, minify: true, sourceMap: false },
      ...quietLogs(this, 'StatsLogs'),
    });
    // Read the leaderboard index, write one file.
    props.table.grant(stats, 'dynamodb:Query');
    props.bucket.grantPut(stats, 'stats.json');

    // Once a night at 01:00 UTC (03:00 in Finland, 04:00 in summer). An EventBridge rule calls the function
    // through the function's own resource policy, so no role is needed for it.
    new events.Rule(this, 'Nightly', {
      schedule: events.Schedule.cron({ minute: '0', hour: '1' }),
      targets: [new targets.LambdaFunction(stats, { retryAttempts: 2 })],
    });
  }
}
