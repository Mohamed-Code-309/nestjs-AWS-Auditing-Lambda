### <a name="content">Table of contents:</a>
1. [CloudWatch](#cw)
1. [CloudTrail](#ct)
1. [AWS Lambda](#lamb)

## <a name="cw">CloudWatch</a>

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

- Endpoint: [s3.controller.ts](src/s3/s3.controller.ts#L54)
- Implementation: `putToBucket()` in [s3.service.ts](src/s3/s3.service.ts#L171)

The file is stored as `uploads/<timestamp>-<original-name>` and the endpoint returns `my-bucket/uploads/1728291234567-photo.jpg`.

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

[Table of contents :point_up:](#content)

--- 

## <a name="ct">CloudTrail</a>

### Scenario: Audit S3 uploads and deletions

Use CloudTrail to record who uploaded or deleted a file, when it happened, and which bucket and file were involved. NestJS then reads these events back through an endpoint.

The audited operations are:
- `PutObject`: when NestJS uploads a file to S3.
- `DeleteObject`: when NestJS deletes a file from S3.

> **CloudWatch vs CloudTrail:** CloudWatch Logs shows what your own code logged, like the Lambda in the previous scenario. CloudTrail is AWS's audit trail of API activity, so it records each call without any code from you.

#### Architecture

```
NestJS  (POST /s3/upload, DELETE /s3/file)
   │
   │ PutObjectCommand / DeleteObjectCommand
   ▼
S3 Bucket
   │
   │ S3 data event (recorded automatically)
   ▼
CloudTrail  (s3-audits trail)
   │
   ├──► S3 bucket  (log files, the trail's storage location)
   │
   ▼
CloudWatch Logs  (/aws/cloudtrail/s3-audits)
   │
   │ Logs Insights query
   ▼
NestJS  (GET /cloudwatch/s3-audit-logs)
```

#### 1. Upload or delete a file from NestJS

**Upload:** `POST /s3/upload?bucket=<bucket-name>`
- Endpoint: [s3.controller.ts](src/s3/s3.controller.ts#L54)
- Implementation: `putToBucket()` in [s3.service.ts](src/s3/s3.service.ts#L171)

**Delete:** `DELETE /s3/file?path=<bucket-name>/<file-key>`
- Endpoint: [s3.controller.ts](src/s3/s3.controller.ts#L30)
- Implementation: `deleteFile()` in [s3.service.ts](src/s3/s3.service.ts#L99)

#### 2. Create a CloudTrail trail

1. Go to **CloudTrail → Trails → Create trail**.
2. Fill in the settings:

| Setting                     | Value                                                     |
| --------------------------- | --------------------------------------------------------- |
| Trail name                  | `s3-audits` (or any name you like)                        |
| Storage location            | Create a new S3 bucket, or choose an existing one         |
| Log file SSE-KMS encryption | Disabled (for the demo)                                   |
| Log file validation         | Disabled (for the demo)                                   |
| CloudWatch Logs             | **Enabled**                                               |
| Log group                   | **New** → `/aws/cloudtrail/s3-audits`                     |
| IAM Role                    | **New** (for example `CloudTrail_CloudWatchLogs_Role`)    |

> Don't use the bucket you're auditing as the trail's storage location. CloudTrail would then log its own log-file writes as uploads.

The new IAM role lets CloudTrail create log streams and send events to CloudWatch Logs. You don't need to give these permissions to your NestJS IAM user.

#### 3. Enable S3 data events

CloudTrail has two kinds of events:

| Event type                          | Examples                                       |
| ----------------------------------- | ---------------------------------------------- |
| Management events (bucket level)    | `CreateBucket`, `DeleteBucket`, `PutBucketPolicy` |
| Data events (object level)          | `PutObject`, `DeleteObject`, `GetObject`       |

File uploads and deletions are **data events**, and they aren't recorded by default.

1. In **Events → Event type**, check **Data events**. You can keep or remove **Management events**.
2. Under **Data event**, set:
   - Resource type: **S3**
   - Log selector template: **Custom**
3. Add these **advanced event selectors** so the trail records only uploads and deletions in one bucket:

| Field           | Operator      | Value                                   |
| --------------- | ------------- | --------------------------------------- |
| `eventName`     | equals        | `PutObject`                             |
|                 | equals        | `DeleteObject`                          |
| `resources.ARN` | starts with   | `arn:aws:s3:::YOUR_BUCKET_NAME/`        |

The two `eventName` values are combined with OR, and the two fields are combined with AND. The trail records an event when it's a `PutObject` or `DeleteObject` **and** the file is in `YOUR_BUCKET_NAME`. Keep the trailing `/` in the ARN.

> Data events cost extra. Limiting the trail to one bucket and two event names keeps the cost low.

#### 4. View the events in the AWS Console

| Where                                                    | What you see                                                          |
| -------------------------------------------------------- | --------------------------------------------------------------------- |
| **CloudTrail → Event history**                           | Management events only. `PutObject` and `DeleteObject` **won't** appear here. |
| **CloudWatch → Logs → Log groups → `/aws/cloudtrail/s3-audits`** | Each data event as a JSON log entry.                           |
| **The trail's S3 bucket → `AWSLogs/<account-id>/CloudTrail/...`** | The same events, saved as compressed `.json.gz` files.       |

> CloudTrail doesn't deliver events right away. A new upload or delete usually takes about 5 minutes to appear, sometimes longer.

#### 5. View the events through NestJS

`GET /cloudwatch/s3-audit-logs`

- Endpoint: [cloudwatch.controller.ts](src/cloudwatch/cloudwatch.controller.ts#L15)
- Implementation: `getS3AuditLogs()` in [cloudwatch.service.ts](src/cloudwatch/cloudwatch.service.ts#L87)

This endpoint runs a CloudWatch Logs Insights query against `/aws/cloudtrail/s3-audits`. It returns up to 100 upload and delete events from the last 24 hours, newest first:

```json
[
  {
    "eventName": "DeleteObject",
    "username": "aws-user",
    "bucket": "test-bucket-20250502",
    "key": "1793653975988-Basement Exit 1.jpeg",
    "fileSizeBytes": 0,
    "eventTime": "2026-11-14T21:06:35Z",
    "sourceIp": "154.237.234.8",
    "success": true
  }
]
```

- `username` is the IAM user whose credentials made the call. Every request from NestJS uses the same IAM user, so this field doesn't show which of your app's users made the request.
- `fileSizeBytes` is filled in only for uploads. It's `0` for deletions.
- `success` is `false` when the request failed, and `errorCode` then explains why.

> Because of CloudTrail's delivery delay (step 4), a new event can take a few minutes to show up in this endpoint.

#### 6. IAM permissions

The IAM user that NestJS uses needs a policy with the following permissions:

| Service         | Actions                        | Resource                                                                                |
| --------------- | ------------------------------ | --------------------------------------------------------------------------------------- |
| S3              | `s3:PutObject`, `s3:DeleteObject` | `arn:aws:s3:::YOUR_BUCKET_NAME/*`                                                    |
| CloudWatch Logs | `logs:StartQuery`              | `arn:aws:logs:YOUR_REGION:YOUR_ACCOUNT_ID:log-group:/aws/cloudtrail/s3-audits:*`        |
| CloudWatch Logs | `logs:GetQueryResults`         | `*` (this action doesn't support resource-level permissions)                            |

The permission for CloudTrail to write to CloudWatch Logs comes from the role created in step 2.

[Table of contents :point_up:](#content)

--- 

## <a name="lamb">AWS Lambda</a>

### Scenario: Process S3 uploads with Lambda
 
Process every file uploaded to S3 in the background with a Lambda function. The function reads the file's metadata and saves it as a JSON file in the same bucket, and NestJS reads these files back through an endpoint.
 
> **This scenario vs the CloudWatch scenario:** both use an S3-triggered Lambda. The CloudWatch scenario's Lambda only writes logs. This Lambda produces a result (a JSON file per upload).
 
#### Architecture
 
```
NestJS  (POST /s3/upload)
   │
   │ PutObjectCommand  (key: uploads/<timestamp>-<name>)
   ▼
S3 Bucket  (uploads/)
   │
   │ ObjectCreated event, prefix uploads/  (asynchronous invocation)
   ▼
AWS Lambda  (upload-metadata-processor)
   │
   ├──► CloudWatch Logs  (/aws/lambda/upload-metadata-processor)
   │
   │ HeadObjectCommand + PutObjectCommand
   ▼
S3 Bucket  (processed/<file-name>.json)
   │
   │ ListObjectsV2Command + GetObjectCommand
   ▼
NestJS  (GET /s3/files)
```
 
S3 invokes the Lambda **asynchronously**. The upload request returns as soon as the file is saved, and the processing happens in the background. NestJS never calls the Lambda directly.
 
#### 1. Upload a file from NestJS
 
`POST /s3/upload?bucket=<bucket-name>`, with the file sent as `multipart/form-data` in a field named `file`.
 
- Endpoint: [s3.controller.ts](src/s3/s3.controller.ts#L54)
- Implementation: `putToBucket()` in [s3.service.ts](src/s3/s3.service.ts#L171)
 
The file is stored under the `uploads/` prefix as `uploads/<timestamp>-<original-name>`. The prefix is what triggers the Lambda in step 3.
 
#### 2. Create the Lambda function
 
1. Go to **Lambda → Create function → Author from scratch**.
2. Function name: `upload-metadata-processor` (or any name you like).
3. Runtime: **Node.js 22.x** (or the latest supported Node.js runtime).
4. Permissions: keep the default execution role. It can already write logs to CloudWatch. You add the S3 permissions in step 4.
5. Click **Create function**, put the following code in `index.mjs`, then click **Deploy**:
 
```js
import { S3Client, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
 
const s3 = new S3Client({});
 
export const handler = async (event) => {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    // S3 URL-encodes the key in the event (spaces become "+")
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
 
    if (!key.startsWith('uploads/')) continue;
 
    // If anything below throws, Lambda marks the run as failed and retries it
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    const fileName = key.substring('uploads/'.length);
 
    const result = {
      fileName,
      bucket,
      key,
      size: head.ContentLength,
      contentType: head.ContentType,
      uploadedAt: record.eventTime,
      processedAt: new Date().toISOString(),
      status: 'PROCESSED',
    };
 
    await s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: `processed/${fileName}.json`,
        Body: JSON.stringify(result, null, 2),
        ContentType: 'application/json',
      }),
    );
 
    console.log(`Processed ${key} (${head.ContentLength} bytes)`);
  }
};
```
 
6. Go to **Configuration → General configuration → Edit** and set **Timeout** to **30 sec**.
 
#### 3. Connect S3 to the Lambda
 
Follow the steps in [Connect S3 to the Lambda](#3-connect-s3-to-the-lambda) from the CloudWatch scenario, with these settings:
 
| Setting     | Value                                                  |
| ----------- | ------------------------------------------------------ |
| Function    | `upload-metadata-processor`                            |
| Event types | **All object create events**                           |
| Prefix      | `uploads/` (**required**)                              |
| Suffix      | Leave empty                                            |
 
> The prefix is required. The function writes its JSON files to the same bucket. Without the prefix, each JSON file would trigger the function again, in a loop.
 
> Use a different bucket from the CloudWatch scenario. Its trigger has no prefix, so it already covers `uploads/`, and S3 rejects two event notifications for the same event type with overlapping prefixes (`Configuration is ambiguously defined`).
 
#### 4. IAM permissions
 
The IAM user that NestJS uses needs a policy with the following permissions:
 
| Service | Actions          | Resource                                         |
| ------- | ---------------- | ------------------------------------------------ |
| S3      | `s3:PutObject`   | `arn:aws:s3:::YOUR_BUCKET_NAME/uploads/*`        |
| S3      | `s3:ListBucket`  | `arn:aws:s3:::YOUR_BUCKET_NAME`                  |
| S3      | `s3:GetObject`   | `arn:aws:s3:::YOUR_BUCKET_NAME/processed/*`      |
 
**Lambda execution role**
- Writing to CloudWatch Logs: already included in the default role.
- S3 access: add this yourself as an inline policy (**Configuration → Permissions → role name → Add permissions → Create inline policy**). Without it, every run fails with a `403` Access Denied error.
 
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::YOUR_BUCKET_NAME/uploads/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:PutObject",
      "Resource": "arn:aws:s3:::YOUR_BUCKET_NAME/processed/*"
    }
  ]
}
```
 
- Permission for S3 to invoke the Lambda: added automatically in step 3.
 
To check what the function can access, go to **Lambda → upload-metadata-processor → Configuration → Permissions → Resource summary**.
 
#### 5. View the results in the AWS Console
 
Upload a new file to test. Files uploaded before the trigger was added aren't processed.
 
| Where                                                                 | What you see                                              |
| --------------------------------------------------------------------- | --------------------------------------------------------- |
| **S3 → your bucket → `uploads/`**                                     | The original files uploaded by NestJS.                    |
| **S3 → your bucket → `processed/`**                                   | One `<file-name>.json` per upload, created by the Lambda. |
| **CloudWatch → Logs → Log groups → `/aws/lambda/upload-metadata-processor`** | A `Processed ...` line for each file.               |
| **Lambda → upload-metadata-processor → Monitor**                      | Invocations, duration, error count and success rate.      |
 
A successful run in the log stream looks like this:
 
```
START RequestId: 4b1e2c9a-7d3f-4e8b-a1c5-9f0d2e6b8a47 Version: $LATEST
2026-12-21T14:20:11.512Z 4b1e2c9a-7d3f-4e8b-a1c5-9f0d2e6b8a47 INFO Processed uploads/1797862811402-photo.jpg (92549 bytes)
END RequestId: 4b1e2c9a-7d3f-4e8b-a1c5-9f0d2e6b8a47
```
 
#### 6. View the results through NestJS
 
`GET /s3/files?bucket=<bucket-name>`
 
- Endpoint: [s3.controller.ts](src/s3/s3.controller.ts)
- Implementation: `listUploadedFiles()` in [s3.service.ts](src/s3/s3.service.ts)
 
This endpoint lists the files under `processed/` and returns the content of each JSON file, oldest upload first:
 
```json
[
  {
    "fileName": "1797862811402-photo.jpg",
    "bucket": "test-bucket-777889",
    "key": "uploads/1797862811402-photo.jpg",
    "size": 92549,
    "contentType": "image/jpeg",
    "uploadedAt": "2026-12-21T14:20:10.870Z",
    "processedAt": "2026-12-21T14:20:11.498Z",
    "status": "PROCESSED"
  }
]
```
 
> The JSON file is created a few seconds after the upload, so a file uploaded just now may not appear right away.

[Table of contents :point_up:](#content)
