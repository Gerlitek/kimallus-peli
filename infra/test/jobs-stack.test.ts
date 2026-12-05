import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { describe, expect, it } from 'vitest';
import { JobsStack } from '../lib/jobs-stack';

const env = { account: '111111111111', region: 'eu-north-1' };
const app = new App();
// Stand-ins for the api stack's table and the web stack's bucket, in their own stacks as in the real app.
const data = new Stack(app, 'data', { env });
const table = new dynamodb.Table(data, 'Scores', { partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING } });
table.addGlobalSecondaryIndex({
  indexName: 'leaderboard',
  partitionKey: { name: 'board', type: dynamodb.AttributeType.STRING },
});
const bucket = new s3.Bucket(data, 'Site');
const template = Template.fromStack(new JobsStack(app, 'kimallus-jobs', { env, table, bucket }));

describe('jobs stack', () => {
  it('runs the stats job once a night, one run at a time, outside a VPC', () => {
    template.hasResourceProperties('AWS::Events::Rule', { ScheduleExpression: 'cron(0 1 * * ? *)', State: 'ENABLED' });
    template.hasResourceProperties('AWS::Lambda::Function', {
      ReservedConcurrentExecutions: 1,
      VpcConfig: Match.absent(),
      Environment: { Variables: { TABLE_NAME: Match.anyValue(), BUCKET_NAME: Match.anyValue() } },
    });
    // The rule calls the function through the function's resource policy, not a role.
    template.hasResourceProperties('AWS::Lambda::Permission', { Principal: 'events.amazonaws.com' });
  });

  it('lets the job only query the table and put stats.json', () => {
    const statements = Object.values(template.findResources('AWS::IAM::Policy')).flatMap(
      (p) => p.Properties.PolicyDocument.Statement,
    );
    expect(statements.map((s) => s.Action)).toEqual([
      'dynamodb:Query',
      [
        's3:PutObject',
        's3:PutObjectLegalHold',
        's3:PutObjectRetention',
        's3:PutObjectTagging',
        's3:PutObjectVersionTagging',
        's3:Abort*',
      ],
    ]);
    expect(JSON.stringify(statements[1].Resource)).toContain('/stats.json');
  });

  it('keeps logs for 7 days and puts the boundary on its role', () => {
    for (const g of Object.values(template.findResources('AWS::Logs::LogGroup')))
      expect(g.Properties.RetentionInDays).toBe(7);
    for (const r of Object.values(template.findResources('AWS::IAM::Role')))
      expect(JSON.stringify(r.Properties.PermissionsBoundary)).toContain('kimallus-app-boundary');
  });
});
