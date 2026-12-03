import { z } from 'zod';
import { CoreError } from '../../contract';
import { records } from '../../core/records';
import { record, slug } from '../schemas';
import { CHANGES, READS, appOf, ok, tool } from '../tool';

// Records: the data an app keeps. Every tool names one app, so no call reads, joins or changes data across apps.

const kind = z.string().optional().describe('Only records of this kind. Kind names are in get_app.');

tool({
  name: 'list_app_records',
  title: 'List records',
  description: 'List one app\'s records, most recently changed first, a page at a time.',
  input: z.strictObject({
    app: slug,
    kind,
    cursor: z.string().optional().describe('The "cursor" from the previous page, to get the next one.'),
    limit: z.number().int().min(1).max(200).optional().describe('Records per page. Default 50.'),
  }),
  output: z.looseObject({ records: z.array(record), cursor: z.string().nullable().describe('Pass it back to get the next page. Null: there are no more.') }),
  annotations: READS,
  run: async ({ app, ...q }, { env, actor }) => ok(await records.list(env, actor, (await appOf(env, actor, app)).id, q)),
});

tool({
  name: 'search_app_records',
  title: 'Search records',
  description: 'Full-text search within one app\'s records, best match first.',
  input: z.strictObject({
    app: slug,
    query: z.string().describe('Words to look for in the records\' search fields.'),
    kind,
    limit: z.number().int().min(1).max(200).optional().describe('Most results to return. Default 50.'),
  }),
  output: z.looseObject({ records: z.array(record) }),
  annotations: READS,
  run: async ({ app, ...q }, { env, actor }) => ok(await records.search(env, actor, (await appOf(env, actor, app)).id, q)),
});

tool({
  name: 'get_app_record',
  title: 'Get a record',
  description: 'Read one record of one app by its id.',
  input: z.strictObject({ app: slug, id: z.string().describe('The record\'s id.') }),
  output: record,
  annotations: READS,
  run: async ({ app, id }, { env, actor }) => ok(await records.get(env, actor, (await appOf(env, actor, app)).id, id)),
});

tool({
  name: 'put_app_records',
  title: 'Write records',
  description:
    'Create or edit records in one app, up to 100 per call. All or nothing: if any record fails, none is written. A record that does not fit its kind\'s schema is refused as "invalid" with the failing field and the schema; an edit against an old version as "stale" with the current record. Each written record has an event id that undo accepts.',
  input: z.strictObject({
    app: slug,
    records: z
      .array(
        z.strictObject({
          kind: z.string().describe('The record\'s kind; one of the app\'s kinds.'),
          data: z.record(z.string(), z.unknown()).describe('The whole record, matching the kind\'s JSON Schema. An edit replaces the data; it does not merge.'),
          id: z.string().optional().describe('With "version": the record to edit. Without "version": create a record with this id, which must be a UUID (an import that has its own ids keeps them in a data field instead). Leave it out to create with a new UUID.'),
          version: z.number().int().optional().describe('Required to edit: the version you last read. If the record has changed since, the call fails with "stale" and the current record.'),
        }),
      )
      .min(1)
      .max(100)
      .describe('The records to write.'),
    idempotency_key: z.string().optional().describe('Any unique string for this batch. Repeating the call with the same key returns the first result instead of writing twice; use it when retrying an import.'),
  }),
  output: z.looseObject({ records: z.array(record), event_ids: z.array(z.number().int()).describe('One per record, in order.') }),
  annotations: CHANGES,
  run: async ({ app, records: input, idempotency_key }, { env, actor }) => ok(await records.put(env, actor, (await appOf(env, actor, app)).id, input, idempotency_key)),
});

tool({
  name: 'delete_app_record',
  title: 'Delete a record',
  description: 'Delete one record. It goes to the app\'s trash, and undo with the returned event_id brings it back. There is no bulk delete.',
  input: z.strictObject({ app: slug, id: z.string().describe('The record\'s id.'), version: z.number().int().describe('The version you last read; the delete is refused as "stale" if the record has changed since.') }),
  output: z.looseObject({ record, event_id: z.number().int() }),
  // The same call again finds the version moved on and changes nothing.
  annotations: { ...CHANGES, idempotentHint: true },
  run: async ({ app, id, version }, { env, actor }) => ok(await records.remove(env, actor, (await appOf(env, actor, app)).id, id, version)),
});

tool({
  name: 'undo',
  title: 'Undo a write',
  description:
    'Reverse one record write (a create, edit or delete) by its event id, or everything one script run wrote by its run id. Give exactly one of the two. Refused as "conflict" if a record has changed since or the write was already undone. A notification a run sent cannot be taken back.',
  input: z.strictObject({
    app: slug,
    event_id: z.number().int().optional().describe('An event id returned by put_app_records, delete_app_record or an earlier undo.'),
    run_id: z.string().optional().describe('In place of event_id: the run_id of a script run, from run_script or from get_app\'s script.last_runs (there it is "id").'),
  }),
  output: z.looseObject({
    record: record.optional().describe('With event_id: the record as it is again.'),
    event_id: z.number().int().optional().describe('With event_id: the id of the undo itself, which undo also accepts.'),
    event_ids: z.array(z.number().int()).optional().describe('With run_id: one per write reversed.'),
  }),
  // An undo already done is refused, so a second call changes nothing.
  annotations: { ...CHANGES, idempotentHint: true },
  run: async ({ app, event_id, run_id }, { env, actor }) => {
    if ((event_id === undefined) === (run_id === undefined)) throw new CoreError(400, 'bad_request', 'undo needs exactly one of event_id (one record write) and run_id (everything one script run wrote).');
    const { id } = await appOf(env, actor, app);
    return ok(run_id === undefined ? await records.undo(env, actor, id, event_id!) : await records.undoRun(env, actor, id, run_id));
  },
});
