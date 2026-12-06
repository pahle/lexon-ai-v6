export function readContainerImages(
  path: string,
): Readonly<
  Record<
    | 'node'
    | 'postgres'
    | 'valkey'
    | 'seaweedfs'
    | 'mailpit'
    | 'caddy'
    | 'k6'
    | 'clamav',
    string
  >
>;
