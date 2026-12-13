export function paymentOrigin() {
  const value = process.env.LNURL_PAY_URL?.trim();
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return url.origin;
}
