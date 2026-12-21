import { Controller, Get } from '@nestjs/common';
import { CloudwatchService } from './cloudwatch.service';

@Controller('cloudwatch')
export class CloudwatchController {
  constructor(private readonly cloudwatchService: CloudwatchService) {}


  @Get('upload-logs')
  async getUploadLogs() {
    return this.cloudwatchService.getS3UploadLogs();
  }
}
