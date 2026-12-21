import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { S3Module } from './s3/s3.module';
import { ConfigModule } from '@nestjs/config';
import { CloudwatchModule } from './cloudwatch/cloudwatch.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    S3Module,
    CloudwatchModule
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule { }
