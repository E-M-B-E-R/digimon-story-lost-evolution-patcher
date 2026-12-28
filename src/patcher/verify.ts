import patches from '../patches/patches.json';
import { toHex, type Bytes } from '../rom/bytes';

export const EXPECTED = patches.rom;

export async function sha1(data: Bytes): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Your browser only allows checking the ROM on a secure page. Open this site through https:// or localhost.');
  }
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-1', data)));
}

/** Undefined if this is the ROM the patches are made for, else an explanation for the user. */
export async function findProblem(data: Bytes): Promise<string | undefined> {
  if (data[0] === 0x50 && data[1] === 0x4b) return 'This is a ZIP file. Extract it and choose the .nds file inside.';
  const code = data.length >= 0x200 ? String.fromCharCode(...data.subarray(0x0c, 0x10)) : '';
  if (!/^[A-Z0-9]{4}$/.test(code)) return 'This is not a Nintendo DS ROM.';
  if (code !== EXPECTED.gameCode) {
    return `This is another game (game code ${code}). Digimon Story: Lost Evolution has the code ${EXPECTED.gameCode}.`;
  }
  const hash = await sha1(data);
  if (hash === EXPECTED.sha1) return undefined;
  return (
    'This is the right game, but not the version the patches are made for. It may be the Japanese original without the English ' +
    'patch, another version of the English patch, a trimmed ROM, or a ROM that was already modified. ' +
    `SHA-1 of your file: ${hash}. Needed: ${EXPECTED.sha1}.`
  );
}
