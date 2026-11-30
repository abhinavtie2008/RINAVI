#!/usr/bin/env node
// Rebuilds docs/handbook/RINAVI-Handbook.pdf and renumbers its contents page.
//
// The contents page hard-codes a page per chapter in a <span class="pg">. Any
// prose edit that reflows a page makes every later number wrong and nothing
// notices (#147; #140 was one hand recomputation of all 21). This renders the
// HTML to a PDF, reads the page each <h2> heading starts on, writes those
// numbers back into the HTML, and moves the PDF over the committed one.
//
//   node scripts/build_handbook.mjs          rewrite the numbers and the PDF
//   node scripts/build_handbook.mjs --check  compare only; exit 1 if they differ
//
// --check compares the numbers, not the page breaks: a prose edit that reflows
// a page without moving any chapter's start page leaves a stale PDF unflagged.
// Nothing runs --check automatically yet; the comment at the top of the HTML,
// and the PR that touches it, are what remind a person to.
//
// Needs Chromium for Playwright (installed in apps/web):
//   cd apps/web && npx playwright install chromium
// and a Python with pypdf, which the backend virtualenv already has.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = path.join(ROOT, 'docs', 'handbook', 'rinavi-handbook.html');
const PDF = path.join(ROOT, 'docs', 'handbook', 'RINAVI-Handbook.pdf');
const READER = path.join(ROOT, 'scripts', 'handbook_pages.py');

// Without /g: String.match with a global pattern drops the capture groups,
// and the per-line rewrite below needs them.
const ENTRY = /<li><span class="n">(\d+)<\/span><span class="t">([^<]+)<\/span>.*?<span class="pg">(\d+)<\/span><\/li>/;

export function contents(html) {
  return [...html.matchAll(new RegExp(ENTRY.source, 'g'))].map((match) => ({
    n: Number(match[1]),
    title: match[2],
    page: Number(match[3]),
  }));
}

// One <li> per line in the source, so a rewrite touches only the number spans
// and leaves the rest of the file byte-identical.
export function rewrite(html, pages) {
  const moved = [];
  const updated = html
    .split('\n')
    .map((line) => {
      const entry = line.match(ENTRY);
      if (!entry) return line;
      const number = Number(entry[1]);
      const page = pages[String(number)];
      if (page === undefined) {
        throw new Error('no page for chapter ' + number + ' (missing from the render?)');
      }
      if (page === Number(entry[3])) return line;
      moved.push({ n: number, from: Number(entry[3]), to: page });
      return line.replace(/<span class="pg">\d+<\/span>/, '<span class="pg">' + page + '</span>');
    })
    .join('\n');
  return { html: updated, moved };
}

export function pythonWithPypdf(root) {
  const candidates = [
    path.join(root, 'backend', '.venv', 'Scripts', 'python.exe'),
    path.join(root, 'backend', '.venv', 'bin', 'python'),
    'python3',
    'python',
  ];
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['-c', 'import pypdf'], { stdio: 'ignore' });
    if (probe.status === 0) return candidate;
  }
  throw new Error('no Python with pypdf found: run scripts/bootstrap.sh, or pip install pypdf');
}

async function render(root, source, target) {
  const require = createRequire(path.join(root, 'apps', 'web', 'package.json'));
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    throw new Error('Playwright is not installed: run npm ci in apps/web');
  }
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(source).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.emulateMedia({ media: 'print' });
    // The geometry is the HTML's @page rule: the CSS page size wins and
    // Playwright adds no margins of its own.
    await page.pdf({
      path: target,
      preferCSSPageSize: true,
      printBackground: true,
      margin: { top: '0', right: '0', bottom: '0', left: '0' },
    });
    await page.close();
  } finally {
    await browser.close();
  }
}

// fs.renameSync throws EXDEV when the temp directory is on another drive
// (Windows: %TEMP% on D:, the checkout on C:), so copy and unlink instead.
function replaceFile(source, target) {
  fs.copyFileSync(source, target);
  fs.unlinkSync(source);
}

async function main(argv) {
  const check = argv.includes('--check');
  const html = fs.readFileSync(HTML, 'utf8');
  const entries = contents(html);
  if (entries.length === 0) throw new Error('no contents entries found in ' + HTML);

  const python = pythonWithPypdf(ROOT);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rinavi-handbook-'));
  try {
    const rendered = path.join(tempDir, 'handbook.pdf');
    const payload = path.join(tempDir, 'entries.json');
    fs.writeFileSync(payload, JSON.stringify(entries.map(({ n, title }) => ({ n, title }))), 'utf8');

    await render(ROOT, HTML, rendered);
    const probe = spawnSync(python, [READER, rendered, payload], { encoding: 'utf8' });
    if (probe.status !== 0) throw new Error('handbook_pages.py failed:\n' + (probe.stderr || ''));

    const result = JSON.parse(probe.stdout);
    if (result.missing.length || result.ambiguous.length) {
      const problems = [];
      if (result.missing.length) {
        problems.push('no heading line found for chapters ' + result.missing.join(', '));
      }
      if (result.ambiguous.length) {
        problems.push(
          'ambiguous heading lines: ' +
            result.ambiguous.map(([n, hits]) => n + ' on pages ' + hits.join('/')).join('; '),
        );
      }
      throw new Error(problems.join('; '));
    }

    const { html: updated, moved } = rewrite(html, result.pages);
    for (const entry of moved) console.log('contents ' + entry.n + ': ' + entry.from + ' -> ' + entry.to);

    if (check) {
      console.log(moved.length ? 'contents page numbers are stale' : 'contents page numbers match the rendered layout');
      process.exitCode = moved.length ? 1 : 0;
      return;
    }

    const htmlTemp = path.join(tempDir, 'handbook.html');
    fs.writeFileSync(htmlTemp, updated, 'utf8');
    // The HTML first: a failure between the two writes leaves a checkable
    // inconsistency, and re-running the script repairs both files.
    replaceFile(htmlTemp, HTML);
    replaceFile(rendered, PDF);
    console.log(
      'wrote ' + path.relative(ROOT, PDF) + ' (' + result.total + ' pages, ' + moved.length +
        ' number' + (moved.length === 1 ? '' : 's') + ' updated)',
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error('build_handbook: ' + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  });
}
