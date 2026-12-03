// What the account screens say as someone types or reads. Pure, so it can be tested without a page.
import { RESERVED_USERNAMES, USERNAME } from '../../src/host';

export const USERNAME_RULE = '2 to 16 lowercase letters and digits, starting with a letter.';

/** What is wrong with a username as typed so far, or '' when nothing is, or nothing is typed. The server decides; whether a name is taken only it knows. */
export function usernameProblem(name: string) {
  if (!name || (USERNAME.test(name) && !RESERVED_USERNAMES.has(name))) return '';
  if (/[A-Z]/.test(name)) return 'Use lowercase letters only.';
  if (/[^a-z0-9]/.test(name)) return 'Use only letters and digits.';
  if (!/^[a-z]/.test(name)) return 'Start with a letter.';
  if (name.length < 2) return 'Use at least 2 characters.';
  if (name.length > 16) return 'Use at most 16 characters.';
  return 'That name is reserved.';
}

/** A recovery code in groups of four, however it arrived spaced, so it can be read and copied down. */
export const codeGroups = (code: string) => code.replace(/[^a-z0-9]/gi, '').match(/.{1,4}/g) ?? [];
