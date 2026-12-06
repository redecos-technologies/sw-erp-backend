/**
 * External GST verification provider boundary for future paid API integration.
 *
 * Future lookup flow:
 *   1. Search tenant internal `gst_cache`.
 *   2. If found, return cached details.
 *   3. If not found, call `ExternalGstProvider.lookupByGstin(gstin)`.
 *   4. Persist verified result into the appropriate registry.
 *   5. Return verified details to client.
 *
 * In the current phase, no paid external provider is integrated or called.
 */
export interface ExternalGstProviderRecord {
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
}

export interface ExternalGstProvider {
  readonly providerName: string;
  lookupByGstin(gstin: string): Promise<ExternalGstProviderRecord | null>;
}

export class DisabledExternalGstProvider implements ExternalGstProvider {
  public readonly providerName = 'DISABLED';

  public async lookupByGstin(_gstin: string): Promise<ExternalGstProviderRecord | null> {
    return null;
  }
}

export const defaultExternalGstProvider: ExternalGstProvider = new DisabledExternalGstProvider();
