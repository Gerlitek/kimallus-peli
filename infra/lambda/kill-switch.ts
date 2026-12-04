// Kill switch: a CloudWatch alarm calls this function when the API gets far more
// requests than the game can make. It sets the API function's reserved concurrency
// to 0, so Lambda refuses every call before the code runs. Refused calls are not
// billed. The game goes on without the leaderboard.
// The way back is a command by hand (docs/architecture.md, section 3): a deploy does
// not undo it, because CloudFormation changes only what the template changes.
import { LambdaClient, PutFunctionConcurrencyCommand } from '@aws-sdk/client-lambda';

const lambda = new LambdaClient({});

/** The part of the alarm event that is read here. */
interface AlarmEvent {
  alarmData?: { state?: { value?: string } };
}

export async function handler(event: AlarmEvent): Promise<void> {
  // The alarm also calls on the way back to OK; only ALARM turns the API off.
  if (event.alarmData?.state?.value !== 'ALARM') return;
  await lambda.send(
    new PutFunctionConcurrencyCommand({
      FunctionName: process.env.API_FUNCTION_NAME,
      ReservedConcurrentExecutions: 0,
    }),
  );
  console.warn('kill switch: API turned off (reserved concurrency 0)');
}
