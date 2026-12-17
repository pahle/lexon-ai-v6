/**
 * F19 add-in build version — compiled into the client and sent as
 * X-Lexon-Addin-Version on every machine-endpoint call (spec §4.10). The
 * server rejects clients below its configured minimum with the typed
 * addin_upgrade_required failure, and signals deprecation through response
 * headers so the task pane renders its upgrade banner.
 */
export const ADDIN_BUILD_VERSION = '0.1.0';
export const ADDIN_VERSION_HEADER = 'x-lexon-addin-version';
