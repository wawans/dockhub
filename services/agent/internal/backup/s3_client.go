package backup

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
)

// S3TargetConfig holds ephemeral S3 credentials passed in memory (never persisted on worker disk).
type S3TargetConfig struct {
	EndpointURL string
	Region      string
	Bucket      string
	ObjectKey   string
	PathStyle   bool
	AccessKey   string
	SecretKey   string
}

func newS3Client(cfg S3TargetConfig) *s3.Client {
	region := strings.TrimSpace(cfg.Region)
	if region == "" {
		region = "us-east-1"
	}

	awsCfg := aws.Config{
		Region:      region,
		Credentials: credentials.NewStaticCredentialsProvider(cfg.AccessKey, cfg.SecretKey, ""),
	}

	return s3.NewFromConfig(awsCfg, func(o *s3.Options) {
		if ep := strings.TrimSpace(cfg.EndpointURL); ep != "" {
			o.BaseEndpoint = aws.String(ep)
		}
		o.UsePathStyle = cfg.PathStyle
		// AWS SDK Go v2 >= v1.73 enables CRC32 checksum trailers by default, which breaks
		// Cloudflare R2, Backblaze B2, OCI Object Storage, and MinIO on UploadPart/PutObject.
		o.RequestChecksumCalculation = aws.RequestChecksumCalculationWhenRequired
		o.ResponseChecksumValidation = aws.ResponseChecksumValidationWhenRequired
	})
}

// S3MultipartSink implements StreamUploadSink against any S3-compatible object store
// (AWS S3, Cloudflare R2, Backblaze B2, OCI, MinIO, RustFS) with atomic AbortMultipartUpload on failure.
type S3MultipartSink struct {
	client    *s3.Client
	bucket    string
	key       string
	uploadID  string
	buf       bytes.Buffer
	partNum   int32
	parts     []types.CompletedPart
	minPartSz int
}

// NewS3MultipartSink creates an S3 multipart upload session ready for streaming chunks.
func NewS3MultipartSink(ctx context.Context, cfg S3TargetConfig) (*S3MultipartSink, error) {
	client := newS3Client(cfg)

	createOut, err := client.CreateMultipartUpload(ctx, &s3.CreateMultipartUploadInput{
		Bucket: aws.String(cfg.Bucket),
		Key:    aws.String(cfg.ObjectKey),
	})
	if err != nil {
		return nil, fmt.Errorf("create multipart upload: %w", err)
	}

	return &S3MultipartSink{
		client:    client,
		bucket:    cfg.Bucket,
		key:       cfg.ObjectKey,
		uploadID:  aws.ToString(createOut.UploadId),
		minPartSz: 5 * 1024 * 1024, // S3 minimum part size (5 MiB)
	}, nil
}

// UploadChunk buffers incoming bytes and flushes 5 MiB parts to S3.
func (s *S3MultipartSink) UploadChunk(ctx context.Context, data []byte) error {
	_, _ = s.buf.Write(data)
	if s.buf.Len() < s.minPartSz {
		return nil
	}
	return s.flushPart(ctx)
}

// Complete flushes the final buffered part and commits the S3 multipart upload atomically.
func (s *S3MultipartSink) Complete(ctx context.Context, _ string) error {
	if s.buf.Len() > 0 || s.partNum == 0 {
		if err := s.flushPart(ctx); err != nil {
			return err
		}
	}
	_, err := s.client.CompleteMultipartUpload(ctx, &s3.CompleteMultipartUploadInput{
		Bucket:   aws.String(s.bucket),
		Key:      aws.String(s.key),
		UploadId: aws.String(s.uploadID),
		MultipartUpload: &types.CompletedMultipartUpload{
			Parts: s.parts,
		},
	})
	return err
}

// Abort immediately cancels an incomplete multipart upload so zero orphan/corrupt artifacts remain.
func (s *S3MultipartSink) Abort(ctx context.Context) error {
	if s.uploadID == "" {
		return nil
	}
	_, err := s.client.AbortMultipartUpload(ctx, &s3.AbortMultipartUploadInput{
		Bucket:   aws.String(s.bucket),
		Key:      aws.String(s.key),
		UploadId: aws.String(s.uploadID),
	})
	return err
}

func (s *S3MultipartSink) flushPart(ctx context.Context) error {
	s.partNum++
	payload := append([]byte(nil), s.buf.Bytes()...)
	s.buf.Reset()

	out, err := s.client.UploadPart(ctx, &s3.UploadPartInput{
		Bucket:     aws.String(s.bucket),
		Key:        aws.String(s.key),
		UploadId:   aws.String(s.uploadID),
		PartNumber: aws.Int32(s.partNum),
		Body:       bytes.NewReader(payload),
	})
	if err != nil {
		return fmt.Errorf("upload part %d: %w", s.partNum, err)
	}
	s.parts = append(s.parts, types.CompletedPart{
		ETag:       out.ETag,
		PartNumber: aws.Int32(s.partNum),
	})
	return nil
}

// DownloadObject opens a direct S3 GetObject stream for zero-temp-file restores.
func DownloadObject(ctx context.Context, cfg S3TargetConfig) (io.ReadCloser, error) {
	client := newS3Client(cfg)

	out, err := client.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(cfg.Bucket),
		Key:    aws.String(cfg.ObjectKey),
	})
	if err != nil {
		return nil, fmt.Errorf("get s3 object: %w", err)
	}

	return out.Body, nil
}

// DeleteObject deletes a single backup object from S3 (used by snapshot delete and post-success GFS pruning).
func DeleteObject(ctx context.Context, cfg S3TargetConfig) error {
	client := newS3Client(cfg)
	_, err := client.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(cfg.Bucket),
		Key:    aws.String(cfg.ObjectKey),
	})
	if err != nil {
		return fmt.Errorf("delete s3 object: %w", err)
	}
	return nil
}
