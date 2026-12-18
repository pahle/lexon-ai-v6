export function readContainerImages(
  path: string,
): Readonly<
  Record<
    | 'node'
    | 'debian'
    | 'postgres'
    | 'valkey'
    | 'seaweedfs'
    | 'mailpit'
    | 'caddy'
    | 'k6'
    | 'clamav'
    | 'otelCollector'
    | 'sentryRelay'
    | 'rclone'
    | 'buildkit',
    string
  >
>;
