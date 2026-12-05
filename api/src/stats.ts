// The nightly job: counts this year's leaderboard into stats.json at the site root, which the stats page draws.
// An EventBridge rule calls it once a night (infra/lib/jobs-stack.ts).
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, paginateQuery } from '@aws-sdk/lib-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { boardOf, LEADERBOARD_INDEX } from './logic/items';
import { scoreStats, type StatsRow } from './logic/stats';

const table = process.env.TABLE_NAME;
const bucket = process.env.BUCKET_NAME;
if (!table || !bucket) throw new Error('TABLE_NAME and BUCKET_NAME must be set');

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({});

export async function handler(): Promise<void> {
  const now = new Date();
  const rows: StatsRow[] = [];
  // One Query on the index, page by page: it reads only this year's score rows, never the counters.
  // Only the three fields the stats need are read.
  const pages = paginateQuery(
    { client: db },
    {
      TableName: table,
      IndexName: LEADERBOARD_INDEX,
      KeyConditionExpression: 'board = :board',
      ExpressionAttributeValues: { ':board': boardOf(now) },
      ProjectionExpression: 'score, #level, home',
      ExpressionAttributeNames: { '#level': 'level' },
    },
  );
  for await (const page of pages) rows.push(...((page.Items ?? []) as StatsRow[]));

  const stats = scoreStats(rows, now);
  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: 'stats.json',
      Body: JSON.stringify(stats),
      ContentType: 'application/json',
      // Written once a night: an hour at CloudFront and in the browser is fresh enough.
      CacheControl: 'public, max-age=3600',
    }),
  );
  console.info(JSON.stringify({ players: stats.players }));
}
