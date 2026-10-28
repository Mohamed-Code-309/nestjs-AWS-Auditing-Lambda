import { Module } from '@nestjs/common';
import { CloudwatchService } from './cloudwatch.service';
import { CloudwatchController } from './cloudwatch.controller';

@Module({
  controllers: [CloudwatchController],
  providers: [CloudwatchService],
})
export class CloudwatchModule {}
