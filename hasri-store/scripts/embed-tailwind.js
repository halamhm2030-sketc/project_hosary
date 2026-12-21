'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const input = path.join(root, 'tailwind', 'input.css');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hasri-tailwind-'));
const output = path.join(tempDir, 'tailwind.min.css');
const cli = path.join(root, 'node_modules', '.bin', process.platform === 'win32' ? 'tailwindcss.cmd' : 'tailwindcss');
const pages = ['public/index.html', 'public/admin.html'];

try {
  execFileSync(cli, ['-c', path.join(root, 'tailwind.config.js'), '-i', input, '-o', output, '--minify'], {
    cwd: root,
    stdio: 'inherit'
  });
  const css = fs.readFileSync(output, 'utf8').trim();

  for (const relative of pages) {
    const file = path.join(root, relative);
    const html = fs.readFileSync(file, 'utf8');
    const styleTag = `<style id="tailwind-inline">${css}</style>`;
    const stylePattern = /<style id="tailwind-inline">[\s\S]*?<\/style>/i;
    let updated;
    if (stylePattern.test(html)) {
      updated = html.replace(stylePattern, styleTag);
    } else if (html.includes('<!-- INLINE_TAILWIND_CSS -->')) {
      updated = html.replace('<!-- INLINE_TAILWIND_CSS -->', styleTag);
    } else {
      throw new Error(`Missing Tailwind insertion point in ${relative}`);
    }
    fs.writeFileSync(file, updated);
    console.log(`Embedded Tailwind CSS into ${relative} (${css.length.toLocaleString()} characters)`);
  }
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
