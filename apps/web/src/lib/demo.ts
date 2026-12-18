/** The one line the demo notices share: what happens to an upload.
 *
 * The hours come from the API (`upload_retention_hours`), which reads the same
 * setting the retention sweep uses, so the promise in the product and the
 * deletion in the service cannot drift apart. */
export function retentionCopy(hours: number | undefined): string {
  const window = hours && hours > 0 ? hours : 24;
  return `Plain text only, and anything uploaded is erased automatically after ${window} hours.`;
}
