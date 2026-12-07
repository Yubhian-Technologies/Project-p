/**
 * Turns a report-generation failure into a message that says what to do.
 * The usual cause is not the report itself: the PDF/Word builder is loaded on
 * demand, and a tab left open across an app update asks for a file that no
 * longer exists. Photos the browser can't decode (e.g. iPhone HEIC) are the
 * other common one.
 */
export function describeReportError(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : String(err);
  if (/dynamically imported module|importing a module script|loading chunk|loading css chunk|unable to preload/i.test(message)) {
    return "The app was updated while this page was open. Please refresh the page (Ctrl+F5, or pull down on a phone) and try again.";
  }
  if (/photo|image|bitmap|jpeg|png|decode/i.test(message)) {
    return "One of the photos could not be read. Remove it or use a JPG or PNG photo, then try again.";
  }
  if (/failed to fetch|networkerror|load failed|logo/i.test(message)) {
    return "Could not load the report files. Check your internet connection and try again.";
  }
  return fallback;
}
