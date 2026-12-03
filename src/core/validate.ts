// Record validation against a kind's JSON Schema. Self-contained: imports only the contract.
import { Validator } from '@cfworker/json-schema';
import { CoreError, type KindDef } from '../contract';

/**
 * Throws 422 `invalid` unless `data` satisfies `kind.schema`. Strict: unknown
 * top-level fields are rejected whatever the schema says about additionalProperties.
 */
export function validateRecord(kind: KindDef, data: unknown): void {
  const schema = kind.schema;
  const fail = (field: string, message: string) => {
    throw new CoreError(422, 'invalid', `${kind.name}: ${message}`, { field, schema });
  };
  if (typeof data !== 'object' || data === null || Array.isArray(data)) fail('', 'data must be a JSON object');
  let errors;
  try {
    ({ errors } = new Validator({ ...schema, additionalProperties: false } as never, '2020-12', false).validate(data));
  } catch (error) {
    // A schema the validator cannot apply (an unresolvable $ref, say) refuses the write rather than crashing it.
    return fail('', `the kind's schema cannot be applied: ${error instanceof Error ? error.message : error}`);
  }
  if (!errors.length) return;
  // The library lists the failing chain outermost first; the last entry names the field.
  const e = errors[errors.length - 1];
  const path = e.instanceLocation.replace(/^#\/?/, '').split('/').filter(Boolean).map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (e.keyword === 'required') path.push(/"(.*)"/.exec(e.error)?.[1] ?? '');
  const field = path.join('.');
  if (e.keyword === 'false' && path.length === 1) fail(field, `unknown field "${field}"; allowed: ${Object.keys((schema.properties as object) ?? {}).join(', ') || 'none'}`);
  fail(field, field ? `${field}: ${e.error}` : e.error);
}
