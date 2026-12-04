import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { API_CONCURRENCY, ApiStack, KILL_SWITCH_CALLS_PER_HOUR } from '../lib/api-stack';

const env = { account: '111111111111', region: 'eu-north-1' };
const template = Template.fromStack(new ApiStack(new App(), 'kimallus-api', { env }));

describe('api stack', () => {
  it('keeps the table on provisioned capacity within the free tier, with TTL', () => {
    const capacity = { ReadCapacityUnits: 5, WriteCapacityUnits: 5 };
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      BillingMode: Match.absent(), // provisioned is the default
      ProvisionedThroughput: capacity,
      TimeToLiveSpecification: { AttributeName: 'expires', Enabled: true },
      GlobalSecondaryIndexes: [
        Match.objectLike({
          IndexName: 'leaderboard',
          Projection: { ProjectionType: 'INCLUDE', NonKeyAttributes: ['name', 'level', 'home'] },
          ProvisionedThroughput: capacity,
        }),
      ],
    });
    template.resourceCountIs('AWS::ApplicationAutoScaling::ScalableTarget', 0);
  });

  it('keeps the scores if the stack is removed', () => {
    template.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Retain', UpdateReplacePolicy: 'Retain' });
  });

  it('limits the API to a few calls at once and keeps it out of a VPC', () => {
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: { Variables: { TABLE_NAME: Match.anyValue() } },
      ReservedConcurrentExecutions: API_CONCURRENCY,
      VpcConfig: Match.absent(),
      LoggingConfig: { LogFormat: 'JSON', SystemLogLevel: 'WARN' },
    });
  });

  it('lets only signed requests through the Function URL', () => {
    template.resourceCountIs('AWS::Lambda::Url', 1);
    template.hasResourceProperties('AWS::Lambda::Url', { AuthType: 'AWS_IAM' });
  });

  it('gives the API only the two table calls it makes', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [Match.objectLike({ Action: ['dynamodb:UpdateItem', 'dynamodb:Query'], Effect: 'Allow' })],
      },
    });
  });

  it('keeps logs for 7 days', () => {
    const groups = Object.values(template.findResources('AWS::Logs::LogGroup'));
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) expect(g.Properties.RetentionInDays).toBe(7);
  });

  it('puts the permissions boundary on every role', () => {
    const roles = Object.values(template.findResources('AWS::IAM::Role'));
    expect(roles.length).toBeGreaterThan(0);
    for (const r of roles) expect(JSON.stringify(r.Properties.PermissionsBoundary)).toContain('kimallus-app-boundary');
  });

  it('trips the kill switch on calls per hour, and mails the owner', () => {
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'Invocations',
      Namespace: 'AWS/Lambda',
      Period: 3600,
      Statistic: 'Sum',
      Threshold: KILL_SWITCH_CALLS_PER_HOUR,
      TreatMissingData: 'notBreaching',
      AlarmActions: Match.arrayWith([
        Match.objectLike({ 'Fn::GetAtt': [Match.stringLikeRegexp('^KillSwitch'), 'Arn'] }),
        'arn:aws:sns:eu-north-1:111111111111:kimallus-alerts',
      ]),
    });
  });

  it('lets the kill switch only throttle the API', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: [
          Match.objectLike({
            Action: 'lambda:PutFunctionConcurrency',
            Resource: { 'Fn::GetAtt': [Match.stringLikeRegexp('^Api'), 'Arn'] },
          }),
        ],
      },
    });
  });
});
