// What differs between two versions of an app, from their manifests and R2. No git: the same with Artifacts off.
import { createTwoFilesPatch, FILE_HEADERS_ONLY } from 'diff';
import { CoreError, LIMITS, type DiffCore, type FileChange, type FileEntry } from '../contract';
import { apps, filesOf } from './apps';
import { blobs } from './blobs';

/**
 * How far the line comparison looks before it gives up on one changed file. Two files with nothing in common cost the
 * square of this, and time does not pass inside a Worker while it computes, so a clock could not stop it. A file that
 * is only added or only removed has nothing to compare, and is never cut short by this.
 */
const MAX_EDITS = 4000;

const side = (f: FileEntry | undefined) => (f ? { blob: f.blob, size: f.size, content_type: f.content_type } : null);

/** A file's text, or null when it is not UTF-8 text (or holds a NUL, as binaries that happen to decode do). */
async function text(env: Env, f: FileEntry | undefined) {
  if (!f) return '';
  const body = await blobs.get(env, f.blob);
  if (!body) return null;
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(await new Response(body).arrayBuffer());
    return decoded.includes('\0') ? null : decoded;
  } catch {
    return null;
  }
}

export const versionDiff: DiffCore['versionDiff'] = async (env, actor, appId, q) => {
  if (actor.type !== 'session' && actor.type !== 'agent') throw new CoreError(403, 'forbidden', 'Only the owner or an agent can compare versions');
  const app = await apps.get(env, actor, appId);
  const known = (version: number) => {
    const found = Number.isInteger(version) ? app.versions.find((v) => v.version === version) : undefined;
    if (!found) throw new CoreError(404, 'not_found', `This app has no version ${version}`);
    return { version: found.version, commit: found.commit };
  };
  const to = known(q.to);
  const base = q.from === undefined ? app.live_version : q.from;
  const from = base === null ? null : known(base);

  const [before, after] = await Promise.all([from ? filesOf(env, app.id, from.version) : [], filesOf(env, app.id, to.version)]);
  const was = new Map(before.map((f) => [f.path, f]));
  const now = new Map(after.map((f) => [f.path, f]));
  const paths = [...new Set([...was.keys(), ...now.keys()])].sort();

  const files: FileChange[] = [];
  let unchanged = 0;
  let bytes = 0;
  let read = 0;
  let cut = false;
  for (const path of paths) {
    const [a, b] = [was.get(path), now.get(path)];
    if (a && b && a.blob === b.blob) {
      unchanged++;
      continue;
    }
    let patch: string | null = null;
    if ((a?.size ?? 0) <= LIMITS.diff_file_bytes && (b?.size ?? 0) <= LIMITS.diff_file_bytes) {
      if (cut || read >= LIMITS.diff_files) {
        cut = true;
      } else {
        read++;
        const [old, fresh] = await Promise.all([text(env, a), text(env, b)]);
        const made = old === null || fresh === null ? undefined : createTwoFilesPatch(path, path, old, fresh, undefined, undefined, { context: 3, headerOptions: FILE_HEADERS_ONLY, ...(a && b && { maxEditLength: MAX_EDITS }) });
        if (made !== undefined) {
          if (bytes + made.length > LIMITS.diff_bytes) cut = true;
          else {
            patch = made;
            bytes += made.length;
          }
        }
      }
    }
    files.push({ path, change: !a ? 'added' : !b ? 'removed' : 'changed', before: side(a), after: side(b), patch });
  }
  return { from, to, files, unchanged, cut };
};
