import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { analyzeMaintenanceComplaint, generateHostelJson, hostelAiConfigured } from '../src/services/hostelAi.js';

test('Gemini handles text and photos and validates structured results', async t => {
  const variables = ['GEMINI_API_KEY', 'GEMINI_MODEL', 'OPENAI_API_KEY'];
  const previous = variables.map(name => process.env[name]);
  t.after(() => {
    variables.forEach((name, index) => {
      if (previous[index] === undefined) delete process.env[name];
      else process.env[name] = previous[index];
    });
  });
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GEMINI_MODEL;
  const schema = z.object({ answer: z.string() }).strict();
  assert.equal(hostelAiConfigured(), false);
  assert.equal(await generateHostelJson('Hostel questions only.', 'How do I register?', schema), null);

  process.env.GEMINI_API_KEY = 'synthetic-gemini-key';
  process.env.OPENAI_API_KEY = 'synthetic-openai-key';
  assert.equal(hostelAiConfigured(), true);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    requests.push({ url, headers: options.headers, body });
    const [text] = body.contents[0].parts;
    if (text.text === 'Denied') return Response.json({}, { status: 401 });
    if (text.text === 'Bad structure') {
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"wrong":true}' }] } }] });
    }
    const result = text.text === 'How do I register?'
      ? { answer: 'Use the registration form.' }
      : { category: 'Furniture', urgency: 'Normal', summary: 'Desk is damaged.', damage: 'Visible crack.' };
    return Response.json({ candidates: [{ content: { parts: [
      { thought: true, text: 'Provider reasoning excluded from parsing.' },
      { text: JSON.stringify(result) }
    ] } }] });
  });
  assert.deepEqual(await generateHostelJson('Hostel questions only.', 'How do I register?', schema),
    { answer: 'Use the registration form.' });
  assert.equal(requests[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
  assert.equal(requests[0].headers['x-goog-api-key'], 'synthetic-gemini-key');
  assert.equal(requests[0].body.generationConfig.responseMimeType, 'application/json');

  const photo = Buffer.from('synthetic JPEG bytes');
  const result = await analyzeMaintenanceComplaint({ subject: 'Desk damage', description: 'A desk has a crack.', photo });
  assert.equal(result.damage, 'Visible crack.');
  assert.deepEqual(requests[1].body.contents[0].parts[1], {
    inlineData: { mimeType: 'image/jpeg', data: photo.toString('base64') }
  });
  const textOnly = await analyzeMaintenanceComplaint({ subject: 'Desk damage', description: 'A desk has a crack.' });
  assert.equal(textOnly.damage, '');
  assert.equal(requests[2].body.contents[0].parts.length, 1);
  assert.equal(await generateHostelJson('Hostel questions only.', 'Denied', schema), null);
  assert.equal(await generateHostelJson('Hostel questions only.', 'Bad structure', schema), null);
});
