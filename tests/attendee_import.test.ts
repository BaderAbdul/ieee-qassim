import test from 'node:test';
import assert from 'node:assert/strict';
import { attendeeImportRows, hasAttendeeHeader } from '../src/lib/attendeeImport.ts';

test('attendee import uses first name column and second email column and normalizes duplicate email addresses', () => {
  const rows = [['Name', 'Email'], ['First Person', ' First@Example.com '], ['Duplicate Person', 'first@example.com'], ['Bad Person', 'invalid'], ['', 'valid@example.com']];
  assert.equal(hasAttendeeHeader(rows), true);
  const result = attendeeImportRows(rows, true);
  assert.equal(result[0].name, 'First Person');
  assert.equal(result[0].email, 'first@example.com');
  assert.equal(result[1].problem, 'duplicate');
  assert.equal(result[2].problem, 'email');
  assert.equal(result[3].problem, 'name');
  assert.equal(result[0].row, 2);
});

test('headerless attendee files keep the first attendee, including Arabic names', () => {
  const rows = [['أحمد محمد', 'ahmed@example.com']];
  assert.equal(hasAttendeeHeader(rows), false);
  assert.deepEqual(attendeeImportRows(rows, false), [{ row: 1, name: 'أحمد محمد', email: 'ahmed@example.com', problem: undefined }]);
});
