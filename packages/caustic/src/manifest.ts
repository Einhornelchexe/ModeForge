export type CausticBundleRole =
  | "source"
  | "observation"
  | "group"
  | "fit"
  | "ensemble"
  | "project"
  | "thumbnail"
  | "train";

export type CausticBundleFileEntry = {
  path: string;
  bytes: number;
  sha256: string;
  crc32: number;
  role: CausticBundleRole;
};

/** Bundle manifest stored as manifest.json inside the ZIP archive. */
export type CausticBundleManifest = {
  version: string;
  files: CausticBundleFileEntry[];
};

/** Pinned bundle defaults (named options; later stages may raise these ceilings on the same engine). */
export const BUNDLE_MANIFEST_VERSION = "1";
export const BUNDLE_MAX_ENTRIES_DEFAULT = 2048;
export const BUNDLE_MAX_SOURCE_BYTES_DEFAULT = 128 * 1024 * 1024;
export const BUNDLE_MAX_METADATA_BYTES_DEFAULT = 32 * 1024 * 1024;
export const BUNDLE_MAX_EXPANSION_BYTES_DEFAULT = 2 * 1024 * 1024 * 1024;
export const BUNDLE_MAX_COMPRESSION_RATIO_DEFAULT = 100;
export const BUNDLE_BLOB_FALLBACK_BYTES_DEFAULT = 512 * 1024 * 1024;

export type CausticBundleLimits = {
  maxEntries?: number;
  maxSourceBytes?: number;
  maxMetadataBytes?: number;
  maxExpansionBytes?: number;
  maxCompressionRatio?: number;
  blobFallbackBytes?: number;
  manifestVersion?: string;
};

export function resolveBundleLimits(overrides: CausticBundleLimits = {}): Required<CausticBundleLimits> {
  return {
    maxEntries: overrides.maxEntries ?? BUNDLE_MAX_ENTRIES_DEFAULT,
    maxSourceBytes: overrides.maxSourceBytes ?? BUNDLE_MAX_SOURCE_BYTES_DEFAULT,
    maxMetadataBytes: overrides.maxMetadataBytes ?? BUNDLE_MAX_METADATA_BYTES_DEFAULT,
    maxExpansionBytes: overrides.maxExpansionBytes ?? BUNDLE_MAX_EXPANSION_BYTES_DEFAULT,
    maxCompressionRatio: overrides.maxCompressionRatio ?? BUNDLE_MAX_COMPRESSION_RATIO_DEFAULT,
    blobFallbackBytes: overrides.blobFallbackBytes ?? BUNDLE_BLOB_FALLBACK_BYTES_DEFAULT,
    manifestVersion: overrides.manifestVersion ?? BUNDLE_MANIFEST_VERSION,
  };
}

export const METADATA_ROLES = new Set<CausticBundleRole>(["observation", "group", "fit", "ensemble", "project", "thumbnail", "train"]);
