import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGeminiHeliumRequest } from '../src/lib/geminiHeliumRequest.ts';

test('builds the documented Helium Interactions request with medium thinking and JSON schema', () => {
  const schema = { type: 'OBJECT', properties: { title: { type: 'STRING' } }, required: ['title'] };
  const request = buildGeminiHeliumRequest('system', 'input', schema);

  assert.equal(request.model, 'gemini-helium');
  assert.deepEqual(request.generation_config, { thinking_level: 'medium' });
  assert.deepEqual(request.response_format, {
    type: 'text',
    mime_type: 'application/json',
    schema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
  });
});
