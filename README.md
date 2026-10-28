## CloudWatch

### Scenario: Log S3 uploads with Lambda

Log every file uploaded to S3 by using a Lambda function. The function writes the logs to CloudWatch, and NestJS reads them back through an endpoint.

#### Architecture

```
NestJS  (POST /s3/upload)
   │
   │ PutObjectCommand
   ▼
S3 Bucket
   │
   │ ObjectCreated event
   ▼
AWS Lambda  (s3-upload-logger)
   │
   │ console.log(...)
   ▼
CloudWatch Logs  (/aws/lambda/s3-upload-logger)
   │
   │ Logs Insights query
   ▼
NestJS  (GET /cloudwatch/upload-logs)
```

NestJS never calls the Lambda directly. S3 invokes it automatically each time a new object is created.

#### 1. Upload a file from NestJS

`POST /s3/upload?bucket=<bucket-name>`, with the file sent as `multipart/form-data` in a field named `file`.

- Endpoint: [s3.controller.ts](src/s3/s3.controller.ts#L53)
- Implementation: `putToBucket()` in [s3.service.ts](src/s3/s3.service.ts#L171)

The file is stored as `<timestamp>-<original-name>` and the endpoint returns `my-bucket/1728291234567-photo.jpg`.

#### 2. Create the Lambda function

1. Go to **Lambda → Create function → Author from scratch**.
2. Function name: `s3-upload-logger` (or any name you like).
3. Runtime: **Node.js 22.x** (or the latest supported Node.js runtime).
4. Permissions: keep the default execution role. It can already write logs to CloudWatch.
5. Click **Create function**, put the following code in `index.mjs`, then click **Deploy**:

```js
import { S3Client, HeadObjectCommand } from '@aws-sdk/client-s3';

const s3 = new S3Client({});

export const handler = async (event) => {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    // S3 URL-encodes the key in the event (spaces become "+")
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));

    // The event doesn't include the content type, so read it from the object
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));

    // Log as JSON so CloudWatch Logs Insights can query each field
    console.log(JSON.stringify({
      event: 'S3_UPLOAD',
      bucket,
      key,
      fileSize: record.s3.object.size,
      fileType: head.ContentType,
      uploadedAt: record.eventTime,
    }));
  }
};
```

> The field names (`event`, `bucket`, `key`, `fileSize`, `fileType`, `uploadedAt`) must match the query in [cloudwatch.service.ts](src/cloudwatch/cloudwatch.service.ts). Log the object with `JSON.stringify`. If you pass the object to `console.log` directly, Logs Insights can't read its fields.

#### 3. Connect S3 to the Lambda

Use **one** of these two methods. Both create the same S3 event notification, and both give S3 permission to invoke the Lambda automatically.

**Method 1: from S3**
1. Go to **S3 → your bucket → Properties → Event notifications → Create event notification**.
2. Event name: `file-uploaded` (or any name you like).
3. Event types: **All object create events**.
4. Destination: **Lambda function** → `s3-upload-logger`.

**Method 2: from Lambda**
1. Go to **Lambda → s3-upload-logger → Add trigger**.
2. Source: **S3**. Pick your bucket and choose **All object create events**.
3. (Optional) Add a prefix or suffix filter, for example `.pdf`.
4. Click **Add**.

#### 4. View the logs in the AWS Console

Open the log group using either path:
- **Lambda → s3-upload-logger → Monitor → View CloudWatch logs**
- **CloudWatch → Logs → Log groups → `/aws/lambda/s3-upload-logger`**

Open the latest log stream. Each Lambda run appears as a group of lines between `START RequestId` and `END RequestId`. The upload log is the `INFO` line in the middle:

```
2026-10-28T18:08:29.766Z
START RequestId: 892d31ce-2535-4c3d-8e13-8064b684a2af Version: $LATEST
2026-10-28T18:08:30.608Z
2026-10-28T18:08:30.608Z 892d31ce-2535-4c3d-8e13-8064b684a2af INFO {"event":"S3_UPLOAD","bucket":"test-bucket-20250502","key":"1793210907994-Ground Floor Exit 1.jpeg","fileSize":92549,"fileType":"image/jpeg","uploadedAt":"2026-10-28T18:08:28.423Z"}
2026-10-28T18:08:30.648Z
END RequestId: 892d31ce-2535-4c3d-8e13-8064b684a2af
```

#### 5. View the logs through NestJS

`GET /cloudwatch/upload-logs`

- Endpoint: [cloudwatch.controller.ts](src/cloudwatch/cloudwatch.controller.ts#L9)
- Implementation: `getS3UploadLogs()` in [cloudwatch.service.ts](src/cloudwatch/cloudwatch.service.ts#L17)

This endpoint runs a CloudWatch Logs Insights query against the log group. It returns up to 100 uploads from the last 24 hours, newest first:

```json
[
  {
    "event": "S3_UPLOAD",
    "bucket": "test-bucket-20250502",
    "key": "1793210907994-Ground Floor Exit 1.jpeg",
    "fileSize_bytes": 92549,
    "fileType": "image/jpeg",
    "uploadedAt": "2026-10-28T18:08:28.423Z"
  }
]
```

> A new log can take a few seconds to appear in the query results.

Required environment variables:

```env
AWS_REGION=<your-aws-region>
CLOUDWATCH_S3_UPLOAD_LOG_GROUP=<your-lambda-log-group>
```

#### 6. IAM permissions

The IAM user that NestJS uses (`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) needs a policy with the following permissions:

| Service         | Actions                                        | Resource                                                                                     |
| --------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------- |
| S3              | `s3:PutObject`, `s3:GetObject`                 | `arn:aws:s3:::YOUR_BUCKET_NAME/*`                                                            |
| CloudWatch Logs | `logs:StartQuery`                              | `arn:aws:logs:eu-north-1:YOUR_ACCOUNT_ID:log-group:/aws/lambda/s3-upload-logger:*`           |
| CloudWatch Logs | `logs:GetQueryResults`                         | `*` (this action doesn't support resource-level permissions)                                 |

**Lambda execution role**
- Writing to CloudWatch Logs: already included in the default role.
- `s3:GetObject` on `arn:aws:s3:::YOUR_BUCKET_NAME/*`: add this yourself. The `HeadObject` call needs it to read the file type.
- Permission for S3 to invoke the Lambda: added automatically in step 3.

To check what the function can access, go to **Lambda → s3-upload-logger → Configuration → Permissions → Resource summary**.
