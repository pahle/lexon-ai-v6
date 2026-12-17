export type DeviceKind = 'desktop' | 'mobile' | 'tablet' | 'unknown';
export interface DeviceDescription {
    /** "Chrome on macOS"; "Unknown device" when nothing is recognised. */
    name: string;
    kind: DeviceKind;
}
/** Names the browser and system in a stored user agent. Pure, no raw value is returned. */
export declare function describeDevice(userAgent: string | null | undefined): DeviceDescription;
