export const versionFiles = [
  'package.json',
  'src-tauri/tauri.conf.json',
  'src-tauri/Cargo.toml',
  'Cargo.lock',
]

export function versionPatternFor(file) {
  if (file.endsWith('.json')) return /("version"\s*:\s*")[^"]+/
  if (file === 'Cargo.lock') {
    return /(\[\[package\]\]\r?\nname = "super-clash"\r?\nversion = ")[^"]+/
  }
  return /(^version\s*=\s*")[^"]+/m
}

export function readVersion(file, contents) {
  return file.endsWith('.json')
    ? JSON.parse(contents).version
    : contents.match(versionPatternFor(file))?.[0].split('"').at(-1)
}
