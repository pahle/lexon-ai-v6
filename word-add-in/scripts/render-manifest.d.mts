export declare function renderManifest(
  template: string,
  values: Record<string, string>,
): string;
export declare function validateManifest(
  rendered: string,
  packageRoot: string,
): { errors: string[] };
