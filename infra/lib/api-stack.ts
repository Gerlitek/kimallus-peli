// The score API: one Lambda behind a Function URL, one DynamoDB table, and the kill switch.
// CloudFront serves it under the game's own address (/api/*): the web stack adds that route.
import { join } from 'node:path';
import { Duration, PermissionsBoundary, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as actions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction, OutputFormat } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as sns from 'aws-cdk-lib/aws-sns';
import type { Construct } from 'constructs';

/** At most this many API calls run at once. Also the ceiling for Lambda's cost per second. */
export const API_CONCURRENCY = 5;

/**
 * API calls per hour that trip the kill switch. A busy hour of play is a few hundred calls
 * (a score after each round, the leaderboard now and then), so this is far above real use.
 */
export const KILL_SWITCH_CALLS_PER_HOUR = 3000;

const repoRoot = join(import.meta.dirname, '../..');

export class ApiStack extends Stack {
  /** For the web stack, which serves it under /api/*. */
  readonly functionUrl: lambda.FunctionUrl;
  /** For the jobs stack, which counts the scores for the stats page. */
  readonly table: dynamodb.ITable;

  constructor(scope: Construct, id: string, props: StackProps) {
    // Every role in the stack gets the boundary from Terraform (cdk-permissions.tf).
    super(scope, id, { ...props, permissionsBoundary: PermissionsBoundary.fromName('kimallus-app-boundary') });

    // Provisioned capacity within the always-free 25 WCU / 25 RCU: the capacity is also a ceiling.
    // The scores are data, not build output, so the table stays if the stack is removed.
    // Item layout: api/src/logic/items.ts. The local dev server creates the same table.
    // Table, not TableV2: TableV2 always autoscales writes, which adds scaling alarms and
    // removes the fixed ceiling.
    const capacity = { readCapacity: 5, writeCapacity: 5 };
    const table = new dynamodb.Table(this, 'Scores', {
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PROVISIONED,
      ...capacity,
      timeToLiveAttribute: 'expires',
      removalPolicy: RemovalPolicy.RETAIN,
    });
    this.table = table;
    table.addGlobalSecondaryIndex({
      indexName: 'leaderboard',
      partitionKey: { name: 'board', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'score', type: dynamodb.AttributeType.NUMBER },
      // The leaderboard shows only these fields, so only they are copied into the index.
      projectionType: dynamodb.ProjectionType.INCLUDE,
      nonKeyAttributes: ['name', 'level', 'home'],
      ...capacity,
    });

    const api = new NodejsFunction(this, 'Api', {
      entry: join(repoRoot, 'api/src/index.ts'),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'package-lock.json'),
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 256,
      timeout: Duration.seconds(5),
      reservedConcurrentExecutions: API_CONCURRENCY,
      environment: { TABLE_NAME: table.tableName },
      bundling: { format: OutputFormat.ESM, minify: true, sourceMap: false },
      ...quietLogs(this, 'ApiLogs'),
    });
    // Only the two calls the code makes: UpdateItem (scores, counters) and Query (the index).
    table.grant(api, 'dynamodb:UpdateItem', 'dynamodb:Query');

    // IAM auth: only CloudFront, signing with OAC, can call it. Direct calls are refused
    // before the function runs.
    this.functionUrl = api.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.AWS_IAM });

    this.killSwitch(api);
  }

  /** An alarm on the API's calls per hour throttles the API to zero and mails the owner. */
  private killSwitch(api: lambda.Function) {
    const killSwitch = new NodejsFunction(this, 'KillSwitch', {
      entry: join(import.meta.dirname, '../lambda/kill-switch.ts'),
      projectRoot: repoRoot,
      depsLockFilePath: join(repoRoot, 'package-lock.json'),
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      timeout: Duration.seconds(10),
      environment: { API_FUNCTION_NAME: api.functionName },
      bundling: { format: OutputFormat.ESM, minify: true, sourceMap: false },
      ...quietLogs(this, 'KillSwitchLogs'),
    });
    killSwitch.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['lambda:PutFunctionConcurrency'], resources: [api.functionArn] }),
    );

    // The topic and its mail subscription are in Terraform (infra-bootstrap/alerts.tf), so the
    // owner's address is not in this stack and the confirmed subscription outlives it.
    const alerts = sns.Topic.fromTopicArn(this, 'Alerts', `arn:aws:sns:${this.region}:${this.account}:kimallus-alerts`);

    const alarm = new cloudwatch.Alarm(this, 'KillSwitchAlarm', {
      alarmDescription: [
        `Kimallus: the API got more than ${KILL_SWITCH_CALLS_PER_HOUR} calls in an hour, and the kill switch turned it off.`,
        'The game works without the leaderboard. When this alarm is back in OK (about an hour after the flood), turn the API back on:',
        `aws lambda put-function-concurrency --function-name ${api.functionName} --reserved-concurrent-executions ${API_CONCURRENCY} --region ${this.region}`,
      ].join(' '),
      metric: api.metricInvocations({ period: Duration.hours(1), statistic: cloudwatch.Stats.SUM }),
      threshold: KILL_SWITCH_CALLS_PER_HOUR,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_THRESHOLD,
      evaluationPeriods: 1,
      // No calls means no data, which is the normal quiet state.
      treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    alarm.addAlarmAction(new actions.LambdaAction(killSwitch), new actions.SnsAction(alerts));
  }
}

/**
 * Logs kept 7 days. JSON format with the system level WARN leaves out Lambda's START, END and
 * REPORT lines for every call, so a flood of calls does not become a flood of paid log data.
 */
export function quietLogs(scope: Construct, id: string) {
  return {
    logGroup: new logs.LogGroup(scope, id, {
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: RemovalPolicy.DESTROY,
    }),
    loggingFormat: lambda.LoggingFormat.JSON,
    systemLogLevelV2: lambda.SystemLogLevel.WARN,
    applicationLogLevelV2: lambda.ApplicationLogLevel.INFO,
  };
}
