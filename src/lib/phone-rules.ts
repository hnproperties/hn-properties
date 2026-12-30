/**
 * What counts as a phone number a customer may give us. Kept free of any library, so
 * the forms can use it in the browser; lib/phone adds the per-country check on the server.
 */

export const INDIA_PROBLEM = 'Enter a correct mobile number. Indian numbers have 10 digits and start with 6, 7, 8 or 9.';
export const ABROAD_HINT = 'For a number outside India, start with + and the country code, for example +971 50 123 4567.';

export type Typed = { india: string } | { abroad: string } | { problem: string };

/** "098930 12345", "+91 98930-12345" and "9893012345" are all the same Indian number. */
export function readPhone(raw: string): Typed {
  const text = raw.trim();
  if (!/^\+?[\d\s().-]+$/.test(text)) return { problem: 'A phone number can only have digits, spaces and a + at the start.' };
  let digits = text.replace(/\D/g, '');
  let abroad = text.startsWith('+');
  if (!abroad && digits.startsWith('00')) {
    abroad = true;
    digits = digits.slice(2);
  }
  if (abroad && !digits.startsWith('91')) {
    return digits.length >= 7 && digits.length <= 15 ? { abroad: `+${digits}` } : { problem: `That number is not complete. ${ABROAD_HINT}` };
  }
  if (/^0761[2-7]\d{6}$/.test(digits)) return { problem: 'That is a landline. Please give a mobile number, so we can reach you on it.' };
  if (abroad) digits = digits.slice(2).replace(/^0/, '');
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);

  // 9999999999 and the like are what people type to get past a form.
  if (/^[6-9]\d{9}$/.test(digits) && !/^(\d)\1{9}$/.test(digits)) return { india: digits };
  return { problem: !abroad && digits.length > 10 ? `${INDIA_PROBLEM} ${ABROAD_HINT}` : INDIA_PROBLEM };
}

export function phoneProblem(raw: string): string | null {
  const read = readPhone(raw);
  return 'problem' in read ? read.problem : null;
}
