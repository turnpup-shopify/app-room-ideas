import { NextResponse } from 'next/server';
import { readRules, addRule, deleteRule, proposeRule } from '../../../lib/imageRules.js';

/**
 * GET  /api/image-rules → { rules: [{ text, when }] }
 * POST /api/image-rules
 *   { action: 'propose', reasons, note, imageUrl, prompt } → { rule, when, duplicateOf, note }
 *   { action: 'add', text, when, replace? }  → { rules }  replace = text of a rule this one supersedes
 *   { action: 'delete', text }               → { rules }
 */
export async function GET() {
  return NextResponse.json({ rules: readRules() });
}

export async function POST(request) {
  try {
    const body = await request.json();
    if (body.action === 'propose') {
      return NextResponse.json(await proposeRule(body));
    }
    if (body.action === 'add') {
      if (body.replace) deleteRule(body.replace);
      addRule({ text: body.text, when: body.when });
      return NextResponse.json({ rules: readRules() });
    }
    if (body.action === 'delete') {
      deleteRule(body.text);
      return NextResponse.json({ rules: readRules() });
    }
    return NextResponse.json({ error: 'action must be propose, add, or delete' }, { status: 400 });
  } catch (err) {
    console.error('[/api/image-rules]', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
