import { Controller, DefaultValuePipe, Get, ParseIntPipe, Query } from '@nestjs/common';
import { CloudwatchService } from './cloudwatch.service';

@Controller('cloudwatch')
export class CloudwatchController {
  constructor(private readonly cloudwatchService: CloudwatchService) {}


  @Get('upload-logs')
  async getUploadLogs() {
    return this.cloudwatchService.getS3UploadLogs();
  }


  @Get('s3-audit-logs')
  async getS3AuditLogs() {
    return this.cloudwatchService.getS3AuditLogs();
  }
}
