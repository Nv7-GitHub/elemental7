/** Browser-safe replacement for Node's url.resolve(), including relative bases like "/themes/x/elemental.json". */
export function resolve(base: string, relative: string): string {
  if (!relative) return relative;
  try {
    const absoluteBase = new URL(base, typeof location !== 'undefined' ? location.href : undefined).href;
    return new URL(relative, absoluteBase).href;
  } catch (error) {
    return relative;
  }
}
