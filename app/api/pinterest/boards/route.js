import { NextResponse } from 'next/server';
import { listBoards, createBoard } from '../../../../lib/pinterest.js';

export async function GET() {
  try {
    const boards = await listBoards();
    return NextResponse.json(boards);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

/** POST /api/pinterest/boards { name } → the new board { id, name } */
export async function POST(request) {
  try {
    const { name } = await request.json();
    if (!name?.trim()) return NextResponse.json({ error: 'Board name is required' }, { status: 400 });
    return NextResponse.json(await createBoard(name.trim()));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
