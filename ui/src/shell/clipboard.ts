// Scope: Copy text to the device clipboard with graceful selection fallback when permission is denied.
// Excludes: Toast banners and button labels belong to the calling feature views.

export async function copyText(
  value: string,
  fallbackInput?: HTMLInputElement | null,
): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    fallbackInput?.select();
    return false;
  }
}
