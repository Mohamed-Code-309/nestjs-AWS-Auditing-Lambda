import { CloudWatchLogsClient, GetQueryResultsCommand, StartQueryCommand } from '@aws-sdk/client-cloudwatch-logs';
import { Injectable } from '@nestjs/common';

@Injectable()
export class CloudwatchService {
  private readonly logClient: CloudWatchLogsClient;
  private readonly logGroupName: string;

  constructor() {
    this.logClient = new CloudWatchLogsClient({
      region: process.env.AWS_REGION,
    });
    this.logGroupName = process.env.CLOUDWATCH_S3_UPLOAD_LOG_GROUP!;
  }


  async getS3UploadLogs() {
    const endTime = Math.floor(Date.now() / 1000);

    // Last 24 hours
    const startTime = endTime - 24 * 60 * 60;

    const query = `
      fields event, bucket, key, fileSize, fileType, uploadedAt
      | filter event = "S3_UPLOAD"
      | sort uploadedAt desc
      | limit 100
    `;

    // 1. Start CloudWatch Logs Insights query
    const startResponse = await this.logClient.send(
      new StartQueryCommand({
        logGroupNames: [this.logGroupName],
        startTime,
        endTime,
        queryString: query,
        limit: 100,
      }),
    );

    if (!startResponse.queryId) {
      throw new Error('Failed to start CloudWatch query');
    }

    // 2. Wait for the query to finish
    let status = 'Running';
    let results: any[] = [];

    while (status === 'Running' || status === 'Scheduled') {
      await new Promise((resolve) => setTimeout(resolve, 1000));

      const response = await this.logClient.send(
        new GetQueryResultsCommand({
          queryId: startResponse.queryId,
        }),
      );

      status = response.status ?? 'Unknown';
      results = response.results ?? [];
    }

    if (status !== 'Complete') {
      throw new Error(`CloudWatch query failed: ${status}`);
    }

    // 3. Convert CloudWatch result format into normal objects
    return results.map((row) => {
      const result: Record<string, string> = {};

      for (const field of row) {
        if (field.field && field.value) {
          result[field.field] = field.value;
        }
      }
      
      return {
        event: result.event,
        bucket: result.bucket,
        key: result.key,
        fileSize_bytes: Number(result.fileSize),
        fileType: result.fileType,
        uploadedAt: result.uploadedAt,
      };
    });
  }
}
