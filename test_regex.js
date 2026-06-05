const cases = [
  '[{"a": 1}]',
  '```json\n[{"a": 1}]\n```',
  '```\n[{"a": 1}]\n```',
  'Here is the JSON:\n```json\n[{"a": 1}]\n```'
];
for (let c of cases) {
  let rawText = c;
  const match = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (match) { rawText = match[1]; }
  try { 
    console.log('Parsed:', JSON.parse(rawText.trim())); 
  } catch(e) { 
    console.error('Failed:', c); 
  }
}
