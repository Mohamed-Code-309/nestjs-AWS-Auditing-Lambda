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

  async getS3AuditLogs() {
    const endTime = Math.floor(Date.now() / 1000);
    const startTime = endTime - 24 * 60 * 60; // last 24 hours

    const query = `
    fields @message, eventTime
    | filter eventName in ["PutObject", "DeleteObject", "DeleteObjects"]
    | sort eventTime desc
    | limit 100
  `;

    const { queryId } = await this.logClient.send(
      new StartQueryCommand({
        logGroupNames: ['/aws/cloudtrail/s3-audits'],
        startTime,
        endTime,
        queryString: query,
      }),
    );

    let response;
    do {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      response = await this.logClient.send(new GetQueryResultsCommand({ queryId }));
    } while (response.status === 'Running' || response.status === 'Scheduled');

    if (response.status !== 'Complete') {
      throw new Error(`CloudWatch query failed: ${response.status}`);
    }

    return (response.results ?? []).map((row) => {
      const event = JSON.parse(row.find((f) => f.field === '@message')!.value!);

      return {
        eventName: event.eventName,
        username:
          event.userIdentity?.userName ??
          event.userIdentity?.sessionContext?.sessionIssuer?.userName ??
          event.userIdentity?.type,
        bucket: event.requestParameters?.bucketName,
        key: event.requestParameters?.key,
        fileSizeBytes: event.additionalEventData?.bytesTransferredIn,
        eventTime: event.eventTime,
        sourceIp: event.sourceIPAddress,
        success: !event.errorCode,
        errorCode: event.errorCode,
      };
    });
  }
}
