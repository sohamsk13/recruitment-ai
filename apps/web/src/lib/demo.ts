/** The one line the demo notices share: what happens to an upload.
 *
 * The hours come from the API (`upload_retention_hours`), which reads the same
 * setting the retention sweep uses, so the promise in the product and the
 * deletion in the service cannot drift apart. */
export function retentionCopy(hours: number | null | undefined): string {
  // Null means this organisation keeps what it uploads, so the notice must not
  // promise a deletion that will not happen. The demo organisation has a window.
  if (hours === null) return "Plain text only.";
  const window = hours && hours > 0 ? hours : 24;
  return `Plain text only, and anything uploaded is erased automatically after ${window} hours.`;
}
