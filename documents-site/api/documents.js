import { createHash } from 'node:crypto';
import { neon } from '@neondatabase/serverless';

const MAX_BYTES = 4 * 1024 * 1024;
const versionPath = id => `/curriculum/files/${id}.pdf`;

const schema = `
  CREATE TABLE IF NOT EXISTS curriculum_versions (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    course text NOT NULL, course_key text NOT NULL, academic_year text NOT NULL,
    title text NOT NULL, digest text NOT NULL, pdf bytea NOT NULL,
    status text NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified','verified','rejected')),
    UNIQUE (course_key, academic_year, digest)
  )`;

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

async function readForm(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 4_300_000) throw new RangeError('Choose a PDF no larger than 4 MiB.');
    chunks.push(chunk);
  }
  return new Response(Buffer.concat(chunks), {headers: {
    'Content-Type': request.headers['content-type'] || '',
  }}).formData();
}

export default async function documents(request, response) {
  const { route, id } = request.query;
  const version = typeof id === 'string' && /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2147483647
    ? Number(id) : null;
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (!process.env.DATABASE_URL) {
    return response.status(503).json({detail: 'Connect the hosted Postgres database.'});
  }
  try {
    const sql = neon(process.env.DATABASE_URL);
    await sql.query(schema);
    if (request.method === 'GET' && (route === 'catalog' || route === 'versions')) {
      const rows = await sql`SELECT id, course, academic_year, title, digest, status
                             FROM curriculum_versions ORDER BY id DESC`;
      if (route === 'versions') {
        return response.json(rows.map(row => ({...row, url: versionPath(row.id)})));
      }
      const items = rows.filter(row => row.status !== 'rejected').map(row =>
        `<li><a href="${versionPath(row.id)}">${escapeHtml(row.title)}</a> — ${escapeHtml(row.course)}, ${row.academic_year} · ${row.status}</li>`,
      ).join('');
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      return response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Curriculum catalog</title><h1>Curriculum catalog</h1><ul>${items}</ul></html>`);
    }
    if (request.method === 'GET' && route === 'pdf' && version) {
      const [row] = await sql`SELECT encode(pdf, 'base64') AS pdf FROM curriculum_versions WHERE id=${version}`;
      if (!row) return response.status(404).json({detail: 'PDF version not found.'});
      response.setHeader('Content-Type', 'application/pdf');
      return response.end(Buffer.from(row.pdf, 'base64'));
    }
    if (request.method === 'POST' && route === 'upload') {
      const form = await readForm(request);
      const course = String(form.get('course') || '').trim().replace(/\s+/g, ' ');
      const key = (course.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).join(' ');
      const year = /^(\d{4})\s*[-–]\s*(\d{2})$/.exec(String(form.get('year') || '').trim());
      const file = form.get('file');
      if (!key || course.length > 120 || !year || (Number(year[1]) + 1) % 100 !== Number(year[2])) {
        return response.status(400).json({detail: 'Enter a course and academic year such as 2026–27.'});
      }
      if (!(file instanceof File) || !/\.pdf$/i.test(file.name) || file.name.length > 180 || file.size > MAX_BYTES) {
        return response.status(400).json({detail: 'Choose a PDF no larger than 4 MiB.'});
      }
      const pdf = Buffer.from(await file.arrayBuffer());
      if (pdf.subarray(0, 5).toString() !== '%PDF-') {
        return response.status(400).json({detail: 'The file is not a PDF.'});
      }
      const digest = createHash('sha256').update(pdf).digest('hex');
      await sql`INSERT INTO curriculum_versions (course, course_key, academic_year, title, digest, pdf)
                VALUES (${course}, ${key}, ${year[1] + '–' + year[2]}, ${file.name}, ${digest}, decode(${pdf.toString('base64')}, 'base64'))
                ON CONFLICT (course_key, academic_year, digest) DO NOTHING`;
      return response.status(204).end();
    }
    if (request.method === 'POST' && route === 'review' && version) {
      const decision = (await readForm(request)).get('decision');
      if (decision !== 'verified' && decision !== 'rejected') {
        return response.status(400).json({detail: 'Choose Verify or Reject.'});
      }
      const rows = await sql`UPDATE curriculum_versions SET status=${decision}
                              WHERE id=${version} AND status='unverified' RETURNING id`;
      if (!rows.length) return response.status(409).json({detail: 'This version is no longer awaiting review.'});
      return response.status(204).end();
    }
    return response.status(404).json({detail: 'Unknown document action.'});
  } catch (error) {
    if (error instanceof RangeError) return response.status(413).json({detail: error.message});
    console.error('Documents request failed', error.name);
    return response.status(502).json({detail: 'Could not complete the hosted document request.'});
  }
}
