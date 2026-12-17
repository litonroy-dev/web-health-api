export const VERIFICATION_METHODS = ["dns", "meta", "file"] as const;
export type VerificationMethod = (typeof VERIFICATION_METHODS)[number];
export const VERIFICATION_FILE_PATH = "/.well-known/webhealth-verification.txt";
export const VERIFICATION_DNS_PREFIX = "_webhealth-verify";
export const VERIFICATION_META_NAME = "webhealth-verification";
