/** Browser-safe replacement for Node's url.resolve(). */
export function resolve(base: string, relative: string): string {
  if (!relative) return relative;
  try {
    return new URL(relative, base).href;
  } catch (error) {
    try {
      return new URL(relative, location.href).href;
    } catch (error2) {
      return relative;
    }
  }
}
