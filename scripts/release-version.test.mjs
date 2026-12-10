import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./release-version.mjs', import.meta.url))
const files = {
  'package.json': '{\n  "name": "super-clash",\n  "version": "1.2.0"\n}\n',
  'src-tauri/tauri.conf.json': '{\n  "version": "1.2.0"\n}\n',
  'src-tauri/Cargo.toml':
    '[package]\nname = "super-clash"\nversion = "1.2.0"\n',
  'Cargo.lock': '[[package]]\nname = "super-clash"\nversion = "1.2.0"\n',
}

function fixture(t, overrides = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'super-clash-version-'))
  const env = { ...process.env }
  delete env.TAURI_SIGNING_PRIVATE_KEY
  delete env.TAURI_SIGNING_PRIVATE_KEY_PATH
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(path.join(root, 'src-tauri'))
  for (const [file, contents] of Object.entries({ ...files, ...overrides })) {
    writeFileSync(path.join(root, file), contents)
  }
  return {
    read: (file) => readFileSync(path.join(root, file), 'utf8'),
    chmod: (file, mode) => chmodSync(path.join(root, file), mode),
    mode: (file) => statSync(path.join(root, file)).mode & 0o777,
    run: (...args) =>
      spawnSync(process.execPath, [script, ...args], {
        cwd: root,
        encoding: 'utf8',
        env,
      }),
    git: (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' }),
  }
}

test('updates every version, leaves other packages alone and can be retried', (t) => {
  const other = '\n[[package]]\nname = "clash-verge"\nversion = "9.9.9"\n'
  const repo = fixture(t, { 'Cargo.lock': files['Cargo.lock'] + other })
  const manifest = 'src-tauri/Cargo.toml'
  if (process.platform !== 'win32') repo.chmod(manifest, 0o755)
  const result = repo.run('1.3.0')
  assert.equal(result.status, 0, result.stderr)
  for (const file of Object.keys(files))
    assert.match(repo.read(file), /1\.3\.0/)
  assert.ok(repo.read('Cargo.lock').endsWith(other))
  if (process.platform !== 'win32') assert.equal(repo.mode(manifest), 0o755)
  assert.equal(repo.run('1.3.0').status, 0)
})

test('a macOS release without a signing key leaves the version unchanged', {
  skip: process.platform !== 'darwin',
}, (t) => {
  const repo = fixture(t, { 'Changelog.md': '## v1.3.0\n\n- New release\n' })
  repo.git('init', '-q')
  const result = repo.run('1.3.0', '--build-macos')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Set the macOS updater signing key/)
  assert.equal(repo.read('package.json'), files['package.json'])
})

test('a missing Cargo lock entry leaves all version files untouched', (t) => {
  const repo = fixture(t, { 'Cargo.lock': '' })
  assert.notEqual(repo.run('1.3.0').status, 0)
  for (const [file, contents] of Object.entries(files)) {
    assert.equal(repo.read(file), file === 'Cargo.lock' ? '' : contents)
  }
})

test('a tagged macOS version is rejected before changing files', (t) => {
  const repo = fixture(t, { 'Changelog.md': '## v1.3.0\n\n- New release\n' })
  repo.git('init', '-q')
  repo.git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.test',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-qm',
    'init',
  )
  repo.git('-c', 'tag.gpgsign=false', 'tag', 'super-clash-1.3.0')
  const result = repo.run('1.3.0', '--build-macos')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /super-clash-1\.3\.0.*already exists/)
  assert.equal(repo.read('package.json'), files['package.json'])
})
