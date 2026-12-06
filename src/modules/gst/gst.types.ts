export const GST_SOURCES = {
  MANUAL: 'MANUAL',
  API: 'API',
} as const;

export type GstSource = (typeof GST_SOURCES)[keyof typeof GST_SOURCES];

export const GST_VERIFICATION_STATUS = {
  UNVERIFIED: 'UNVERIFIED',
  VERIFIED: 'VERIFIED',
} as const;

export type GstVerificationStatus =
  (typeof GST_VERIFICATION_STATUS)[keyof typeof GST_VERIFICATION_STATUS];

export interface GstCacheDto {
  id: string;
  companyId: string;
  gstin: string;
  legalName: string;
  tradeName: string | null;
  registeredAddress: string | null;
  city: string | null;
  district: string | null;
  state: string | null;
  stateCode: string | null;
  pincode: string | null;
  registrationStatus: string | null;
  source: GstSource;
  verificationStatus: GstVerificationStatus;
  lastVerifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface GstLookupResponseDto {
  found: boolean;
  normalizedGstin: string;
  message: string;
  record: GstCacheDto | null;
}
