import { AppError, BadRequestError } from '../../shared/errors/index.js';
import { uuidSchema } from '../../shared/schemas/index.js';

export const ATTACHMENT_STORAGE_PROVIDERS = ['S3_COMPATIBLE'] as const;
export type AttachmentStorageProvider = (typeof ATTACHMENT_STORAGE_PROVIDERS)[number];

export interface PresignedUploadRequest {
  bucket: string;
  key: string;
  contentType: string;
  contentLengthBytes: number;
  expiresInSeconds?: number;
}

export interface PresignedUploadResult {
  provider: AttachmentStorageProvider;
  bucket: string;
  key: string;
  uploadUrl: string;
  expiresAt: Date;
  requiredHeaders: Record<string, string>;
}

export interface PresignedDownloadRequest {
  bucket: string;
  key: string;
  downloadFileName?: string;
  expiresInSeconds?: number;
}

export interface PresignedDownloadResult {
  provider: AttachmentStorageProvider;
  bucket: string;
  key: string;
  downloadUrl: string;
  expiresAt: Date;
}

export interface StoredObjectMetadata {
  bucket: string;
  key: string;
  contentType: string | null;
  contentLengthBytes: number;
  etag: string | null;
}

/**
 * Provider-agnostic object storage contract for production operation attachments.
 * Implementations must target S3-compatible object storage (S3 / R2 / MinIO),
 * never the application server's local filesystem.
 */
export interface ObjectStorageProvider {
  readonly providerName: AttachmentStorageProvider;
  createPresignedUploadUrl(input: PresignedUploadRequest): Promise<PresignedUploadResult>;
  createPresignedDownloadUrl(input: PresignedDownloadRequest): Promise<PresignedDownloadResult>;
  headObject(bucket: string, key: string): Promise<StoredObjectMetadata | null>;
  deleteObject(bucket: string, key: string): Promise<void>;
}

const SAFE_FILENAME_CHARS_REGEX = /[^a-zA-Z0-9._-]/g;

/**
 * Sanitizes an uploaded filename and builds a strict tenant-prefixed object key:
 * `<companyId>/<scope>/<ownerId>/<attachmentId>-<sanitizedFileName>`.
 */
export function buildTenantObjectStorageKey(params: {
  companyId: string;
  scope: 'production-operations';
  ownerId: string;
  attachmentId: string;
  fileName: string;
}): string {
  const companyCheck = uuidSchema.safeParse(params.companyId);
  const ownerCheck = uuidSchema.safeParse(params.ownerId);
  const attachmentCheck = uuidSchema.safeParse(params.attachmentId);

  if (!companyCheck.success || !ownerCheck.success || !attachmentCheck.success) {
    throw new BadRequestError('Invalid UUID component for tenant object storage key.');
  }

  const baseName = params.fileName.split(/[\\/]/).pop()?.trim() ?? '';
  const sanitized = baseName.replace(SAFE_FILENAME_CHARS_REGEX, '_').replace(/^\.+/, '');
  const finalName = sanitized.length > 0 ? sanitized.slice(0, 120) : 'attachment.bin';

  return `${companyCheck.data}/${params.scope}/${ownerCheck.data}/${attachmentCheck.data}-${finalName}`;
}

export class StorageProviderNotConfiguredError extends AppError {
  constructor(operation: string) {
    super(
      `Object storage adapter is not configured for ${operation}. Configure an S3-compatible storage provider before enabling binary uploads/downloads.`,
      503,
    );
  }
}

/**
 * Fail-closed placeholder adapter used until an S3-compatible SDK client
 * (AWS S3 / Cloudflare R2 / MinIO) is configured in Phase 2+.
 */
export class UnconfiguredObjectStorageProvider implements ObjectStorageProvider {
  public readonly providerName: AttachmentStorageProvider = 'S3_COMPATIBLE';

  public async createPresignedUploadUrl(): Promise<PresignedUploadResult> {
    throw new StorageProviderNotConfiguredError('presigned upload');
  }

  public async createPresignedDownloadUrl(): Promise<PresignedDownloadResult> {
    throw new StorageProviderNotConfiguredError('presigned download');
  }

  public async headObject(): Promise<StoredObjectMetadata | null> {
    throw new StorageProviderNotConfiguredError('object verification');
  }

  public async deleteObject(): Promise<void> {
    throw new StorageProviderNotConfiguredError('object deletion');
  }
}

let activeObjectStorageProvider: ObjectStorageProvider = new UnconfiguredObjectStorageProvider();

export function getObjectStorageProvider(): ObjectStorageProvider {
  return activeObjectStorageProvider;
}

export function setObjectStorageProvider(provider: ObjectStorageProvider): void {
  activeObjectStorageProvider = provider;
}
