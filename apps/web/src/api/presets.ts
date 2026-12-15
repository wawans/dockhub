import type { S3PresetId, SmtpPresetId } from '@/api/types';
import type { ProviderPresetOption } from '@/components/patterns/ProviderPresetPicker';

export const S3_PRESETS: ProviderPresetOption<S3PresetId>[] = [
  { id: 'r2', name: 'Cloudflare R2', hint: 'r2.cloudflarestorage.com' },
  { id: 'b2', name: 'Backblaze B2', hint: 's3.<region>.backblazeb2.com' },
  { id: 'oci', name: 'Oracle Cloud', hint: 'compat.objectstorage.<region>' },
  { id: 'aws', name: 'AWS S3', hint: 's3.<region>.amazonaws.com' },
  { id: 'minio', name: 'MinIO', hint: 'Self-hosted S3 endpoint' },
  { id: 'custom', name: 'Custom S3', hint: 'Any S3-compatible endpoint' },
];

export const S3_PRESET_DEFAULTS: Record<
  S3PresetId,
  { endpoint: string; region: string; pathStyle: boolean; bucket: string; prefix: string }
> = {
  r2: {
    endpoint: 'https://<account_id>.r2.cloudflarestorage.com',
    region: 'auto',
    pathStyle: false,
    bucket: 'dockhub-backups',
    prefix: 'prod/',
  },
  b2: {
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    region: 'us-west-004',
    pathStyle: false,
    bucket: 'dockhub-backups',
    prefix: 'prod/',
  },
  oci: {
    endpoint: 'https://<namespace>.compat.objectstorage.ap-singapore-1.oraclecloud.com',
    region: 'ap-singapore-1',
    pathStyle: true,
    bucket: 'dockhub-backups',
    prefix: 'prod/',
  },
  aws: {
    endpoint: 'https://s3.ap-southeast-3.amazonaws.com',
    region: 'ap-southeast-3',
    pathStyle: false,
    bucket: 'dockhub-backups',
    prefix: 'prod/',
  },
  minio: {
    endpoint: 'http://100.64.0.9:9000',
    region: 'us-east-1',
    pathStyle: true,
    bucket: 'dockhub-backups',
    prefix: 'local/',
  },
  custom: {
    endpoint: '',
    region: 'us-east-1',
    pathStyle: true,
    bucket: '',
    prefix: '',
  },
};

export const SMTP_PRESETS: ProviderPresetOption<SmtpPresetId>[] = [
  { id: 'resend', name: 'Resend', hint: 'smtp.resend.com' },
  { id: 'gmail', name: 'Gmail', hint: 'smtp.gmail.com' },
  { id: 'brevo', name: 'Brevo', hint: 'smtp-relay.brevo.com' },
  { id: 'mailgun', name: 'Mailgun', hint: 'smtp.mailgun.org' },
  { id: 'postmark', name: 'Postmark', hint: 'smtp.postmarkapp.com' },
  { id: 'custom', name: 'Custom SMTP', hint: 'Manual SMTP server' },
];

export const SMTP_PRESET_DEFAULTS: Record<
  SmtpPresetId,
  { host: string; port: string; encryption: 'ssl' | 'tls' | 'none'; username: string }
> = {
  resend: { host: 'smtp.resend.com', port: '465', encryption: 'ssl', username: 'resend' },
  gmail: { host: 'smtp.gmail.com', port: '587', encryption: 'tls', username: 'you@gmail.com' },
  brevo: { host: 'smtp-relay.brevo.com', port: '587', encryption: 'tls', username: '' },
  mailgun: {
    host: 'smtp.mailgun.org',
    port: '587',
    encryption: 'tls',
    username: 'postmaster@mg.domain.com',
  },
  postmark: { host: 'smtp.postmarkapp.com', port: '587', encryption: 'tls', username: '' },
  custom: { host: '', port: '587', encryption: 'tls', username: '' },
};
