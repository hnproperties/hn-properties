import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { ABROAD_HINT, readPhone } from './phone-rules';

/**
 * The number as we keep it: ten digits for India, "+971501234567" for anywhere else.
 * Numbers abroad are checked against that country's own numbering plan.
 */
export function cleanPhone(raw: string): { phone: string } | { problem: string } {
  const read = readPhone(raw);
  if ('problem' in read) return read;
  if ('india' in read) return { phone: read.india };
  const parsed = parsePhoneNumberFromString(read.abroad);
  if (!parsed?.isValid()) return { problem: `That number does not exist in the country it starts with. ${ABROAD_HINT}` };
  return { phone: parsed.number };
}

/** Older records were saved however they were typed. Used to find the same person again. */
export function phoneSpellings(phone: string): string[] {
  if (phone.startsWith('+')) return [phone, phone.slice(1)];
  return [phone, `+91${phone}`, `91${phone}`, `0${phone}`, `+91 ${phone}`, `${phone.slice(0, 5)} ${phone.slice(5)}`, `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`];
}
