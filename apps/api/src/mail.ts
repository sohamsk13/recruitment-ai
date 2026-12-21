/** Delivering a password reset link.
 *
 * The API has no mail transport of its own, and a reset token that is printed to
 * a log or handed back in a response is not a reset flow, it is a leak. So the
 * flow requires a delivery endpoint: RESET_DELIVERY_URL receives a small JSON
 * body and is expected to send it (a provider's send API, or the operator's own
 * gateway). With nothing configured the request endpoint refuses rather than
 * silently swallowing the mail.
 */

export type ResetMessage = { to: string; subject: string; text: string };

export function resetDeliveryConfigured(): boolean {
  return Boolean(process.env.RESET_DELIVERY_URL);
}

export async function deliverReset(message: ResetMessage): Promise<void> {
  const url = process.env.RESET_DELIVERY_URL;
  if (!url) throw new Error("password reset delivery is not configured");
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(process.env.RESET_DELIVERY_TOKEN
        ? { authorization: `Bearer ${process.env.RESET_DELIVERY_TOKEN}` }
        : {}),
    },
    body: JSON.stringify(message),
  });
  if (!response.ok) {
    throw new Error(`reset delivery failed: ${response.status}`);
  }
}
