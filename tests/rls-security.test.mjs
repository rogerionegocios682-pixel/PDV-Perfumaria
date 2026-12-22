import test from 'node:test';
import assert from 'node:assert/strict';
import { __test__ } from '../api/index.js';

test('RLS ligado sem FORCE e sem política permissiva', () => {
  const sql = __test__.buildRlsLockdownSql('pdv_state_v2');
  assert.match(sql, /ALTER TABLE public\.pdv_state_v2 ENABLE ROW LEVEL SECURITY/);
  assert.doesNotMatch(sql, /FORCE ROW LEVEL SECURITY/i);
  assert.doesNotMatch(sql, /CREATE POLICY/i);
});

test('revoga acesso público (PUBLIC, anon, authenticated)', () => {
  const sql = __test__.buildRlsLockdownSql('pdv_state_preview_v2');
  assert.match(sql, /REVOKE ALL ON TABLE public\.pdv_state_preview_v2 FROM PUBLIC/);
  assert.match(sql, /FROM anon/);
  assert.match(sql, /FROM authenticated/);
});

test('recusa nome de tabela inválido (anti-injeção)', () => {
  assert.throws(() => __test__.buildRlsLockdownSql('pdv_state_v2; DROP TABLE x'));
  assert.throws(() => __test__.buildRlsLockdownSql('a b'));
});
